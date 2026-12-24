import type { Sender } from "@kalfa/identity";
import {
  type Entry,
  EntryId,
  type Ledger,
  Position,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array as Arrays, Effect, Equal, Option, Result, Schema, Stream } from "effect";

import { readersOf } from "./Access.ts";
import { capture, frozen, permission, Revoked, type Source } from "./FollowLedger.ts";
import { eventKey, project } from "./FollowSteps.ts";
import { declaration as Launch } from "./InterpreterBuild.ts";
import { publicName, registration, waiting } from "./Pause.ts";
import { Input } from "./programs/Flow.ts";
import { access, proof, Read } from "./Read.ts";
import { roomStarter, stepDecision, type Rooms } from "./RoomFlow.ts";
import type { Call } from "./RoutingLedger.ts";
import { scriptStart } from "./Script.ts";
import { Saved } from "./ScriptDecision.ts";
import {
  authenticate,
  evidence,
  failure,
  keyOf,
  permitted,
  SendFailed,
  stamp,
  verify,
} from "./Send.ts";
import { refuses } from "./SendResult.ts";
import { SendDoor } from "./Tree.ts";
import { rows, strict } from "./TreeLedger.ts";
import { projectOf } from "./Writers.ts";

/** What `ps` says of a held service where no page can approve a restart. The old name stays stopped for good. */
export const noWayBack = "stop, then start it under a new name";
export const Query = Schema.Struct({ read: Read, job: Schema.optionalKey(Schema.NonEmptyString) });
export type Query = typeof Query.Type;
const { send, to } = ProcessLedger.Addressed.fields;
const Item = Schema.Struct({
  send,
  source: Schema.optionalKey(Schema.String),
  job: Schema.optionalKey(Process.Id),
  current: Schema.optionalKey(Process.Id),
  name: Schema.String,
  operation: Schema.String,
  receipt: Schema.TaggedUnion({
    uncertain: {},
    placed: { stream: Schema.String, entry: EntryId, position: Position, revision: Revision },
    refused: { reason: Schema.String },
  }),
  work: Schema.TaggedUnion({
    unknown: {},
    taken: { entry: EntryId },
    started: { to },
    refused: { reason: Schema.String },
  }),
  outcome: Schema.optionalKey(ProcessLedger.Event),
  occurrences: Schema.optionalKey(Schema.Array(Schema.String)),
});
type Item = typeof Item.Type;
const child = Schema.Struct({
  name: Schema.String,
  id: Process.Id,
  program: Schema.String,
  version: Schema.String,
  state: Schema.String,
});
const Job = Schema.Struct({
  ...child.fields,
  starter: Schema.optionalKey(Schema.String),
  args: Schema.optionalKey(Schema.Json),
  pid: Schema.optionalKey(Process.Pid),
  last: Schema.optionalKey(Process.Pid),
  restart: Schema.optionalKey(Schema.Natural),
  next: Schema.String,
  pending: Schema.Natural,
  children: Schema.Array(child),
  remaining: Schema.Array(Schema.Natural),
  waits: Schema.Array(Schema.String),
});
type Job = typeof Job.Type;
export const Snapshot = Schema.Struct({
  local: Schema.Array(Item),
  team: Schema.Array(Item),
  jobs: Schema.Array(Job),
  available: Schema.Boolean,
  /** Launches that never left the asker's own computer. Only that computer adds them. */
  unsent: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ id: Schema.String, source: Schema.String, detail: Schema.String }),
    ),
  ),
});
export type Snapshot = typeof Snapshot.Type;
type Computer = Parameters<typeof authenticate>[2];
type Chain = Arrays.NonEmptyReadonlyArray<Sender>;
type Id = typeof Process.Id.Type;
type Record = ReturnType<typeof evidence>;
const matches = (job: string | undefined, name: string, id?: Id) =>
  !job || name === job || id === job;
export const flowStart = Schema.decodeUnknownOption(Input.cases.start);
const op = Schema.decodeUnknownOption(Schema.Struct({ _tag: Schema.NonEmptyString }));

