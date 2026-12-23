import { eventSourcedStore } from "@demlik/tea/persistence";
import {
  type Entry,
  type Position,
  type RemoteLedger,
  Revision,
  type Transaction,
} from "@kalfa/ledger";
import { type Context, Effect, Equal, Match, Option, Result, Schema, Stream } from "effect";

import type { Any } from "../Program.ts";
import { DeliveryId, type Metadata } from "../Step.ts";
import { answersOnce, isFinal } from "./declaration.ts";
import * as facts from "./facts.ts";
import { priorTimer } from "./journal.ts";
import { framed } from "./ledger.ts";
import { factsIn, processesOf, unavailable } from "./ledgerFacts.ts";
import { applySuccess, logged, type Input, type Model, Success } from "./machine.ts";
import { viewOf } from "./owned.ts";
import { given, runnableOf, type Parts } from "./parts.ts";
import { runsPlain } from "./plain.ts";
import { type Id, type Name, refusedEnd } from "./schemas.ts";
import { bufferContext, Event, Names, runsWith, StepBuffer } from "./step.ts";
import { keyFor } from "./tool.ts";
import { showCodec } from "./view.ts";
import { walk } from "./walk.ts";
import { saysWaits, waitsFrom } from "./words.ts";

interface Source {
  readonly name: Name;
  readonly id: Id;
  readonly owner?: Id;
  readonly version: string;
  readonly program: Any;
  /** The host holds this flow, with its steps, when its restarts run out. */
  readonly held?: boolean;
  /** What the program is given, as its registry told `opened`. Its outputs then run with this alone, and else with the reader's services. */
  readonly given?: Context.Context<never>;
}
interface Occurrence {
  readonly source: Id;
  readonly position: number;
  readonly revision: number;
  readonly index: number;
  readonly turn: DeliveryId;
  readonly metadata: Metadata;
  readonly event: typeof Event.Type;
}
interface View {
  readonly outputs: Schema.Json;
  readonly events: readonly Occurrence[];
}
const rows = (tx: Pick<Transaction, "read">, stream: string) => [
  ...walk(Revision.make(0), (after) => tx.read(stream, after)),
];

const occurrence = (
  { position, revision, metadata }: Entry,
  source: Id,
  { pid }: facts.Started,
  reason: facts.Exited["reason"],
): Occurrence => ({
  source,
  position,
  revision,
  index: 0,
  turn: DeliveryId.make(pid),
  metadata,
  event: { _tag: "ended", reason },
});

// `settled` is the release of a job that was taken over. That is no ending, since the job can go on in
// its new place, but the inputs sent to it here get no later result.
// `parked` is the `ended` of a held job, while no later life or stop has followed it.
// `moved` says another place has the job now, and no life of it has started here since.
function permanent(
  entries: readonly Entry[],
  id: Id,
): {
  readonly exit?: Occurrence;
  readonly parked?: Position;
  readonly settled?: Position;
  readonly moved?: true;
} {
  let active = false;
  let kept = false;
  let parked: Position | undefined;
  let life: facts.Started | undefined;
  let last: facts.Started | undefined;
  let down: facts.Exited | undefined;
  for (const row of entries) {
    const fact = Option.getOrThrow(facts.decode(row.body));
    if ("request" in fact && "journal" in fact) {
      active = fact.id === id;
      kept = facts.canBeHeld(fact);
    }
    // A crash can leave out the entry that says the job ended. No life can follow `released`, so
    // the job is over there at the latest. After a takeover it can come while the next job of this
    // name already runs, so it ends only the job it names.
    const ends = fact._tag === "released" || (fact._tag === "closing" && parked);
    if (ends && fact.id === id && last && !life) return { settled: row.position };
    if (ends && fact.id === id && last)
      return { exit: occurrence(row, id, last, down?.reason ?? { _tag: "shutdown" }) };
    if (fact._tag === "released" && fact.id === id) active = false;
    if (!active) continue;
    if ("journal" in fact && "pid" in fact) {
      life = last = fact;
      down = undefined;
      parked = undefined;
      continue;
    }
    if (!life || !("pid" in fact) || life.pid !== fact.pid) continue;
    if (fact._tag === "taken_over") {
      life = undefined;
      continue;
    }
    if ("reason" in fact && fact.down) {
      down = fact;
      continue;
    }
    if (fact._tag === "ended" && kept) {
      parked = row.position;
      continue;
    }
    const reason = Match.valueTags(fact, {
      exited: (f) => f.reason,
      ended: () => down?.reason,
      owed: () => undefined,
    });
    if (reason) return { exit: occurrence(row, id, life, reason) };
  }
  if (parked) return { parked };
  return last && !life ? { moved: true } : {};
}

