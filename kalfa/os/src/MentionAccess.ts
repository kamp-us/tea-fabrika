import { AgentId, AgentName, HumanId, type Project, ProjectId, Sender } from "@kalfa/identity";
import * as Identity from "@kalfa/identity/ledger";
import { RoomId } from "@kalfa/kernel";
import { type Entry, EntryId, Revision, type Transaction } from "@kalfa/ledger";
import * as Permissions from "@kalfa/permissions/ledger";
import { Program, type Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Result, Schema } from "effect";

import { current, door, hostOf, isHere, present, readersOf } from "./Access.ts";
import { access } from "./Read.ts";
import { fingerprint, type Mention, type PostAttempt } from "./RoutingLedger.ts";
import { current as isLive, failure, stamp } from "./Send.ts";
import { stream as tree, layout, members as membersOf, rows, strict, take } from "./TreeLedger.ts";
import type { installation } from "./Versions.ts";

const requires = Schema.Array(RoomId);
const Scope = Schema.TaggedUnion({
  personal: { human: HumanId, requires },
  agent: { agent: Sender.cases.agent, room: RoomId, requires },
  program: { requires },
});
type TargetScope = typeof Scope.Type;
export interface MentionTarget {
  readonly name: typeof Process.Name.Type;
  readonly room: string;
  readonly program: Program.Any;
  readonly scope: TargetScope;
}
// Keep the Node digest on the installer side. Room recovery also runs in
// neutral program builds and invokes these operations on its own draft.
export const mentionInstaller = (targets: readonly MentionTarget[]) => ({
  targets,
  fingerprint,
  registerTarget,
  summons,
  ownAgent,
});
const To = ProcessLedger.Addressed.fields.to;
type To = typeof To.Type;
const bindingStream = "os/post-targets";
const Registration = Schema.Struct({
  project: ProjectId,
  to: To,
  program: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
  scope: Scope,
});
const decode = Schema.decodeUnknownSync(Registration, strict);
const roomsOf = (scope: TargetScope) =>
  scope._tag === "agent" ? [scope.room, ...scope.requires] : scope.requires;

function startOf(tx: Transaction, to: To) {
  const registration = Result.getOrThrow(ProcessLedger.registration(tx, to.name, to.id));
  const start = registration.starts.filter(({ start }) => start.id === to.id);
  if (start.length !== 1) throw new Error("ambiguous start");
  const { position, start: holder } = start[0]!;
  const stream = ProcessLedger.streamOf(to.name);
  const entry = Result.getOrThrow(rows(tx, stream)).find((row) => row.position === position);
  if (
    !entry ||
    holder.room !== to.room ||
    holder.place !== to.computer ||
    !Equal.equals(entry.metadata.writer, { _tag: "runner" })
  )
    throw new Error("wrong start");
  return { holder, entry, senders: Option.getOrThrow(stamp(entry.metadata.identity)).senders };
}

/** Only the installer can designate a personal flow or attach additional use requirements. */
function registerTarget(
  tx: Transaction,
  computer: { project: ProjectId; place: typeof Process.Place.Type },
  rooms: Pick<ReturnType<typeof installation>, "executable">,
  to: To,
  scope: TargetScope,
) {
  return Result.gen(function* () {
    const { holder, senders, entry } = startOf(tx, to);
    const installed = rooms.executable(holder);
    const { project } = computer;
    const state = access(tx, project, senders);
    if (
      Result.getOrThrow(ProcessLedger.registration(tx, to.name)).holder?.id !== to.id ||
      entry.metadata.mention !== fingerprint(scope) ||
      to.computer !== computer.place ||
      !holder.version ||
      !installed ||
      !Program.binding(installed).declaration ||
      Result.isFailure(state) ||
      !roomsOf(scope).every((id) => state.success.view.rooms.has(id)) ||
      (scope._tag === "personal" &&
        (holder.role !== "flow" ||
          senders.length !== 1 ||
          Sender.guards.agent(senders[0]) ||
          senders[0].actsFor !== scope.human)) ||
      (scope._tag === "agent" && Result.isFailure(access(tx, project, [scope.agent])))
    )
      return yield* Result.fail(failure("denied"));
    const data = decode({ project, to, program: holder.program, version: holder.version, scope });
    const result = Result.getOrThrow(
      tx.append(bindingStream, EntryId.make(to.id), {
        type: "registered",
        body: { ...data, fingerprint: fingerprint(data) },
      }),
    );
    const saved = bound(tx, project, to);
    if (!saved || saved.position !== result.position || !Equal.equals(saved.scope, scope))
      throw new Error("wrong target");
  });
}

