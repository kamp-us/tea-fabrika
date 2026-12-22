import { HumanId, ProjectId, Sender } from "@kalfa/identity";
import { RoomId } from "@kalfa/kernel";
import { EntryId, type Transaction } from "@kalfa/ledger";
import { Program, type Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Result, Schema } from "effect";

import { roomsOf } from "./Continuity.ts";
import { access } from "./Read.ts";
import { fingerprint, type Mention } from "./RoutingLedger.ts";
import { failure, stamp } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";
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
