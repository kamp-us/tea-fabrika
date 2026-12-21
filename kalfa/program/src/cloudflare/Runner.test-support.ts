// What the runner's laws share (ticket 2146): the programs a runner hosts in the laws, a lab outside every journal that notes what each step body
// did, and a world of runner places over one memory Ledger with Program's live-name admission. Each place keeps its own KV storage and alarm, and
// a reset builds the runner anew over them, sharing no memory with the instance before. The Ledger's parked waits are rows of the world, swept
// after each append, and each wake they hand out waits in a queue until the law delivers it, so a law drops a wake by not delivering it. A place's
// Ledger can keep failing one start, fail one call, conflict, or hold its `started` append, and trouble one append to `outputs/` (ticket 3226): fail it, keep it and lose
// its answer, or hold it until the law cuts the wake. Everything runs in memory with Effect's TestClock: no workerd, no port.
import {
  type Entry,
  EntryId,
  type LedgerAdmission,
  RemoteLedger,
  Revision,
  RevisionConflict,
  Unreachable,
} from "@kalfa/ledger";
import { ParkedWaits, Reader } from "@kalfa/ledger/cloudflare";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Arbitrary,
  Cause,
  Clock,
  Context,
  DateTime,
  Deferred,
  Effect,
  Fiber,
  ErrorReporter,
  Layer,
  Option,
  Queue,
  Redacted,
  Result,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { failureOf } from "../InboxLedger.test-support.ts";
import { type Journal, Process, Program, State, Tool } from "../index.ts";
import { storeFor } from "../internal/journal.ts";
import { openLedgerJournal } from "../internal/ledger.ts";
import { type Parts, partsOf } from "../internal/parts.ts";
import { InboxLedger, JournalLedger, ProcessLedger } from "../ledger.ts";
import { Row } from "./internal/hosted.ts";
import { makeRunner, type Runner, type StartCall } from "./internal/runner.ts";
import { defaults, Settings } from "./internal/settings.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
const SEED = 214601;

/** A property's options: its runs at the shared seed. */
export const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** One of the choices. */
export const pick = <const A>(choices: ReadonlyArray<A>): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(
    Arbitrary.map((index) => {
      const found = choices[index];

      if (found === undefined) {
        throw new Error("pick drew an index outside its choices");
      }

      return found;
    }),
  );

export const nameOf = (text: string) => Process.Name.make(text);

const placeOf = (text: string) => Process.Place.make(text);

// ---- the lab

/** What the programs did, kept outside every journal: each body's runs by delivery id, in order, and what the bodies read and answered. */
class Lab extends Context.Service<
  Lab,
  {
    /** Each run of a body, by delivery id, in the order they ran. */
    readonly runs: Array<string>;
    /** Each timeout a body handled: its delivery id and the point it was set for. */
    readonly timeouts: Array<{ readonly id: string; readonly at: number }>;
    /** The args each body of the keeper read, by the body: `init` or the delivery id. */
    readonly args: Array<{ readonly body: string; readonly label: string; readonly since: number }>;
    /** What a `where` body answered, and what a `call` body's call ended with. */
    readonly answers: Array<{ readonly id: string; readonly answer: string }>;
    /** The delivery ids of the `hold` bodies that ran for the first time: each waits for ever after it, until cut. */
    readonly held: Array<string>;
    /**
     * Each first run of a `hold` body, its delivery id, as it happens: `cut` waits on it, not on a count of yields, since a wake can wait on
     * work off the main thread before it reaches the hold, such as the hash of a long delivery id.
     */
    readonly holding: Queue.Queue<string>;
    /** One mark for each run of the refuser's init. */
    readonly refused: Array<string>;
    /** The one error object every `fail` with `same` fails with in this world: Effect's reporter hears one object once (3226). */
    readonly same: unknown;
  }
>()("@kalfa/program/cloudflare/Runner.test-support/Lab") {}

const makeLab = Effect.map(Queue.unbounded<string>(), (holding) =>
  Lab.of({
    runs: [],
    timeouts: [],
    args: [],
    answers: [],
    held: [],
    holding,
    refused: [],
    same: new Refused(),
  }),
);

/** How often the body of delivery `id` ran. */
export const runsOf = (lab: Lab["Service"], id: string): number =>
  lab.runs.filter((one) => one === id).length;

// ---- the programs

export const Add = Schema.TaggedStruct("add", { n: Schema.Int });