const nameOf = (agent: { readonly actsFor: string; readonly name: string }) =>
  agent.actsFor + "/" + agent.name;
const Summoned = Schema.Struct({ agent: AgentId });
/** The start names the agent. Whose it is, its name and its room come from the project's own rows. */
function agentScope(
  tx: Transaction,
  project: ProjectId,
  start: { readonly process: string; readonly args?: unknown },
) {
  const { agent: id } = Schema.decodeUnknownSync(Summoned)(start.args);
  const { project: now } = Result.getOrThrow(membersOf(tx));
  const agent = now.agents.flatMap((one) =>
    one.id === id ? Option.toArray(now.agent(one.human, one.name)) : [],
  )[0];
  if (!agent || !Sender.guards.agent(agent) || agent.id !== id || nameOf(agent) !== start.process)
    throw new Error("wrong agent");
  const { view } = Result.getOrThrow(access(tx, project, [agent]));
  const own = ["users", agent.actsFor, "agents", agent.name].reduce<string | undefined>(
    (at, name, index) => (index === 0 ? name : at && view.rooms.get(at)?.entries.get(name)?.id),
    undefined,
  );
  if (!own) throw new Error("wrong agent room");
  return { _tag: "agent" as const, agent, room: RoomId.make(own), requires: [] };
}
/** A summon and the registration of its agent are one write, so no agent runs that nobody can find. */
const summons =
  (
    computer: Parameters<typeof registerTarget>[1],
    rooms: Parameters<typeof registerTarget>[2],
    root: typeof Process.Id.Type,
  ) =>
  (tx: Transaction, ...[stream, id, entry]: Parameters<Transaction["append"]>) => {
    const start = Schema.decodeUnknownSync(ProcessLedger.Starting)(entry.body);
    if (start.parent?.id !== root) throw new Error("wrong agent start");
    const scope = agentScope(tx, computer.project, start);
    const metadata = { ...entry.metadata, mention: fingerprint(scope) };
    const placed = tx.append(stream, id, { ...entry, metadata });
    if (Result.isFailure(placed)) return placed;
    const to = { name: start.process, id: start.id, computer: computer.place, room: scope.room };
    Result.getOrThrow(registerTarget(tx, computer, rooms, to, scope));
    return placed;
  };
export type Summons = ReturnType<typeof summons>;
/**
 * The process of the asker's own agent of this name, `missing` when it is here and cannot be reached, or nothing when
 * they have none.
 */
function ownAgent(tx: Transaction, project: ProjectId, asker: HumanId, name: string) {
  if (!Schema.is(AgentName)(name)) return;
  const agent = Option.getOrUndefined(Result.getOrThrow(membersOf(tx)).project.agent(asker, name));
  if (!agent || !Sender.guards.agent(agent)) return;
  const process = nameOf(agent);
  // An agent's name may hold a capital letter, and a process name may not, so no process ever runs as this agent.
  if (!Schema.is(ProcessLedger.Addressed.fields.to.fields.name)(process)) return "missing" as const;
  const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, process));
  const to = holder?.room && {
    name: process,
    id: holder.id,
    computer: holder.place,
    room: holder.room,
  };
  if (!to || !isLive(tx, to)) return "missing" as const;
  const scope = bound(tx, project, to)?.scope;
  return scope?._tag === "agent" && Equal.equals(scope.agent, agent) ? to : ("missing" as const);
}

function bound(tx: Transaction, project: ProjectId, to: To) {
  const entry = Option.getOrUndefined(tx.get(bindingStream, EntryId.make(to.id)));
  if (!entry) {
    const rowsOfProcess = Result.getOrThrow(rows(tx, ProcessLedger.streamOf(to.name)));
    if (rowsOfProcess.some((e) => e.id === "starting:" + to.id && e.metadata.mention !== undefined))
      throw new Error("missing registered target");
    return;
  }
  const { fingerprint: hash, ...item } = Schema.decodeUnknownSync(Schema.JsonObject)(entry.body);
  const value = decode(item);
  const { holder, entry: start, senders } = startOf(tx, to);
  const { scope } = value;
  if (
    entry.stream !== bindingStream ||
    entry.type !== "registered" ||
    entry.id !== EntryId.make(to.id) ||
    entry.position <= start.position ||
    start.metadata.mention !== fingerprint(scope) ||
    !Equal.equals(Result.getOrThrow(rows(tx, bindingStream))[entry.revision - 1], entry) ||
    !Equal.equals(entry.metadata.identity, { _tag: "stamped", senders }) ||
    !Equal.equals(entry.metadata.writer, { _tag: "runner" }) ||
    !Equal.equals(value.to, to) ||
    value.project !== project ||
    value.program !== holder.program ||
    value.version !== holder.version ||
    hash !== fingerprint(value) ||
    (scope._tag === "personal" &&
      (holder.role !== "flow" ||
        senders.length !== 1 ||
        Sender.guards.agent(senders[0]) ||
        senders[0].actsFor !== scope.human))
  )
    throw new Error("invalid target binding");
  return { scope, hash, position: entry.position };
}
export function address(tx: Transaction, project: ProjectId, to: To) {
  const registration = bound(tx, project, to);
  if (!registration) return { _tag: "found", to } as const;
  const { scope, hash } = registration;
  return {
    _tag: "found",
    to,
    binding: hash,
    ...(scope._tag === "personal" ? { addressee: scope.human } : {}),
  } as const;
}
type Found = Extract<Mention["target"], { _tag: "found" }>;
export function scopeOf(tx: Transaction, project: ProjectId, target: Found, position: number) {
  const registration = bound(tx, project, target.to);
  if (!registration && !target.binding && !target.addressee) return;
  if (
    !registration ||
    registration.position >= position ||
    !Equal.equals(address(tx, project, target.to), target)
  )
    throw new Error("changed target evidence");
  return registration.scope;
}
export const resources = (to: To, scope?: TargetScope) => [
  to.room,
  ...(scope ? roomsOf(scope) : []),
];