// Let tea validate its own sequence, answer ids and saved transitions. Keep the Ledger
// positions alongside tea's sequence numbers, which do not count ownership records.
export function journal(stream: string, entries: readonly Entry[]) {
  const read = entries.map((entry, i) => ({ seq: i + 1, record: JSON.stringify(entry.body) }));
  const { entries: lines } = viewOf(stream, { _tag: "read", head: read.length, entries: read });
  const key = JSON.stringify([stream, "log"]);
  return eventSourcedStore(
    {
      read: (target, after) =>
        Promise.resolve({
          _tag: "read",
          head: target === key ? lines.length : 0,
          entries: target === key ? lines.slice(after) : [],
        }),
      append: () => Promise.reject(new Error("read only")),
      close: () => Promise.resolve(),
    },
    { ...logged, key: stream },
  ).readLog();
}

const requestOf = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);

/** A child can start before the parent saves its tool answer. Match its request to
 * the durable command, including keys shortened for long delivery ids. */
export function childOrigin(
  tx: Transaction,
  name: Name,
  id: Id,
  request: string,
): Effect.Effect<Metadata | "init" | undefined> {
  const [owner, key] = requestOf(request);
  const use = /^tool-([1-9][0-9]*)(?:\.h)?:/u.exec(key);
  if (owner !== id || !use) return Effect.succeed(undefined);
  const stream = processesOf(name);
  const start = Result.getOrThrow(factsIn(rows(tx, stream), name, stream, id)).original;
  if (!start) return Effect.succeed(undefined);
  const log = "journal/" + start.journal;
  const all = rows(tx, log);
  if (all[0]?.type !== "opened" || !all.every(framed)) return Effect.succeed(undefined);
  return Effect.gen(function* () {
    const { records } = yield* Effect.promise(() => journal(log, all));
    for (const { record } of records) {
      if (!("owed" in record)) continue;
      for (const { effect } of record.owed) {
        if (effect._tag !== "step" || (yield* keyFor(Number(use[1]), effect.id)) !== key) continue;
        return (
          effect.source ??
          (effect.id.startsWith("timer:")
            ? priorTimer(records, effect.id.slice(6))
            : effect.metadata)
        );
      }
    }
  });
}

const projection = Effect.fnUntraced(function* (
  parts: Parts,
  start: facts.Starting,
  states: Readonly<Record<string, unknown>>,
) {
  const codec = showCodec(parts);
  if (!parts.output || !codec) return {};
  const args = parts.args
    ? yield* Schema.decodeUnknownEffect(
        Schema.make<Schema.Codec<unknown, Schema.Json>>(Schema.toCodecJson(parts.args).ast),
      )(start.args).pipe(Effect.orDie)
    : undefined;
  const buffer = new StepBuffer(new Names(parts.name), states, "outputs");
  const shown = yield* parts
    .output(given(args, !!parts.args))
    .pipe(Effect.provideContext(bufferContext(buffer)), Effect.orDie);
  return yield* Schema.encodeUnknownEffect(codec, { onExcessProperty: "error" })(shown).pipe(
    Effect.orDie,
  );
});

function valid(parts: Parts, event: typeof Event.Type, refused: boolean) {
  // A flow ends with any reason. A program that answers once has just the bare end of a refused step.
  if (Event.guards.ended(event))
    return parts.committed !== undefined
      ? !refused
      : refused && answersOnce(parts.declaration) && Equal.equals(event, refusedEnd);
  const fields = parts.declaration?.events;
  const field = fields && Object.hasOwn(fields, event.name) ? fields[event.name] : undefined;
  return (
    field &&
    isFinal(field) === Event.guards.ending(event) &&
    Result.isSuccess(
      runsPlain(() =>
        Schema.decodeUnknownResult(Schema.toCodecJson(field), { onExcessProperty: "error" })(
          event.data,
        ),
      ),
    )
  );
}