/** Sets a timer `after` millis from the step's clock. */
export const Arm = Schema.TaggedStruct("arm", {
  after: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

/** A typed error: the step folds nothing and the process goes on. `same` fails with one error object kept for every such step. */
export const Fail = Schema.TaggedStruct("fail", { same: Schema.optionalKey(Schema.Boolean) });

/** A defect: the process ends. */
export const Boom = Schema.TaggedStruct("boom", {});

/** Waits for ever on its first run, after telling the lab; any later run of it ends well, or fails typed when `fails` (3226). */
const Hold = Schema.TaggedStruct("hold", { fails: Schema.optionalKey(Schema.Boolean) });

/** Sends `{ _tag: "add", n }` to the process `to`. */
export const SendTo = Schema.TaggedStruct("sendTo", { to: Schema.String, n: Schema.Int });

/** Asks where the process `name` lives. */
export const Where = Schema.TaggedStruct("where", { name: Schema.String });

/** Makes one of the `Process` calls the runner does not run. */
export const CALLS = [
  "startChild",
  "terminateChild",
  "link",
  "unlink",
  "exit",
  "monitor",
  "demonitor",
] as const;

export const Call = Schema.TaggedStruct("call", { which: Schema.Literals(CALLS) });

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()(
  "Refused",
  {},
) {}

const Total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 });

const FiredCount = State.make("fired", { schema: Schema.Int, defaultValue: () => 0 });

const CounterInput = Schema.Union([
  Add,
  Arm,
  Fail,
  Boom,
  Hold,
  SendTo,
  Where,
  Call,
  Process.Timeout,
]);

type CounterInput = typeof CounterInput.Type;

/** One of the calls the runner does not run, made inside a step. */
const callOf = (
  which: (typeof CALLS)[number],
): Effect.Effect<unknown, unknown, Process | Journal> => {
  const name = nameOf("someone");
  const pid = Process.Pid.make("someone-pid");

  switch (which) {
    case "startChild":
      return Process.startChild({ name, program: Program.make("nobody") });
    case "terminateChild":
      return Process.terminateChild(name);
    case "link":
      return Process.link(name);
    case "unlink":
      return Process.unlink(pid);
    case "exit":
      return Process.exit(pid, "kill");
    case "monitor":
      return Process.monitor(name);
    case "demonitor":
      return Process.demonitor(Process.Ref.make("someone-ref"));
  }
};

/** The body every test program shares, by message. */
const counterStep = (message: CounterInput) =>
  Effect.gen(function* () {
    const lab = yield* Lab;
    const step = yield* Program.Step;

    lab.runs.push(step.id);

    switch (message._tag) {
      case "add":
        yield* Total.update((total) => total + message.n);

        return;
      case "arm":
        yield* Process.startTimer(`${message.after} millis`);

        return;
      case "timeout":
        lab.timeouts.push({ id: step.id, at: message.at.epochMilliseconds });
        yield* FiredCount.update((fired) => fired + 1);

        return;
      case "fail":
        return yield* Effect.fail(message.same === true ? lab.same : new Refused());
      case "boom":
        return yield* Effect.die(new RangeError("the step blew up"));
      case "hold":
        if (runsOf(lab, step.id) === 1) {
          lab.held.push(step.id);
          yield* Queue.offer(lab.holding, step.id);

          return yield* Effect.never;
        }

        if (message.fails === true) {
          return yield* new Refused();
        }

        return;
      case "sendTo":
        yield* Process.send(nameOf(message.to), Add.make({ n: message.n }));

        return;
      case "where": {
        const where = yield* Process.whereis(nameOf(message.name));

        lab.answers.push({
          id: step.id,
          answer: Option.match(where, {
            onNone: () => "none",
            onSome: (found) => `${found.pid}@${found.place}`,
          }),
        });

        return;
      }
      case "call": {
        const exit = yield* Effect.exit(callOf(message.which));

        lab.answers.push({
          id: step.id,
          answer: exit._tag === "Success" ? "answered" : String(Cause.squash(exit.cause)),
        });

        return;
      }
    }
  });

/** The counter: no args. It adds, sets timers, counts its timeouts, fails, dies, holds, sends, and asks where. */
const counter = Program.make("counter").pipe(Program.inputs(CounterInput, counterStep));

/** The keeper's args: a label and a time, whose JSON form is text, so the encoded and decoded forms differ (e). */
const KeeperArgs = Schema.Struct({ label: Schema.String, since: Schema.DateTimeUtcFromString });

type KeeperArgs = typeof KeeperArgs.Type;