// Only a broken stream needs the search. Its complete prefix can prove a
// refusal but can never establish that use lasted until the present.
function prefix(tx: Transaction, stream: string) {
  const complete = rows(tx, stream);
  if (Result.isSuccess(complete)) return { entries: complete.success, through: Infinity };
  let entries: Entry[] = [];
  let high: number = tx.head(stream).revision;
  while (high > entries.length + 1) {
    const middle = Math.floor((high + entries.length) / 2);
    const read = rows(tx, stream, Revision.make(middle));
    if (Result.isSuccess(read) && read.success.length === middle) entries = read.success;
    else high = middle;
  }
  return { entries, through: entries.at(-1)?.position ?? 0 };
}

// Membership and grant evidence can fail independently. A proved loss on either
// side still ends the send when the other history cannot be read.
export function membership(
  tx: Transaction,
  { senders, project }: Pick<PostAttempt, "senders" | "project">,
  position: number,
  scope?: TargetScope,
  before = Infinity,
  hosts: readonly HumanId[] = [],
) {
  const members = prefix(tx, Identity.STREAM);
  if (members.through < position) return "waiting";
  let now: Project | undefined;
  const readers = readersOf(senders);
  const valid = (state: Project) =>
    state.id === project &&
    present(state, readers) &&
    hosts.every((host) => isHere(state, host)) &&
    senders.every((s) => current(state, s)) &&
    (scope?._tag !== "agent" || current(state, scope.agent));
  for (const row of members.entries) {
    if (row.position >= before) break;
    if (row.position > position && now && !valid(now)) return "denied";
    const next = take(now, row);
    if (Result.isFailure(next)) return "waiting";
    now = next.success;
  }
  if (now && !valid(now)) return "denied";
  return now && members.through === Infinity ? "allowed" : "waiting";
}
export function continuity(
  tx: Transaction,
  request: Pick<PostAttempt, "senders" | "project" | "room">,
  position: number,
  to: To,
  scope?: TargetScope,
  readPaths = false,
) {
  const { senders, project, room } = request;
  const members = membership(tx, request, position, scope);
  if (members === "denied") return members;
  const readers = readersOf(senders);
  const directory = prefix(tx, tree);
  const rules = prefix(tx, Permissions.STREAM);
  const through = Math.min(directory.through, rules.through);
  if (through < position) return "waiting";
  const data = [...directory.entries, ...rules.entries].sort((a, b) => a.position - b.position);
  const state = layout();
  const ids = [room, ...resources(to, scope)];
  const allowed = () => {
    const gate = door(state.view, state.grants, readers);
    return ids.every(
      (id) =>
        Result.isSuccess(gate.check(id, "use")) &&
        (!readPaths ||
          state.view.route(id)?.every((part) => Result.isSuccess(gate.check(part, "read")))),
    );
  };
  for (const row of data) {
    if (row.position > through) break;
    if (row.position > position && !allowed()) return "denied";
    if (Result.isFailure(state.advance(row, project))) return "waiting";
  }
  if (!allowed()) return "denied";
  // A room under a person's folder is open only while that person stays, whoever they let in.
  const hosts = ids.flatMap((id) => hostOf(state.view, state.grants, id) ?? []);
  const stay = membership(tx, request, position, scope, Infinity, hosts);
  return through === Infinity || stay === "denied" ? stay : "waiting";
}