/** A flow is told as ended at its release, after everything it started. Any other process is told at its
 * exit. A room's shared flow held after its last restart can still come back, so `permanent` gives it no
 * exit and it stays open until a stop has released it. Any other flow its host says it holds is told at
 * its last restart: no release is due, since it keeps its steps. */
function toldAt(copy: Copy, start: facts.Starting, exit: Occurrence | undefined, held = false) {
  if (!exit || start.role !== "flow") return exit;
  const rows = copy(processesOf(start.process));
  const find = (tag: "closing" | "released") =>
    rows.find((e) =>
      Option.exists(facts.decode(e.body), (f) => f._tag === tag && f.id === start.id),
    );
  const spent = rows.some((e) => e.position === exit.position && e.type === "ended");
  // A stop can also write `ended`, for a flow that was between two lives. Its `closing` comes first.
  const closing = find("closing");
  const stopped = closing && closing.position < exit.position;
  if (held && spent && !stopped) return exit;
  const row = find("released");
  return row && { ...exit, position: row.position, revision: row.revision };
}

type Saved = { answer: typeof Success.Type; position: Position; revision: number };

function matches({ cmd, value }: typeof Success.Type, next: Model) {
  return (
    (!value.finish || next.finished === cmd.id) &&
    Equal.equals(next.states, { ...cmd.states, ...value.writes })
  );
}

const answeredIn = Schema.decodeUnknownOption(
  Schema.Struct({
    record: Schema.TaggedStruct("message", {
      msg: Schema.TaggedStruct("step_ok", {
        value: Schema.Struct({ finish: Schema.optionalKey(Schema.Boolean) }),
      }),
    }),
  }),
);

type Copy = (key: string) => readonly Entry[];

// Capture one exact registration from a transaction or a bounded Ledger prefix.
function capture(copy: Copy, name: Name, id: Id) {
  const stream = processesOf(name);
  const entries = copy(stream);
  const history = factsIn(entries, name, stream, id);
  if (Result.isFailure(history)) return;
  const original = history.success.original;
  if (!original) return;
  const start = history.success.effective(original);
  const ready = entries.find((e) =>
    Option.exists(
      facts.decode(e.body),
      (f) => "journal" in f && "pid" in f && f.id === id && f.journal === start.journal,
    ),
  );
  if (!ready) return;
  const { exit, parked, settled, moved } = permanent(entries, id);
  const key = "journal/" + start.journal;
  const all = copy(key);
  if (all[0]?.type !== "opened" || !all.every(framed)) return;
  const records = all.filter((row) => row.type !== "opened");
  const read = Effect.gen(function* () {
    const log = yield* Effect.promise(() => journal(key, all));
    const pending = new Map<string, Saved>();
    const failures: { input: Pick<Input, "id" | "message" | "metadata">; position: Position }[] =
      [];
    const owed = new Map<number, unknown>();
    // Older journal entries lack the answer number. The saved command must still match.
    const wasOwed = (answerTo: number | undefined, cmd: unknown) =>
      answerTo === undefined
        ? [...owed.values()].some((effect) => Equal.equals(effect, cmd))
        : Equal.equals(owed.get(answerTo), cmd);
    const applied: Saved[] = [];
    const inputs: Array<{ input: Input; position: Position; revision: Revision }> = [];
    const ignored = new Set<number>();
    const busy = new Set<string>();
    const handoffs = new Set<number>();
    const returning = new Set<string>();
    let model: Model | undefined;
    for (const { seq, record } of log.records) {
      const row = records[seq - 1]!;
      if (row.type !== record._tag) return Option.none();
      if ("owed" in record) for (const command of record.owed) owed.set(command.id, command.effect);
      if (!exit || row.position < exit.position) {
        if ("owed" in record)
          for (const { id, effect } of record.owed) {
            if (effect._tag === "handoff") handoffs.add(id);
            if (effect._tag === "step") busy.add(effect.id);
          }
        if ("msg" in record) {
          const { msg } = record;
          if (msg._tag === "ignored") ignored.add(msg.inbox);
          if (msg._tag === "input") {
            inputs.push({ input: msg, position: row.position, revision: row.revision });
            busy.add(msg.id);
          } else if (msg._tag === "handoff_ok" || msg._tag === "handoff_err") {
            if (record.answerTo !== undefined) handoffs.delete(record.answerTo);
            if (msg._tag === "handoff_ok") returning.add(msg.value.id);
          } else if ("cmd" in msg && msg.cmd._tag === "step") {
            busy.delete(msg.cmd.id);
            returning.delete(msg.cmd.id);
          }
        }
      }
      if ("msg" in record && record.msg._tag === "step_err" && record.msg.cmd._tag === "step") {
        if (!wasOwed(record.answerTo, record.msg.cmd)) return Option.none();
        failures.push({ input: record.msg.cmd, position: row.position });
      }
      if ("msg" in record && Schema.is(Success)(record.msg)) {
        if (!wasOwed(record.answerTo, record.msg.cmd)) return Option.none();
        pending.set(record.id, {
          answer: record.msg,
          position: row.position,
          revision: row.revision,
        });
      }
      if (!("sourceId" in record)) continue;
      const saved = pending.get(record.sourceId);
      pending.delete(record.sourceId);
      if (!("state" in record) || (exit && (saved?.position ?? row.position) >= exit.position))
        continue;
      model = record.state;
      if (saved) {
        if (!matches(saved.answer, model)) return Option.none();
        applied.push(saved);
      }
    }
    return Option.some({
      applied,
      pending,
      failures,
      model,
      inputs,
      ignored,
      busy,
      handoff: handoffs.size > 0 || returning.size > 0,
    });
  });
  return { start, exit, parked, settled, moved, read };
}