/** The keeper: args, an init that sets a timer at `since`, and the counter's body; each body notes the args it read. */
const keeper = Program.make("keeper", { args: KeeperArgs }).pipe(
  Program.inputs(CounterInput, (message, { args }) =>
    Effect.gen(function* () {
      const lab = yield* Lab;
      const step = yield* Program.Step;

      lab.args.push({ body: step.id, label: args.label, since: args.since.epochMilliseconds });
      yield* counterStep(message);
    }),
  ),
  Program.init(({ args }) =>
    Effect.gen(function* () {
      const lab = yield* Lab;

      lab.args.push({ body: "init", label: args.label, since: args.since.epochMilliseconds });
      yield* Process.startTimer(args.since);
    }),
  ),
);

/** A program whose init fails typed: its start answers `not_started`. */
export const refuser = Program.make("refuser").pipe(
  Program.inputs(Add, () => Effect.void),
  Program.init(() =>
    Effect.gen(function* () {
      const lab = yield* Lab;

      lab.refused.push("init");

      return yield* Effect.fail(new Refused());
    }),
  ),
);

/** Makes the shower's output `n` characters longer, its state one number: an output past the Ledger's limit from a small message (3226). */
export const Pad = Schema.TaggedStruct("pad", {
  n: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});

const Padding = State.make("padding", { schema: Schema.Int, defaultValue: () => 0 });

/** What the shower shows: its total, its timeouts, a time set from the total, whose JSON form is text, and its padding. */
const Showing = Schema.Struct({
  total: Schema.Int,
  fired: Schema.Int,
  at: Schema.DateTimeUtc,
  pad: Schema.String,
});

/** The shower (3226): the counter's body, a pad, and an output, so the runner writes its steps' ends to its output stream. */
export const shower = Program.make("shower").pipe(
  Program.inputs(Schema.Union([...CounterInput.members, Pad]), function* (message) {
    if (message._tag === "pad") {
      return yield* Padding.set(message.n);
    }

    return yield* counterStep(message);
  }),
  Program.outputs(Showing, function* () {
    const total = yield* Total;

    return {
      total,
      fired: yield* FiredCount,
      at: DateTime.makeUnsafe(total),
      pad: "x".repeat(yield* Padding),
    };
  }),
);

const Later = Tool.deferred("later", {
  parameters: Schema.Int,
  error: Schema.Int,
  execute: (n) => Effect.fail(n),
});
const delayed = Program.make("delayed").pipe(
  Program.inputs(Schema.Union([Add, Later.answer]), function* (message) {
    if (message._tag === "tool_answer") return yield* Effect.die("answer cut");
    yield* Later(message.n);
    yield* Total.set(message.n);
  }),
  Program.outputs(Schema.Int, function* () {
    return yield* Total;
  }),
);
/** A final delivery can be a press, a timer it arms, or the failure of a deferred call. */
export const finishing = (source: "press" | "timer" | "local", outputs: boolean) => {
  const base = Program.make("finishing").pipe(
    Program.inputs(Schema.Union([Add, Later.answer, Process.Timeout]), function* (message) {
      const lab = yield* Lab;
      lab.runs.push((yield* Program.Step).id);
      if (message._tag === "add") {
        yield* Total.update((total) => total + message.n);
        if (message.n === 0) return;
        if (source === "timer") {
          yield* Process.startTimer(100);
          return;
        }
        if (source === "local") {
          yield* Later(message.n);
          return;
        }
      }
      yield* Process.finish;
      yield* Total.update((total) => total + 1);
    }),
  );
  return outputs
    ? base.pipe(
        Program.outputs(Schema.Int, function* () {
          return yield* Total;
        }),
      )
    : base;
};
const PROGRAMS: ReadonlyArray<object> = [counter, keeper, refuser, shower, delayed];

// ---- the world

/** One call of a place's Ledger, as its fault counts it. */
type Kind = "read" | "append" | "wait";

/** A Ledger failure a place's Ledger answers with, by its tag. */
export type FailureTag = "Unreachable" | "StorageFailed" | "BadRow";

type StartPoint = "claim" | "check" | "floor" | "started" | "exited";