export function localItem({ read, job }: Query, call: Call, source?: string): Item[] {
  const { to, send, message, checked } = call;
  if (
    to.room !== read.room ||
    to.computer !== read.computer ||
    (checked && !Equal.equals(checked.room, read))
  )
    return [];
  const start = Option.getOrUndefined(flowStart(message));
  const name = start?.alias ?? start?.start.program.name ?? to.name;
  if (!matches(job, name, to.id)) return [];
  return [
    {
      send,
      name,
      operation: start?.start.program.name ?? "input",
      ...(source !== undefined ? { source } : {}),
      receipt: { _tag: "uncertain" },
      work: { _tag: "unknown" },
    },
  ];
}

type Target = { sources: Source[]; paused: boolean; starter?: string; args?: Schema.Json };
export const unavailable = (cause: unknown) =>
  Schema.is(SendFailed)(cause) ? cause : failure("unavailable", cause);

/**
 * Whether the person whose host started this script wrote this row. That host refuses a script's send itself when the sender is gone from
 * the project. The start is one row under one key, so nobody can add a second one.
 */
function byHost(
  tx: Transaction,
  { send, to }: Record["saved"],
  writers: ReturnType<typeof readersOf>,
) {
  const parent = to.id && registration(tx, { name: to.name, id: to.id }).original?.parent;
  if (!parent || parent.id !== send.issuer) return false;
  const start = tx.get(
    ProcessLedger.streamOf(Process.Name.make(parent.process)),
    EntryId.make("starting:" + send.issuer),
  );
  return Option.exists(
    Option.flatMap(start, (row) => stamp(row.metadata.identity)),
    ({ senders }) => Equal.equals(readersOf(senders), writers),
  );
}

/** Check the caller and the original room read. Every later join uses this access. */
export function enter(
  tx: Transaction,
  computer: Computer,
  chain: Chain,
  door: SendDoor["Service"],
  read: Read,
) {
  const { project, place } = computer;
  const auth = authenticate(tx, door, computer, chain);
  if (Result.isFailure(auth)) throw auth.failure;
  const gate = auth.success;
  const readers = readersOf(chain);
  const state = Result.getOrThrow(access(tx, project, chain));
  const allowed = (room: string) =>
    state.view.route(room).length > 0 &&
    state.view
      .route(room)
      .every(
        (id) =>
          Result.isSuccess(gate.check(id, "read")) &&
          Result.isSuccess(state.gate.check(id, "read")),
      );
  const valid = proof(state, read.room, project, place, readers);
  if (!allowed(read.room) || Result.isFailure(valid) || !Equal.equals(valid.success, read))
    throw failure("denied");
  const readable = ({ start, selections }: typeof Input.cases.start.Type) =>
    allowed(start.program.source.room) &&
    selections.every((s) => typeof s.room === "string" && allowed(s.room));
  return { gate, readers, allowed, readable };
}