const byId = <A>(items: readonly A[], id: (item: A) => string) => {
  const found = new Map<string, A[]>();
  for (const item of items) {
    const same = found.get(id(item));
    if (same) same.push(item);
    else found.set(id(item), [item]);
  }
  return (id: string): readonly A[] => found.get(id) ?? [];
};

/**
 * Check deliveries to one process against the exact saved commands, including a reply saved before its application. A cursor says nothing about
 * whether a handler ran. The process's history is read and checked once, and the answer tells what became of each delivery asked about.
 */
export function deliveryResults(tx: Pick<Transaction, "read">, name: Name, id: Id) {
  const snapshot = capture((stream) => rows(tx, stream), name, id);
  if (!snapshot) return Effect.succeedNone;
  const { start, exit, settled } = snapshot;
  // The new place can take or answer an input after the release. The result given there stays.
  const shown = ({ position }: { position: Position }) => !settled || position < settled;
  return Effect.map(
    snapshot.read,
    Option.map(({ applied, pending, failures, inputs }) => {
      const takings = byId(inputs, ({ input }) => String(input.id));
      const answered = byId([...applied, ...pending.values()], ({ answer }) =>
        String(answer.cmd.id),
      );
      const failed = byId(failures, ({ input }) => String(input.id));
      return (entry: Entry, message: Schema.Json) => {
        const check = (
          input: Pick<Input, "id" | "message" | "metadata">,
          { position }: { position: Position },
        ) => {
          if (
            position <= entry.position ||
            !Equal.equals(input.message, message) ||
            !Equal.equals(input.metadata, entry.metadata)
          )
            throw new Error("invalid delivery evidence");
          return true;
        };
        const taking = takings(entry.id).find(
          (taking) =>
            check(taking.input, taking) &&
            shown(taking) &&
            (taking.input.inbox === undefined || taking.input.inbox === entry.revision),
        );
        const answers = answered(entry.id).filter((saved) => check(saved.answer.cmd, saved));
        const rejected = failed(entry.id).filter((failure) => check(failure.input, failure));
        if (answers.length + rejected.length > 1) throw new Error("multiple delivery answers");
        const saved = answers.find(shown);
        // A refusal that ended its program is saved as an answer. To its sender it is a refusal, with the reason.
        const refusal = saved?.answer.value.refused;
        return {
          taken: !!taking,
          takenAt: taking?.position,
          answered: refusal ? undefined : saved?.position,
          refused: refusal ? saved?.position : rejected.find(shown)?.position,
          refusal: refusal && { program: start.program, ...refusal },
          exited: !!exit,
          ending: exit?.position ?? settled,
        };
      };
    }),
  );
}