/** A persistent failure on one name, even across resets. A lost reply follows a real append. */
export const startTrouble = (
  process: string,
  faults: Partial<Record<StartPoint, "cut" | FailureTag | { readonly lost: FailureTag | "cut" }>>,
) => {
  const calls: Array<StartPoint> = [];
  const failures: Array<ReturnType<typeof failureOf>> = [];
  const visit = (point: StartPoint) => {
    calls.push(point);
    const fault = faults[point];
    if (fault === undefined) return undefined;
    if (fault === "cut") return { lost: false, error: fault } as const;
    const lost = typeof fault !== "string";
    const tag = lost ? fault.lost : fault;
    if (tag === "cut") return { lost, error: tag } as const;
    const error = failureOf(tag);
    failures.push(error);
    return { lost, error };
  };
  return {
    _tag: "Start" as const,
    process,
    calls,
    failures,
    waits: new Array<string>(),
    restoreCleanup: () => {
      delete faults.check;
      delete faults.exited;
    },
    read: (stream: string, types: readonly string[] | undefined) => {
      if (stream === `inbox/${process}`) return visit("floor")?.error;
      if (stream === `processes/${process}`) {
        return visit(types?.length === 1 && types[0] === "started" ? "check" : "claim")?.error;
      }
      return undefined;
    },
    append: (stream: string, type: string) =>
      stream === `processes/${process}` && (type === "started" || type === "exited")
        ? visit(type)
        : undefined,
  };
};

/**
 * What one append to `outputs/` meets (3226): a failure, none of it kept; kept, and its answer lost as `Unreachable`; or held until the law
 * cuts the wake, as a reset between the journal's save and the append does.
 */
export type OutputTrouble = "Unreachable" | "StorageFailed" | "lose" | "hold";

/**
 * The one trouble a place's Ledger makes, counting the calls of its runner from when it was armed: the call at `at` fails with `failure`, or
 * the journal appends from `at` on are answered `RevisionConflict`, `times` of them, none kept, or the append to `outputs/` at `at` meets `how`.
 */
export type Trouble =
  | ReturnType<typeof startTrouble>
  | { readonly _tag: "LoseConfirmation" }
  | { readonly _tag: "Fails"; readonly at: number; readonly failure: FailureTag }
  | { readonly _tag: "Conflicts"; readonly at: number; readonly times: number }
  | { readonly _tag: "Outputs"; readonly at: number; readonly how: OutputTrouble };

/** One append to `outputs/` a runner made, and what it was answered: `Placed`, or the error's tag. */
interface OutputAppend {
  readonly stream: string;
  readonly id: string;
  readonly answer: string;
}

/** A wake the Ledger handed out: the reader and its call. */
interface Wake {
  readonly reader: string;
  readonly call: { readonly stream: string; readonly revision: number };
}

/** What a place keeps across resets: its KV storage, its alarm, and the runner built over them now. */
interface PlaceState {
  readonly kv: Map<string, unknown>;
  alarm: number | undefined;
  /** Every point the alarm was set to, in order, and `clear` as `null`. */
  readonly alarms: Array<number | null>;
  runner: Runner;
  trouble: Trouble | undefined;
  calls: number;
  appends: number;
  /** The appends to `outputs/` since the trouble was armed. */
  outputs: number;
  /** Done once an append to `outputs/` is held: the law cuts the wake then. */
  held: Deferred.Deferred<void>;
  /** Holds this place's next `started` append until it is let go. */
  hold:
    | { readonly held: Deferred.Deferred<void>; readonly release: Deferred.Deferred<void> }
    | undefined;
}

/**
 * What one world is made with: the settings every runner reads, the Ledger's byte limit, and whether the app's admission refuses every append
 * to `outputs/` (3226).
 */
interface WorldOptions {
  readonly settings?: Partial<typeof Settings.Encoded>;
  readonly bytes?: number;
  readonly refuseOutputs?: boolean;
  readonly programs?: ReadonlyArray<Program.Plain>;
}

/** An app's admission that refuses every append to `outputs/`, as an app whose policy forgot the stream would. */
class RefuseOutputs extends Context.Service<RefuseOutputs, LedgerAdmission.LedgerAdmission>()(
  "@kalfa/program/cloudflare/Runner.test-support/RefuseOutputs",
) {}

const refuseOutputs = Layer.succeed(
  RefuseOutputs,
  RefuseOutputs.of({
    admit: (entry) =>
      entry.stream.startsWith("outputs/")
        ? Result.fail("this app lets no one write outputs/")
        : Result.void,
  }),
);

/** The world's memory Ledger: Program's live-name admission, and the outputs refusal when asked, at the byte limit asked. */
const ledgerOf = (options: WorldOptions) =>
  Effect.map(
    Layer.build(
      MemoryLedger.layer(
        { limits: { bytes: options.bytes ?? 2_000_000 } },
        options.refuseOutputs === true
          ? [InboxLedger.LiveNameAdmission, RefuseOutputs]
          : [InboxLedger.LiveNameAdmission],
      ).pipe(Layer.provide(Layer.merge(InboxLedger.admission, refuseOutputs))),
    ),
    (built) => Context.get(built, RemoteLedger),
  );