type Found = { readonly row: Entry; readonly step: ReturnType<typeof stepDecision> };
type Joined = {
  readonly record: Record;
  readonly senders: Chain;
  readonly denied: boolean;
  /** The process or room that holds the input. A receipt refused before the inbox has none. */
  readonly target?: typeof to.Type;
  readonly start?: typeof Input.cases.start.Type | undefined;
  readonly original?: ReturnType<typeof registration>["original"];
};
/** Join one receipt to its original inbox entry, refusal, room decision and registration. */
export function join(
  tx: Transaction,
  row: Entry,
  { project, place }: Computer,
  room: string,
  found?: Found,
): Joined | undefined {
  const record = evidence(tx, row);
  const { saved, message } = record;
  const { to: destination, decision, send } = saved;
  if (saved.project !== project || saved.home !== place || destination.room !== room) return;
  // What a program sent by its own right is nobody's request.
  if (Option.isSome(projectOf(row.metadata))) return;
  const { senders } = Option.getOrThrow(stamp(row.metadata.identity));
  const writers = readersOf(senders);
  if (!Equal.equals(writers, saved.senders)) {
    if (decision._tag !== "refused") throw failure("unavailable");
    // A refusal that names a sender who did not write it, and that is not the host's, is nobody's.
    if (!byHost(tx, saved, writers)) return;
  }
  if (decision._tag === "refused") {
    if (found || saved.source !== undefined) throw failure("unavailable");
    return { record, senders, denied: false };
  }
  const mail = Option.getOrThrow(tx.get(decision.stream, decision.entry));
  if (!Equal.equals(mail.metadata.identity, row.metadata.identity)) throw failure("unavailable");
  const target = Schema.decodeUnknownSync(to, strict)(destination);
  if (target.computer !== place) throw failure("unavailable");
  const refused = Option.getOrUndefined(tx.get("os/refusals", row.id));
  if (refused) {
    const { entry, revision } = decision;
    if (
      found ||
      refused.type !== "refused" ||
      refused.stream !== "os/refusals" ||
      refused.id !== row.id ||
      refused.position <= row.position ||
      !Equal.equals(refused.metadata.writer, { _tag: "runner" }) ||
      !refuses(refused.body, { send, to: target, entry, revision })
    )
      throw failure("unavailable");
  }
  const start = target.name.startsWith("rooms/")
    ? Option.getOrUndefined(flowStart(message))
    : undefined;
  const joined = { record, senders, denied: !!refused, target, start };
  if (!found) return joined;
  const { step } = found;
  if (
    !start ||
    found.row.position <= row.position ||
    !Equal.equals(step.to, target) ||
    step.entry !== decision.entry ||
    !Equal.equals(step.send, send) ||
    !Equal.equals(step.senders, senders)
  )
    throw failure("unavailable");
  if (step.result._tag !== "started") return joined;
  const job = step.result.to;
  if (job.room !== room || job.computer !== place) throw failure("unavailable");
  const { original } = registration(tx, job);
  const launch = Option.getOrThrow(
    tx.get(ProcessLedger.streamOf(job.name), EntryId.make("starting:" + job.id)),
  );
  if (
    launch.type !== "starting" ||
    launch.position <= row.position ||
    launch.position >= found.row.position ||
    !Equal.equals(launch.body, original) ||
    !Equal.equals(launch.metadata.initiator, mail.metadata) ||
    original?.version !== start.start.program.version ||
    original.program !== start.start.program.source.registration
  )
    throw failure("unavailable");
  return { ...joined, original };
}

type Registered = ReturnType<typeof registration>;
/** Whether a script made this process as a step of its own. What is sent to it is the script's business. */
export const isStepOf = (tx: Transaction, { name, id }: typeof to.Type) => {
  const { original } = registration(tx, { name, id });
  return !!original?.parent?.id && name.startsWith("flow/" + original.parent.id + "/");
};
/**
 * Reads a job of the room as this reader may: `"hidden"` when they may not, and nothing when the job has no version to describe it by. Access is
 * checked before the program version is looked up. With access but not its current version installed, the reader's lines stay with no job to describe.
 */
export function inJob<A>(
  tx: Transaction,
  job: typeof to.Type,
  {
    read,
    computer,
    executable,
    reader,
    room,
    allowed,
  }: {
    readonly read: Read;
    readonly computer: Computer;
    readonly executable: Rooms["executable"] | undefined;
    readonly reader: () => ReturnType<typeof permission>;
    /** The room's flow, for a job that it started. */
    readonly room?: typeof to.Type | undefined;
    /** Called once this reader is known to be allowed the job, by its own records. What fails later is said of a job they know. */
    readonly allowed?: () => void;
  },
  use: (
    sources: Source[],
    found: Registered & { original: NonNullable<Registered["original"]> },
  ) => A,
): A | "hidden" | undefined {
  const found = registration(tx, job);
  const { original, effective } = found;
  if (!original || original.room !== read.room || original.place !== computer.place)
    throw failure("unavailable");
  if (room && (original.parent?.id !== room.id || original.parent.process !== room.name))
    throw failure("unavailable");
  if (!original.version) {
    // It has no folder of its own to ask about, so whoever may read its room may know of it.
    allowed?.();
    return;
  }
  try {
    const { name, id } = job;
    const none = undefined;
    const { sources } = capture(reader(), name, id, executable, none, none, none, allowed);
    return use(sources, { ...found, original });
  } catch (cause) {
    if (cause instanceof Revoked) return "hidden";
    if (executable?.(effective(original))) throw cause;
  }
}