/**
 * Whether a process saved the step that finishes it, which its registration may not say yet: the exit is a later write. The last answered
 * step says so, so it looks at the journal's last few rows first, and at twice as many while none of them is an answer.
 */
export function finishing(tx: Pick<Transaction, "read" | "head">, journal: string): boolean {
  const stream = "journal/" + journal;
  const end = tx.head(stream).revision;
  for (let size = 8; ; size *= 2) {
    const from = Revision.make(Math.max(0, end - size));
    const rows = [...walk(from, (after) => tx.read(stream, after))];
    const answer = rows.map(({ body }) => answeredIn(body)).findLast(Option.isSome);
    if (answer) return answer.value.record.msg.value.finish === true;
    if (from === 0) return false;
  }
}

/** What became of one delivery. */
export const deliveryResult = (
  tx: Pick<Transaction, "read">,
  name: Name,
  id: Id,
  entry: Entry,
  message: Schema.Json,
) =>
  Effect.map(
    deliveryResults(tx, name, id),
    Option.map((resultOf) => resultOf(entry, message)),
  );

/** The position of the successful answer, including a quiet step. Its application only confirms it. */
export function readStepPosition(
  tx: Transaction,
  name: Name,
  id: Id,
  step: DeliveryId,
): Effect.Effect<Option.Option<Position>> {
  const snapshot = capture((stream) => rows(tx, stream), name, id);
  if (!snapshot) return Effect.succeedNone;
  return Effect.map(
    snapshot.read,
    Option.flatMap(({ applied, pending }) => {
      const found = applied.filter((s) => s.answer.cmd.id === step);
      if (found.length !== 1 || [...pending.values()].some((s) => s.answer.cmd.id === step))
        return Option.none();
      return Option.some(found[0]!.position);
    }),
  );
}

/** An exclusive bound limits publications, never the later transitions that prove them. */
export function publications(
  tx: Transaction,
  source: Source,
  before?: Position,
): Effect.Effect<Option.Option<View>> {
  return Effect.map(
    observation(tx, source, before),
    Option.map(({ outputs, events }) => ({ outputs, events })),
  );
}

type HostedSource = Source & { readonly owner: Id; readonly selection?: string };

/** Fill each earlier stream through the last position already seen. A later write
 * cannot move that boundary, even when a sibling keeps publishing. */
export const hostedPublications = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  sources: readonly HostedSource[],
) {
  const streams = new Map<string, readonly Entry[]>();
  for (const source of sources) {
    for (const stream of [processesOf(source.name), "journal/" + source.name + "#" + source.id]) {
      streams.set(
        stream,
        yield* unavailable(Stream.runCollect(ledger.read(stream, Revision.make(0)))),
      );
    }
  }
  const through = Math.max(
    0,
    ...Array.from(streams.values(), (entries) => entries.at(-1)?.position ?? 0),
  );
  for (const [stream, entries] of streams) {
    const last = entries.at(-1);
    if ((last?.position ?? 0) >= through) continue;
    const rest = yield* unavailable(
      Stream.runCollect(
        ledger
          .read(stream, last?.revision ?? Revision.make(0))
          .pipe(Stream.takeWhile((e) => e.position <= through)),
      ),
    );
    streams.set(stream, [...entries, ...rest]);
  }
  const events: Occurrence[] = [];
  for (const source of sources) {
    const snapshot = yield* project(
      source,
      (stream) => streams.get(stream) ?? [],
      source.selection,
    );
    if (Option.isNone(snapshot)) return Option.none();
    events.push(...snapshot.value.events);
  }
  return Option.some(events.sort((a, b) => a.position - b.position || a.index - b.index));
});

/** Validate a captured prefix. The host checks delivery evidence and selects only public fields. */
export function observation(
  tx: Pick<Transaction, "read">,
  source: Source,
  before?: Position,
  follow: boolean | "history" = false,
) {
  return project(source, (stream) => rows(tx, stream), undefined, before, follow);
}