const decodeSettings = Schema.decodeUnknownSync(Settings);

const programsOf = (entries: ReadonlyArray<object>): ReadonlyMap<string, Parts> =>
  new Map(entries.map((program) => [partsOf(program).name, partsOf(program)]));

const usualPrograms = programsOf(PROGRAMS);

const entriesOf = (ledger: RemoteLedger["Service"], stream: string) =>
  Effect.map(
    Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.orDie),
    (all): ReadonlyArray<Entry> => Array.from(all),
  );

const headOf = (ledger: RemoteLedger["Service"], stream: string) =>
  Effect.map(entriesOf(ledger, stream), (all) => all.at(-1)?.revision ?? 0);

/** A world of runner places over one memory Ledger, in the law's scope. */
export const world = (options: WorldOptions = {}) =>
  Effect.gen(function* () {
    const programs = options.programs === undefined ? usualPrograms : programsOf(options.programs);
    const raw = yield* ledgerOf(options);
    const lab = yield* makeLab;
    const heard: Array<Cause.Cause<unknown>> = [];
    const settings = decodeSettings({ ...defaults, ...options.settings });
    const reporting = yield* Layer.build(
      ErrorReporter.layer([
        ErrorReporter.make(({ cause }) => {
          heard.push(cause);
        }),
      ]),
    );
    const services = Context.merge(reporting, Context.make(Lab, lab));
    const parked = new Map<
      string,
      { readonly reader: string; readonly stream: string; readonly after: number }
    >();
    const pending: Array<Wake> = [];
    const places = new Map<string, PlaceState>();
    // The order of what the runners did that a law reads: each alarm set and each append, by stream.
    const events: Array<string> = [];
    // Each append to `outputs/` a runner made, in order, with its answer.
    const outputs: Array<OutputAppend> = [];

    /** After an append to `stream`, every parked wait it passed is taken out and its wake is queued. */
    const sweep = (stream: string) =>
      Effect.gen(function* () {
        const head = yield* headOf(raw, stream);

        for (const [key, row] of parked) {
          if (row.stream === stream && head > row.after) {
            parked.delete(key);
            pending.push({ reader: row.reader, call: { stream, revision: head } });
          }
        }
      });

    /** The Ledger every runner and the law share: the memory Ledger, its parked waits swept after each append. */
    const shared = RemoteLedger.of({
      ...raw,
      append: (stream, id, entry, appendOptions) =>
        Effect.tap(raw.append(stream, id, entry, appendOptions), () => sweep(stream)),
    });

    /** A place's own Ledger: the shared one, with the place's trouble, its hold and its counts. */
    const placeLedger = (state: PlaceState, reader: Reader.Reader["Service"]) => {
      /** The failure for the place's next call, if its trouble names it. */
      const failing = (_kind: Kind) =>
        Effect.sync(() => {
          const index = state.calls;

          state.calls += 1;

          const trouble = state.trouble;

          if (trouble?._tag === "Fails" && trouble.at === index) {
            state.trouble = undefined;

            return failureOf(trouble.failure);
          }

          return undefined;
        });

      const ledger = RemoteLedger.of({
        ...shared,
        read: (stream, after, readOptions) =>
          Stream.unwrap(
            Effect.map(failing("read"), (failure) => {
              const trouble = state.trouble;
              // The preflight read before the runner puts a row still works.
              const error =
                trouble?._tag === "Start" && state.kv.has(`hosted/${trouble.process}`)
                  ? trouble.read(stream, readOptions?.types)
                  : failure;
              if (error === "cut") return Stream.fromEffect(Effect.interrupt);
              return error === undefined
                ? shared.read(stream, after, readOptions)
                : Stream.fail(error);
            }),
          ),
        append: (stream, id, entry, appendOptions) =>
          Effect.gen(function* () {
            const failure = yield* failing("append");

            if (failure !== undefined) {
              return yield* Effect.fail(failure);
            }

            const trouble = state.trouble;
            if (trouble?._tag === "Start") {
              const fault = trouble.append(stream, entry.type);
              if (fault !== undefined) {
                if (fault.lost) yield* shared.append(stream, id, entry, appendOptions);
                if (fault.error === "cut") return yield* Effect.interrupt;
                return yield* Effect.fail(fault.error);
              }
            }
            const index = state.appends;

            if (stream.startsWith("journal/")) {
              state.appends += 1;
              if (trouble?._tag === "LoseConfirmation" && entry.type === "confirmed") {
                state.trouble = undefined;
                return yield* Effect.fail(failureOf("StorageFailed"));
              }

              if (
                trouble?._tag === "Conflicts" &&
                index >= trouble.at &&
                index < trouble.at + trouble.times
              ) {
                const head = yield* headOf(raw, stream);

                return yield* Effect.fail(
                  new RevisionConflict({
                    expected: appendOptions?.expectedRevision ?? Revision.make(0),
                    actual: Revision.make(head),
                  }),
                );
              }
            }

            if (stream.startsWith("outputs/")) {
              const at = state.outputs;

              state.outputs += 1;

              if (trouble?._tag === "Outputs" && trouble.at === at) {
                state.trouble = undefined;

                if (trouble.how === "hold") {
                  yield* Deferred.succeed(state.held, undefined);

                  return yield* Effect.never;
                }

                if (trouble.how === "lose") {
                  yield* Effect.exit(shared.append(stream, id, entry, appendOptions));
                  outputs.push({ stream, id, answer: "lost" });

                  return yield* Effect.fail(
                    new Unreachable({ cause: Redacted.make("the answer was lost") }),
                  );
                }

                outputs.push({ stream, id, answer: trouble.how });

                return yield* Effect.fail(failureOf(trouble.how));
              }

              events.push(`append ${stream}`);

              return yield* shared.append(stream, id, entry, appendOptions).pipe(
                Effect.tapError((error) =>
                  Effect.sync(() => outputs.push({ stream, id, answer: error._tag })),
                ),
                Effect.tap(() => Effect.sync(() => outputs.push({ stream, id, answer: "Placed" }))),
              );
            }

            const hold = state.hold;

            if (hold !== undefined && stream.startsWith("processes/") && entry.type === "started") {
              state.hold = undefined;
              yield* Deferred.succeed(hold.held, undefined);
              yield* Deferred.await(hold.release);
            }

            events.push(`append ${stream}`);

            return yield* shared.append(stream, id, entry, appendOptions);
          }),
        // The stub's wait: it listens to this place's reader first, asks, and parks until a wake of its stream.
        wait: (stream, after) =>
          Effect.gen(function* () {
            for (;;) {
              const ready = yield* Effect.scoped(
                Effect.gen(function* () {
                  const woken = yield* reader.next(stream);
                  const failure = yield* failing("wait");

                  if (failure !== undefined) {
                    return yield* Effect.fail(failure);
                  }

                  const head = yield* headOf(raw, stream);

                  if (head > after) {
                    return Option.some(Revision.make(head));
                  }

                  parked.set(`${reader.name}|${stream}`, { reader: reader.name, stream, after });
                  yield* woken;

                  return Option.none();
                }),
              );

              if (Option.isSome(ready)) {
                return ready.value;
              }
            }
          }),
      });

      const waits = ParkedWaits.of({
        wait: (asker, stream, after) =>
          Effect.gen(function* () {
            if (state.trouble?._tag === "Start") state.trouble.waits.push(stream);
            const failure = yield* failing("wait");

            if (failure !== undefined) {
              return yield* Effect.fail(failure);
            }

            const head = yield* headOf(raw, stream);

            if (head > after) {
              return { _tag: "Ready", revision: Revision.make(head) } as const;
            }

            parked.set(`${asker}|${stream}`, { reader: asker, stream, after });

            return { _tag: "Parked" } as const;
          }),
      });

      return { ledger, waits };
    };

    /** A new runner instance at `place`, over its KV storage and alarm, sharing no memory with any instance before. */
    const build = (place: string, state: PlaceState) =>
      Effect.gen(function* () {
        const reader = Context.get(yield* Layer.build(Reader.layer(place)), Reader.Reader);
        const { ledger, waits } = placeLedger(state, reader);

        return makeRunner(programs, settings, {
          place: placeOf(place),
          kv: {
            get: (key) => state.kv.get(key),
            put: (key, value) => {
              state.kv.set(key, structuredClone(value));
            },
            delete: (key) => state.kv.delete(key),
            list: ({ prefix }) =>
              [...state.kv.entries()]
                .filter(([key]) => key.startsWith(prefix))
                .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
          },
          alarm: {
            set: (at) =>
              Effect.sync(() => {
                state.alarm = at;
                state.alarms.push(at);
                events.push(`alarm ${at}`);
              }),
            get: Effect.sync(() => Option.fromNullishOr(state.alarm)),
            clear: Effect.sync(() => {
              state.alarm = undefined;
              state.alarms.push(null);
            }),
          },
          ledger,
          parked: waits,
          reader,
          services,
        });
      });

    /** The place named `place`, made on first use. */
    const at = (place: string) =>
      Effect.gen(function* () {
        const found = places.get(place);

        if (found !== undefined) {
          return found;
        }

        const state: PlaceState = {
          kv: new Map(),
          alarm: undefined,
          alarms: [],
          runner: undefined as unknown as Runner,
          trouble: undefined,
          calls: 0,
          appends: 0,
          outputs: 0,
          held: yield* Deferred.make<void>(),
          hold: undefined,
        };

        state.runner = yield* build(place, state);
        places.set(place, state);

        return state;
      });

    // How many times a door of a runner was called: each call is one wake.
    const doors = { count: 0 };
    const door = <A, E>(effect: Effect.Effect<A, E>) =>
      Effect.suspend(() => {
        doors.count += 1;

        return effect;
      });

    const w = {
      doors,
      raw: shared,
      lab,
      heard,
      settings,
      events,
      outputs,
      pending,
      at,
      /** Drops the instance at `place` and builds a new one over the same storage, alarm and Ledger. */
      reset: (place: string) =>
        Effect.gen(function* () {
          const state = yield* at(place);

          state.runner = yield* build(place, state);
        }),
      /** A start at `place`. */
      start: (place: string, call: StartCall) =>
        Effect.flatMap(at(place), (state) => door(state.runner.start(call))),
      /** A Ledger wake at `place` for `stream`, as its Waker hands it on. */
      woken: (place: string, stream: string) =>
        Effect.flatMap(at(place), (state) =>
          Effect.flatMap(headOf(raw, stream), (revision) =>
            door(state.runner.woken({ stream, revision })),
          ),
        ),
      /** The platform's alarm at `place`, when the clock has reached it; else nothing. */
      alarm: (place: string) =>
        Effect.gen(function* () {
          const state = yield* at(place);
          const now = yield* Clock.currentTimeMillis;

          if (state.alarm !== undefined && state.alarm <= now) {
            yield* door(state.runner.alarm);
          }
        }),
      /**
       * A `hold` appended to `name` as `id`, and a wake of `place` cut inside its step, as a platform reset cuts a running wake: whatever the
       * wake recorded before the step stays, and nothing after it is written. With `fails`, the step fails typed when it runs again.
       */
      cut: (place: string, name: string, id: string, fails = false) =>
        Effect.gen(function* () {
          yield* Effect.orDie(
            w.append(name, fails ? { _tag: "hold", fails } : { _tag: "hold" }, id),
          );
          // Its wake, if the Ledger queued one, is taken off: the law wakes the place itself, as the platform would at the guard alarm.
          pending.length = 0;

          const running = yield* Effect.forkChild(w.woken(place, `inbox/${name}`));
          // The first hold the wake reaches, or nothing when the wake ends first. A wake stops for good at the first hold it reaches, so that
          // hold must be this cut's. No count of yields: the wake may wait on real time first, and a wake stuck elsewhere meets Vitest's timeout.
          const reached = yield* Effect.raceFirst(
            Queue.take(lab.holding),
            Effect.as(Fiber.await(running), undefined),
          );

          if (reached !== id) {
            const why =
              reached === undefined ? "its wake ended first" : `its wake held at ${reached} first`;

            return yield* Effect.die(new Error(`the hold ${id} never ran: ${why}`));
          }

          yield* Fiber.interrupt(running);
        }),
      /** `times` rounds of: the clock moved on to the alarm of `place` when it is ahead, the alarm rung, and the wakes handed on. */
      ring: (place: string, times = 4) =>
        Effect.gen(function* () {
          for (let round = 0; round < times; round += 1) {
            const state = yield* at(place);
            const now = yield* Clock.currentTimeMillis;

            if (state.alarm !== undefined && state.alarm > now) {
              yield* TestClock.setTime(state.alarm);
            }

            yield* w.alarm(place);
            yield* w.deliver();
          }
        }),
      /** An entry on `inbox/<name>`, as a page's press: refused when the name is not live. */
      append: (name: string, message: Schema.Json, id: string) =>
        shared.append(InboxLedger.streamOf(nameOf(name)), EntryId.make(id), {
          type: "message",
          body: message,
        }),
      /** Hands each queued wake to the place it names, in order, but those `drop` says to lose. */
      deliver: (drop: (index: number) => boolean = () => false) =>
        Effect.gen(function* () {
          let index = 0;

          while (pending.length > 0) {
            const wake = pending.shift();

            if (wake !== undefined && !drop(index)) {
              const state = places.get(wake.reader);

              if (state !== undefined) {
                yield* door(state.runner.woken(wake.call));
              }
            }

            index += 1;
          }
        }),
      /** Arms the one trouble of `place`'s Ledger, counting its calls from now. */
      arm: (place: string, trouble: Trouble) =>
        Effect.map(at(place), (state) => {
          state.trouble = trouble;
          state.calls = 0;
          state.appends = 0;
          state.outputs = 0;
        }),
      /** Takes the trouble of `place`'s Ledger off, fired or not. */
      disarm: (place: string) =>
        Effect.map(at(place), (state) => {
          state.trouble = undefined;
        }),
      /**
       * Runs `effect`, a door of `place` or the wakes it hands on; when an append to `outputs/` is held inside it, the wake is cut there, as a
       * platform reset cuts it, and the place is reset.
       */
      guarded: <A, E, R>(place: string, effect: Effect.Effect<A, E, R>) =>
        Effect.gen(function* () {
          const state = yield* at(place);
          const running = yield* Effect.forkChild(effect);
          const won = yield* Effect.raceFirst(
            Effect.as(Fiber.await(running), "done" as const),
            Effect.as(Deferred.await(state.held), "held" as const),
          );

          if (won === "done") {
            return Option.some(yield* Fiber.join(running));
          }

          yield* Fiber.interrupt(running);
          state.held = yield* Deferred.make<void>();
          yield* w.reset(place);

          return Option.none<A>();
        }),
      /** Holds `place`'s next `started` append until `release` is done. */
      holdStart: (place: string) =>
        Effect.gen(function* () {
          const state = yield* at(place);
          const hold = {
            held: yield* Deferred.make<void>(),
            release: yield* Deferred.make<void>(),
          };

          state.hold = hold;

          return hold;
        }),
      /** Whether a wait is parked on `stream`. */
      parkedOn: (stream: string) => [...parked.values()].some((row) => row.stream === stream),
      /** The hosted rows of `place`, by name. */
      rows: (place: string) =>
        Effect.map(at(place), (state) =>
          [...state.kv.entries()]
            .filter(([key]) => key.startsWith("hosted/"))
            .map(([, value]) => Schema.decodeUnknownSync(Schema.toCodecJson(Row))(value)),
        ),
      /** Every entry of a stream. */
      entries: (stream: string) => entriesOf(raw, stream),
      /** The facts of a name. */
      facts: (name: string) =>
        Effect.map(entriesOf(raw, ProcessLedger.streamOf(nameOf(name))), (all) =>
          all.map((entry) =>
            Schema.decodeUnknownSync(Schema.toCodecJson(ProcessLedger.Fact))(entry.body),
          ),
        ),
      /**
       * The Model of a hosted process, read through the row's own open, which appends nothing: its states, its timers and its inbox cursor.
       */
      model: (place: string, name: string) =>
        Effect.gen(function* () {
          const state = yield* at(place);
          const value = state.kv.get(`hosted/${name}`);
          const row = Schema.decodeUnknownSync(Schema.toCodecJson(Row))(value);
          const opened = yield* openLedgerJournal(
            raw,
            row.journal,
            row.open,
            5,
            (reason) => new JournalLedger.ProgramUnavailable({ reason }),
          );

          const store = storeFor(opened);
          const model = store.migrate(yield* Effect.promise(() => store.load()));

          if (model === null || !("states" in model)) {
            return yield* Effect.die(new Error(`the journal of ${name} holds no Model`));
          }

          return model;
        }),
    };

    return w;
  });

export type World = Effect.Success<ReturnType<typeof world>>;

/** A start call of the counter. */
export const counterCall = (name: string): StartCall => ({
  process: nameOf(name),
  program: "counter",
});

/** A start call of the keeper with its args in their JSON form. */
export const keeperCall = (name: string, args: KeeperArgs): StartCall => ({
  process: nameOf(name),
  program: "keeper",
  args: Schema.encodeSync(Schema.toCodecJson(KeeperArgs))(args),
});

/** A start call of the shower. */
export const showerCall = (name: string): StartCall => ({
  process: nameOf(name),
  program: "shower",
});