// Check every join against the original inbox, even if this device was registered later.
function collect(
  tx: Transaction,
  computer: Computer,
  chain: Chain,
  door: SendDoor["Service"],
  read: Read,
  executable: Rooms["executable"] | undefined,
  names: readonly string[],
) {
  const { project, place } = computer;
  const { gate, readers, allowed, readable } = enter(tx, computer, chain, door, read);
  const steps = new Map(
    Result.getOrThrow(rows(tx, "os/steps")).map((row) => [
      row.id,
      { row, step: stepDecision(row) },
    ]),
  );
  const targets = new Map<Id, Target>();
  const records: {
    record: Record;
    result?: ReturnType<typeof stepDecision>["result"];
    visible: boolean;
  }[] = [];
  const hidden = new Set<Id>();
  const denied = new Set<string>();
  let reader: ReturnType<typeof permission> | undefined;
  const add = (job: typeof to.Type, room?: typeof to.Type) => {
    if (targets.has(job.id) || hidden.has(job.id)) return;
    const target = inJob(
      tx,
      job,
      {
        read,
        computer,
        executable,
        reader: () => (reader ??= permission(tx, gate, chain, { project, place, readers })),
        room,
      },
      (sources, { original, holder }): Target => {
        const starter = room
          ? readersOf([Result.getOrThrow(roomStarter(tx, room, job))])[0].id
          : undefined;
        const paused =
          holder?.id === job.id &&
          typeof waiting(tx, job, { project, computer: place }) === "number";
        let args = original.args;
        if (scriptStart(sources[0]!.program)) {
          // The launch also holds program text, read proofs and borrowed identities.
          const launch = Schema.decodeUnknownSync(Launch, strict)(args);
          args =
            !launch.borrowed.length && launch.selections.every((s) => allowed(s.room))
              ? launch.args
              : undefined;
        }
        return {
          sources,
          paused,
          ...(starter ? { starter } : {}),
          ...(args === undefined ? {} : { args }),
        };
      },
    );
    if (target === "hidden") hidden.add(job.id);
    else if (target) targets.set(job.id, target);
  };
  for (const row of Result.getOrThrow(rows(tx, "os/sends"))) {
    const found = steps.get(row.id);
    const joined = join(tx, row, computer, read.room, found);
    if (!joined) continue;
    const { record, target, start } = joined;
    const mine = permitted(tx, record, readers[0]);
    if (!target) {
      if (mine) records.push({ record, visible: true });
      continue;
    }
    if (joined.denied) denied.add(row.id);
    const visible = !start || readable(start);
    if (found) {
      const { result } = found.step;
      if (result._tag === "started") {
        if (visible) add(result.to, target);
        else hidden.add(result.to.id);
      }
    } else if (!target.name.startsWith("rooms/")) {
      if (isStepOf(tx, target)) continue;
      if (mine) add(target);
    }
    if (mine || found)
      records.push({
        record,
        visible: mine && visible,
        ...(found ? { result: found.step.result } : {}),
      });
  }
  for (const { step } of steps.values()) {
    if (
      step.to.room === read.room &&
      !records.some(({ record }) => Equal.equals(record.saved.send, step.send))
    )
      throw failure("unavailable");
  }
  // Other readers may see a live job, never its starter's private submission.
  for (const stream of names) {
    const name = Process.Name.make(stream.slice("processes/".length));
    if (/^(?:steps|rooms|unnamed)\//u.test(name)) continue;
    const { holder } = Result.getOrThrow(ProcessLedger.registration(tx, name));
    if (
      !holder ||
      holder.room !== read.room ||
      holder.place !== place ||
      !publicName(name, holder.parent?.id, holder.id)
    )
      continue;
    add({ name, id: holder.id, room: read.room, computer: place });
  }
  return { records, targets, hidden, denied };
}

type Picture = Effect.Success<ReturnType<typeof project>>;
/**
 * What the steps of each job wait for in their programs' own words, in the order of the steps. The log names a program whose words cannot be
 * read, never what it holds. Eight steps are asked at once, so a few that never answer cost one wait and not one each.
 */
const reasons = Effect.fnUntraced(function* (jobs: ReadonlyMap<Id, Picture>) {
  const steps = [...jobs].flatMap(([job, { all }]) =>
    [...all.values()].map(({ source, view }) => ({ job, source, view })),
  );
  const answers = yield* Effect.forEach(
    steps,
    Effect.fnUntraced(function* ({ job, source, view }) {
      const waits = yield* view.waits;
      if (waits !== "broken") return { job, waits };
      yield* Effect.logWarning("What a step waits for cannot be read").pipe(
        Effect.annotateLogs({
          program: Program.binding(source.program).name,
          version: source.start.version,
        }),
      );
      return { job, waits: [] };
    }),
    { concurrency: 8 },
  );
  const said = new Map<Id, string[]>();
  for (const { job, waits } of answers) said.set(job, [...(said.get(job) ?? []), ...waits]);
  return said;
});

function details(
  { sources, paused, starter, args }: Target,
  picture: Picture,
  denied: ReadonlySet<string>,
  said: readonly string[],
): Job {
  const source = sources[0]!;
  const { start, facts } = source;
  const { id, process: name, program, version } = start;
  const first = picture.steps[0]!;
  const { life, released } = Result.getOrThrow(ProcessLedger.registration(frozen(facts), name, id));
  const live = life.started?.id === id && !released;
  // Out of restarts: it keeps its work and takes no input until it is given another life.
  const held = live && life.final === false && life.fate._tag === "gone";
  const last = facts.findLast((r) => Schema.is(ProcessLedger.Started)(r.body) && r.body.id === id);
  const pid = last && Schema.decodeUnknownSync(ProcessLedger.Started)(last.body).pid;
  const restart = live ? (life.decision ?? life.local) : undefined;
  const state =
    released || first.activity === "ended"
      ? "ended"
      : live && (life.closing || (held && life.stopping))
        ? "stopping"
        : live && ["down", "owed"].includes(life.fate._tag)
          ? "restarting"
          : held
            ? "exhausted"
            : paused
              ? "paused"
              : first.activity;
  const children = picture.steps.slice(1).map(({ name, id, program, version, activity }) => ({
    name,
    id,
    program,
    version,
    state: activity,
  }));
  const remaining: number[] = [];
  const waits = new Set(said);
  let pending = 0;
  for (const [owner, { source, view, taken }] of picture.all) {
    const script = scriptStart(source.program);
    if (!view.exited)
      pending +=
        Array.from(source.inbox.keys()).filter(
          (key) =>
            !denied.has(key) &&
            !taken.has(key) &&
            !view.ignored.has(source.inbox.get(key)!.row.revision) &&
            !view.inputs.some((input) => input.input.id === String(source.inbox.get(key)!.row.id)),
        ).length + view.busy.size;
    if (!script) continue;
    const saved = view.turns.findLast((t) => t.answer.value.writes.script)?.answer.value.writes
      .script;
    if (!saved) continue;
    const value = Schema.decodeUnknownSync(Saved, strict)(saved);
    const visible = (id: Id) => picture.all.get(id)?.source.point.owner === owner;
    // A process the script's caller gave it is no step of its own, and no part of this picture.
    const shown = (slot: number) => {
      const step = value.children[slot];
      return !!step && visible(step.id);
    };
    if (value.waiting && visible(value.waiting.source)) waits.add(value.waiting.reason);
    for (const action of [...value.actions, ...value.reviews.map((r) => r.action)]) {
      if (
        visible(action.to.id) &&
        !picture.all
          .get(action.to.id)
          ?.source.inbox.has(keyOf({ issuer: owner, local: action.local }))
      )
        pending++;
    }
    for (const count of value.counts) {
      const routes = (source.lines?.routes ?? []).filter((route) => route.line === count.line);
      if (
        routes.length &&
        routes.every(
          (r) =>
            shown(r.source) &&
            (!r.send || shown(r.send.slot)) &&
            (!r.limit?.refill || shown(r.limit.refill.source)),
        )
      )
        remaining.push(count.remaining);
    }
  }
  const next =
    state === "paused"
      ? "resume"
      : state === "ended"
        ? "none"
        : // No deadline and no new version moves a held service: only a stop, or a member where the host has a page.
          state === "exhausted" && start.role === "root"
          ? noWayBack
          : // A held job, or one that was taken over, has no life here and refuses input.
            state === "idle" && live && life.fate._tag === "live" && !pending && !waits.size
            ? "send input"
            : "wait";
  return {
    id,
    name: source.label,
    program,
    version: version!,
    state,
    next,
    pending,
    children,
    remaining,
    waits: [...waits],
    ...(starter ? { starter } : {}),
    ...(pid
      ? state !== "ended" && live && life.fate._tag === "live"
        ? { pid }
        : { last: pid }
      : {}),
    ...(restart?._tag === "restart" ? { restart: restart.due } : {}),
    ...(args !== undefined ? { args } : {}),
  };
}

export function inspection(
  ledger: Ledger["Service"],
  computer: Computer,
  chain: Chain,
  executable: Rooms["executable"] | undefined,
) {
  return Effect.fnUntraced(
    function* (query: Query): Effect.fn.Return<Snapshot, SendFailed, SendDoor> {
      const { read, job } = yield* Schema.decodeUnknownEffect(
        Query,
        strict,
      )(query).pipe(Effect.mapError((cause) => failure("invalid", cause)));
      const door = yield* SendDoor;
      const names = yield* Stream.runCollect(ledger.streams("processes/")).pipe(
        Effect.mapError(unavailable),
      );
      const lookup = ledger
        .transaction((tx) =>
          Result.try({
            try: () => collect(tx, computer, chain, door, read, executable, names),
            catch: unavailable,
          }),
        )
        .pipe(Effect.mapError(unavailable), Effect.flatMap(Effect.fromResult));
      const snapshot = yield* lookup;
      const jobs: Job[] = [];
      const pictures = new Map<Id, Picture>();
      const team: Item[] = [];
      const current = new Map<string, Id>();
      const asked = new Map<Id, Picture>();
      for (const [id, target] of snapshot.targets) {
        const picture = yield* project(target.sources, computer, undefined, "history");
        pictures.set(id, picture);
        const { name, activity } = picture.steps[0]!;
        if (activity !== "ended" && matches(job, name, id)) asked.set(id, picture);
      }
      const said = yield* reasons(asked);
      for (const [id, target] of snapshot.targets) {
        const detail = details(target, pictures.get(id)!, snapshot.denied, said.get(id) ?? []);
        if (detail.state !== "ended") current.set(detail.name, id);
        if (
          matches(job, detail.name, id) &&
          (detail.state !== "ended" ||
            snapshot.records.some(
              ({ record, visible, result }) =>
                visible &&
                (record.saved.to.id === id || (result?._tag === "started" && result.to.id === id)),
            ))
        )
          jobs.push(detail);
      }
      for (const { record, visible, result } of snapshot.records) {
        const { send, to, decision, source } = yield* verify(record);
        if (!visible) continue;
        const shared = to.name.startsWith("rooms/");
        const start = shared ? Option.getOrUndefined(flowStart(record.message)) : undefined;
        const id = result?._tag === "started" ? result.to.id : shared ? undefined : to.id;
        if (id && snapshot.hidden.has(id)) continue;
        const picture = id && pictures.get(id);
        const step = picture?.steps[0];
        const name = step?.name ?? start?.alias ?? start?.start.program.name ?? to.name;
        if (!matches(job, name, id)) continue;
        const taken = id && picture?.all.get(id)?.taken.get(keyOf(send));
        const denied = snapshot.denied.has(keyOf(send));
        if (denied && taken) return yield* failure("unavailable");
        const holder = current.get(name);
        const events =
          id && taken
            ? (picture?.all.get(id)?.view.events.filter((e) => e.turn === taken.input.id) ?? [])
            : [];
        const outcome =
          result?._tag === "started"
            ? step?.ending
            : events.find(({ event }) => !ProcessLedger.Event.guards.event(event))?.event;
        // Join only this permitted turn. A second identical command has different occurrences.
        const occurrences =
          source === undefined
            ? []
            : yield* Effect.forEach(events, (event) =>
                eventKey(event.source, event.turn, event.index),
              );
        const operation =
          start?.start.program.name ?? Option.getOrUndefined(op(record.message))?._tag ?? "input";
        team.push({
          send,
          name,
          operation,
          ...(id ? { job: id } : {}),
          ...(holder ? { current: holder } : {}),
          ...(source !== undefined ? { source } : {}),
          receipt: decision._tag === "accepted" ? { ...decision, _tag: "placed" } : decision,
          work: denied
            ? { _tag: "refused", reason: "denied" }
            : (result ??
              (taken && decision._tag === "accepted"
                ? { _tag: "taken", entry: decision.entry }
                : { _tag: "unknown" })),
          ...(outcome ? { outcome } : {}),
          ...(occurrences.length ? { occurrences } : {}),
        });
      }
      const check = yield* lookup;
      if (!Equal.equals(snapshot, check)) return yield* failure("denied");
      return { local: [], team, jobs, available: true };
    },
    Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
  );
}