function project(
  source: Source,
  copy: Copy,
  selection?: string,
  before?: Position,
  follow: boolean | "history" = false,
): Effect.Effect<
  Option.Option<
    View & {
      readonly turns: readonly Saved[];
      readonly inputs: readonly { input: Input; position: Position; revision: Revision }[];
      readonly ignored: ReadonlySet<number>;
      readonly busy: ReadonlySet<string>;
      readonly handoff: boolean;
      readonly exited: boolean;
      /**
       * What the process waits for now, in its program's own words, or that they cannot be read. It is empty for a process with no work left
       * here. Only a caller that asks for it runs the program's code, and only of a program that has such words. That code has one second,
       * and what is not done by then cannot be read. Nothing here can stop a plain endless loop, or
       * an output that waits and refuses interruption.
       */
      readonly waits: Effect.Effect<readonly string[] | "broken">;
    }
  >
> {
  const { name, id, owner, program, version } = source;
  const { parts } = runnableOf(program);
  const snapshot = capture(copy, name, id);
  if (!snapshot) return Effect.succeedNone;
  const { start, exit, parked, read } = snapshot;
  const over = exit?.position ?? parked;
  if (
    start.version !== version ||
    start.program !== (selection ?? parts.name) ||
    start.parent?.id !== owner
  )
    return Effect.succeedNone;
  const told = toldAt(copy, start, exit, source.held);
  return Effect.gen(function* () {
    const result = yield* read;
    if (Option.isNone(result)) return Option.none();
    const { applied, pending } = result.value;
    let model = result.value.model;
    const events: Occurrence[] = [];
    let terminal = false;
    const collect = (saved: Saved) => {
      const {
        answer: { value, cmd },
        position,
        revision,
      } = saved;
      if (before !== undefined && position >= before) return true;
      for (const [index, publication] of (value.events ?? []).entries()) {
        if ("event" in publication && !parts.committed) return false;
        const { event, metadata } =
          "event" in publication
            ? publication
            : // A timer's step has no message of its own. It keeps who asked for the timer as `source`.
              { event: publication, metadata: cmd.source ?? cmd.metadata };
        if (terminal || !valid(parts, event, value.refused !== undefined)) return false;
        terminal = !Event.guards.event(event);
        if (terminal && !value.finish) return false;
        events.push({
          source: id,
          position,
          revision,
          index,
          turn: cmd.id,
          metadata,
          event,
        });
      }

      return true;
    };
    for (const saved of applied) {
      if (terminal) break;
      if (!collect(saved)) return Option.none();
    }
    // A live process will apply its pending answer. A held job has no life to apply it now, and
    // once the registration is permanently gone it cannot recover. Validate the answered command and fold its writes here.
    for (const saved of pending.values()) {
      if (
        terminal ||
        (over !== undefined && saved.position >= over) ||
        (before !== undefined && saved.position >= before)
      )
        continue;
      if (over === undefined) {
        if (follow || saved.answer.value.events?.length) return Option.none();
        continue;
      }
      if (!model || !Equal.equals(model.states, saved.answer.cmd.states)) return Option.none();
      model = applySuccess(model, saved.answer);
      if (!matches(saved.answer, model) || !collect(saved)) return Option.none();
      applied.push(saved);
    }
    if (told && !terminal && (before === undefined || told.position < before)) events.push(told);
    // Request history needs only saved events and turns. An output projection invokes user code.
    const { given: services } = source;
    const shown = (services ? runsWith(services) : Effect.suspend)(() =>
      projection(parts, start, model?.states ?? {}),
    );
    const outputs = follow === "history" ? {} : yield* shown;
    const { declaration } = parts;
    const here = !terminal && over === undefined && !snapshot.settled && !snapshot.moved;
    return Option.some({
      events,
      outputs,
      turns: applied,
      inputs: result.value.inputs,
      ignored: result.value.ignored,
      busy: result.value.busy,
      handoff: result.value.handoff,
      exited: !!exit,
      waits:
        here && declaration && saysWaits(declaration)
          ? shown.pipe(
              Effect.map((outputs) => waitsFrom(declaration, outputs)),
              Effect.timeout("1 second"),
              // The error could hold the program's data, so it stays here.
              Effect.catchCause(() => Effect.succeed("broken" as const)),
            )
          : Effect.succeed([]),
    });
  });
}
