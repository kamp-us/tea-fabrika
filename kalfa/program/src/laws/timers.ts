// The timer laws' program and the way a law runs it, and T3, the law every journal passes for timers: a program that starts and cancels timers
// as its messages say and notes every body run, and one life of a process on a place it opened, with an input the law feeds one message at a
// time while it moves the TestClock. A probe is a message that only sets a mark: once its output shows, every step before it, and every timer
// due by then, has run. `Timer.test.ts` and the ledger's timer laws use the same program.
import { expect, it } from "@effect/vitest";
import {
  Cause,
  Clock,
  DateTime,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Schedule,
  Schema,
  type Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";
import { storeFor } from "../internal/journal.ts";
import { Journal, type Opened } from "../Journal.ts";
import { Process } from "../Process.ts";
import * as Program from "../Program.ts";
import * as State from "../State.ts";
import type { Supervisor } from "../Supervisor.ts";
import { SupervisorMemory } from "../SupervisorMemory.ts";
import { between, pick, type Tracing } from "./support.ts";

export type TimerRef = typeof Process.TimerRef.Type;

/** A day, in millis. */
export const DAY = 86_400_000;

// ---- the messages

/**
 * A when as a message carries it: a length in one of the forms a caller hands in, or a point, by its epoch millis, as a UTC `DateTime` or a
 * zoned one. A bad length (b) names its kind, since JSON holds no `NaN` and no infinity.
 */
export const When = Schema.Union([
  Schema.TaggedStruct("millis", { n: Schema.Int }),
  Schema.TaggedStruct("text", { n: Schema.Int }),
  Schema.TaggedStruct("object", { n: Schema.Int }),
  Schema.TaggedStruct("duration", { n: Schema.Int }),
  Schema.TaggedStruct("utc", { at: Schema.Int }),
  Schema.TaggedStruct("zoned", { at: Schema.Int }),
  Schema.TaggedStruct("bad", {
    kind: Schema.Literals(["negative", "negativeText", "infinityText", "infinity", "nan"]),
  }),
]);

export type When = typeof When.Type;

/** One call of a body: a start under a label, a cancel of a label's ref, or a pause on the body's first run, while the law moves the clock. */
const Call = Schema.Union([
  Schema.TaggedStruct("start", { label: Schema.Int, when: When }),
  Schema.TaggedStruct("cancel", { label: Schema.Int }),
  Schema.TaggedStruct("pause", {}),
]);

export type Call = typeof Call.Type;

/**
 * How a body ends: well; with a typed error; with a defect on its first run only; or, on its first run, by telling the law it waits and waiting
 * for a stop from outside, and on any later run well.
 */
const End = Schema.Literals(["ok", "fail", "dieOnce", "waitOnce"]);

export type End = typeof End.Type;

/** A step that makes its calls, in order, then ends as it says. One that ends well notes its id in `Acted`. */
export const Act = Schema.TaggedStruct("act", { id: Schema.Int, calls: Schema.Array(Call), end: End });

export type Act = typeof Act.Type;

/** A step that only sets the mark the outputs show. */
export const Probe = Schema.TaggedStruct("probe", { n: Schema.Int });

/** Everything the timer program takes: its own messages and the timeout. */
const Inputs = Schema.Union([Act, Probe, Process.Timeout]);

/** What a law hands a process: a plain message, or one delivered with its id. */
export type Sent = typeof Inputs.Type | Program.Delivery<typeof Inputs.Type>;

// ---- the states and the outputs

const Mark = State.make("mark", { schema: Schema.Int, defaultValue: () => 0 });

const Acted = State.make("acted", { schema: Schema.Array(Schema.Int), defaultValue: (): ReadonlyArray<number> => [] });

const Shown = Schema.Struct({ mark: Schema.Int, acted: Schema.Array(Schema.Int) });

export type Shown = typeof Shown.Type;

// ---- the lab: what every body run noted

/** One timeout step's body run: the ref and point it carried, and the delivery id it ran under. */
export interface Fired {
  readonly ref: TimerRef;
  readonly at: number;
  readonly delivery: string;
}

/** What the program's bodies noted, in the law's own memory, across every life. */
export interface Lab {
  /** Each label's ref, as its start's first run got it. */
  readonly refs: Map<number, TimerRef>;
  /** Every ref each label's start got, one per run of its body. */
  readonly answers: Map<number, Array<TimerRef>>;
  /** Body runs, by key: `act-<id>`, `probe-<n>`, `init`, `timeout-<ref>`. */
  readonly runs: Map<string, number>;
  /** Every body run, in order, by its key. */
  readonly log: Array<string>;
  /** Every timeout step's body run. */
  readonly fired: Array<Fired>;
  /** How a timeout step's body ends: as an act's end says. */
  timeout: End;
  /** Opened when a body waits for a stop from outside. */
  readonly entered: Deferred.Deferred<void>;
  /** Opened when a body pauses; the law opens `gate` to let it go on. */
  readonly paused: Deferred.Deferred<void>;
  readonly gate: Deferred.Deferred<void>;
}

export const makeLab: Effect.Effect<Lab> = Effect.gen(function* () {
  return {
    refs: new Map(),
    answers: new Map(),
    runs: new Map(),
    log: [],
    fired: [],
    timeout: "ok",
    entered: yield* Deferred.make<void>(),
    paused: yield* Deferred.make<void>(),
    gate: yield* Deferred.make<void>(),
  };
});

/** Counts one body run under `key` and answers its number, from 1. */
const ran = (lab: Lab, key: string): number => {
  const run = (lab.runs.get(key) ?? 0) + 1;

  lab.runs.set(key, run);
  lab.log.push(key);

  return run;
};

export const runsOf = (lab: Lab, key: string): number => lab.runs.get(key) ?? 0;

/** A ref no start ever answers: what a cancel of a label never started names. */
const nothingFor = (label: number): TimerRef => Process.TimerRef.make(`nothing-${label}`);

/** What a when hands to `startTimer`. */
export const whenOf = (when: When): DateTime.DateTime | Duration.Input => {
  switch (when._tag) {
    case "millis":
      return when.n;
    case "text":
      return `${when.n} millis`;
    case "object":
      return { milliseconds: when.n };
    case "duration":
      return Duration.millis(when.n);
    case "utc":
      return DateTime.makeUnsafe(when.at);
    case "zoned":
      return DateTime.makeZonedUnsafe(when.at, { timeZone: 3 * 3_600_000 });
    case "bad":
      return badOf(when.kind);
  }
};

const badOf = (kind: Extract<When, { _tag: "bad" }>["kind"]): Duration.Input => {
  switch (kind) {
    case "negative":
      return -1;
    case "negativeText":
      return "-5 millis";
    case "infinityText":
      return "Infinity";
    case "infinity":
      return Duration.infinity;
    case "nan":
      return Number.NaN;
  }
};

/** The point a when names, made at `now`: a length from `now`, or the point itself. */
export const pointOf = (when: When, now: number): number => {
  switch (when._tag) {
    case "utc":
    case "zoned":
      return when.at;
    case "bad":
      return Number.NaN;
    default:
      return now + when.n;
  }
};

/** One body's calls, in order: each start noted under its label, each cancel of a label's ref, each pause on the first run. */
const callAll = (lab: Lab, calls: ReadonlyArray<Call>, first: boolean) =>
  Effect.forEach(
    calls,
    (call) =>
      Effect.gen(function* () {
        switch (call._tag) {
          case "start": {
            const ref = yield* Process.startTimer(whenOf(call.when));

            if (!lab.refs.has(call.label)) {
              lab.refs.set(call.label, ref);
            }

            lab.answers.set(call.label, [...(lab.answers.get(call.label) ?? []), ref]);

            return;
          }
          case "cancel":
            return yield* Process.cancelTimer(lab.refs.get(call.label) ?? nothingFor(call.label));
          case "pause":
            if (first) {
              yield* Deferred.succeed(lab.paused, undefined);
              yield* Deferred.await(lab.gate);
            }
        }
      }),
    { discard: true },
  );

class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {}) {}

/** How a body ends, on run `run`. */
const ending = (lab: Lab, end: End, run: number) => {
  switch (end) {
    case "ok":
      return Effect.void;
    case "fail":
      return Effect.fail(new Refused());
    case "dieOnce":
      return run === 1 ? Effect.die(new Error("a body died on its first run")) : Effect.void;
    case "waitOnce":
      return run === 1 ? Effect.andThen(Deferred.succeed(lab.entered, undefined), Effect.never) : Effect.void;
  }
};

/** The body every timer program runs on each message. */
const body = (lab: Lab) => (message: typeof Inputs.Type) =>
  Effect.gen(function* () {
    switch (message._tag) {
      case "probe":
        ran(lab, `probe-${message.n}`);

        return yield* Mark.set(message.n);
      case "timeout": {
        const run = ran(lab, `timeout-${message.ref}`);
        const step = yield* Program.Step;

        lab.fired.push({ ref: message.ref, at: DateTime.toEpochMillis(message.at), delivery: step.id });

        return yield* ending(lab, lab.timeout, run);
      }
      case "act": {
        const run = ran(lab, `act-${message.id}`);

        yield* callAll(lab, message.calls, run === 1);
        yield* ending(lab, message.end, run);

        return yield* Acted.update((acted) => [...acted, message.id]);
      }
    }
  });

const shown = function* () {
  return { mark: yield* Mark, acted: yield* Acted };
};

/** The timer program: it lists `Process.Timeout` among its inputs. */
export const timers = (lab: Lab, name = "timers") =>
  Program.make(name).pipe(Program.inputs(Inputs, body(lab)), Program.outputs(Shown, shown));

/** The timer program with an init that makes `calls`, then ends as `end` says. */
export const withInit = (lab: Lab, calls: ReadonlyArray<Call>, end: End, name = "timers") =>
  Program.make(name).pipe(
    Program.init(() =>
      Effect.gen(function* () {
        const run = ran(lab, "init");

        yield* callAll(lab, calls, run === 1);
        yield* ending(lab, end, run);
      }),
    ),
    Program.inputs(Inputs, body(lab)),
    Program.outputs(Shown, shown),
  );

/** A restart policy of `restarts` restarts, each at once. */
export const policyOf = (restarts: number) => Schedule.recurs(restarts);

// ---- the place a law runs on

/** A journal whose open hands back the one place the law opened, whatever the name. */
export const on = (opened: Opened): Layer.Layer<Journal> =>
  Layer.succeed(Journal, Journal.of({ open: () => Effect.succeed(opened) }));

/** The part of a saved Model the timer laws read. */
const Kept = Schema.Struct({
  states: Schema.Struct({ acted: Schema.optionalKey(Schema.Array(Schema.Int)) }),
  timers: Schema.optionalKey(Schema.Array(Schema.Struct({ ref: Schema.String, at: Schema.Finite }))),
  answers: Schema.Record(Schema.String, Schema.Array(Schema.Unknown)),
});

/** The timers a place keeps now, in the order kept, the delivery ids whose tool answers it keeps, and the act ids its `acted` state holds. */
export const keptOn = (opened: Opened) =>
  Effect.map(
    Effect.promise(() => storeFor(opened).load()),
    (raw) => {
      const found = Schema.decodeUnknownOption(Kept)(raw);

      return {
        timers: Option.match(found, { onNone: () => [], onSome: (kept) => kept.timers ?? [] }),
        answered: Option.match(found, { onNone: () => [], onSome: (kept) => Object.keys(kept.answers) }),
        acted: Option.match(found, { onNone: () => [], onSome: (kept) => kept.states.acted ?? [] }),
      };
    },
  );

// ---- one life of a process, fed one message at a time

/** What a law runs: a program's run call on an input stream. */
type Run = (input: Stream.Stream<Sent>) => Stream.Stream<Shown, unknown, Journal | Supervisor>;

/** What every life runs with: the journal on the place, the memory records, and the tracer when one is given. */
const provided = <A, E>(
  effect: Effect.Effect<A, E, Journal | Supervisor>,
  opened: Opened,
  traced: Tracing | undefined,
) => {
  const run = effect.pipe(Effect.provide(Layer.merge(on(opened), SupervisorMemory.layer)));

  return traced === undefined ? run : run.pipe(Effect.withTracer(traced.tracer));
};

/**
 * One life of a process on a place, forked in the law's scope, with an input the law feeds: `send` puts a message in, `probe` sends one and
 * waits for its mark to show, `end` ends the input and waits for the life, and `cut` interrupts it. `first` is in the input before the life
 * starts. A life that ends while a probe waits fails the probe, so no law hangs on a dead process.
 */
export const life = (
  run: Run,
  opened: Opened,
  options: {
    readonly first?: ReadonlyArray<Sent>;
    readonly traced?: Tracing | undefined;
    /** Told each time the process pulls a message from its input. */
    readonly pulled?: () => void;
  } = {},
) =>
  Effect.gen(function* () {
    const input = yield* Queue.unbounded<Sent, Cause.Done>();
    const outputs = yield* Queue.unbounded<Shown>();

    yield* Queue.offerAll(input, options.first ?? []);

    // One message per pull, so a law can count how far ahead of the steps the input was read.
    const pulls = Stream.fromPull(
      Effect.succeed(
        Effect.map(Queue.take(input), (message) => {
          options.pulled?.();

          return [message] as const;
        }),
      ),
    );

    const fiber = yield* provided(
      pulls.pipe(
        run,
        Stream.runForEach((output) => Queue.offer(outputs, output)),
      ),
      opened,
      options.traced,
    ).pipe(Effect.forkScoped);

    const ended = Effect.flatMap(Fiber.await(fiber), (exit) =>
      Effect.die(
        new Error(`the process ended while a law waited: ${Exit.isSuccess(exit) ? "well" : Cause.pretty(exit.cause)}`),
      ),
    );

    /** Waits until an output shows mark `n`. */
    const shows = (n: number) =>
      Effect.raceFirst(
        Effect.gen(function* () {
          for (;;) {
            if ((yield* Queue.take(outputs)).mark === n) {
              return;
            }
          }
        }),
        ended,
      );

    return {
      fiber,
      send: (message: Sent) => Queue.offer(input, message),
      probe: (n: number) => Effect.andThen(Queue.offer(input, Probe.make({ n })), shows(n)),
      shows,
      end: Effect.andThen(Queue.end(input), Fiber.await(fiber)),
      cut: Fiber.interrupt(fiber),
    };
  });

/** Yields until `check` holds, up to `limit` times, then dies: a timer fires on the process's own fiber, so a law waits for what it did. */
export const until = (check: () => boolean, what: string, limit = 2_000) =>
  Effect.gen(function* () {
    for (let tick = 0; tick < limit; tick += 1) {
      if (check()) {
        return;
      }

      yield* Effect.yieldNow;
    }

    return yield* Effect.die(new Error(`never happened: ${what}`));
  });

/** The labels of the refs that fired, in the order their timeout steps ran, from what the lab noted. */
export const firedLabels = (lab: Lab): ReadonlyArray<number | string> => {
  const labels = new Map([...lab.refs].map(([label, ref]) => [ref, label] as const));

  return lab.fired.map((one) => labels.get(one.ref) ?? one.ref);
};

// ---- T3, in the suite every journal passes

/** How a life stops: its input ends, or its fiber is interrupted. */
const STOPS = ["end", "cut"] as const;

/**
 * T3 on one journal, inside the suite's `describe`: `place` opens a fresh place on the journal for each drawn run.
 *
 * Plant: neither fire nor arm at boot, so the first new message goes first, and the first-step line is red; take the timer out of the Model
 * at its step's end, not at the fire, and the once line is red, a timeout whose step fails typed comes again; put the time it fired in `at`,
 * and the point line is red.
 */
export const timerLaws = <E>(
  place: () => Effect.Effect<Opened, E, Scope.Scope>,
  check: { readonly arbitrary: { readonly runs: number; readonly seed: number } },
): void => {
  it.effect.prop(
    "T3 property: late, once, on every journal: a process stopped with a timer pending, its input ended or its fiber interrupted, then started again on the same place once the clock is past the timer, runs that timeout as its first step, before its first new message, with the point it was set for; a timeout step cut and run again in the next life handles the same timeout, and one that fails typed is not run again; no second timeout comes",
    {
      length: between(1, DAY),
      late: between(0, DAY),
      stop: pick(STOPS),
      timeout: pick(["ok", "cut", "fail"] as const),
    },
    ({ length, late, stop, timeout }) =>
      Effect.gen(function* () {
        const lab = yield* makeLab;
        const opened = yield* place();
        const zero = yield* Clock.currentTimeMillis;
        const first = yield* life(timers(lab)(), opened);

        yield* first.send(
          Act.make({ id: 0, calls: [{ _tag: "start", label: 0, when: { _tag: "millis", n: length } }], end: "ok" }),
        );
        yield* first.probe(1);
        yield* stop === "end" ? first.end : first.cut;
        yield* TestClock.adjust(length + late);

        const cutTimeout = timeout === "cut";

        const ends: Record<typeof timeout, End> = { ok: "ok", cut: "waitOnce", fail: "fail" };

        lab.timeout = ends[timeout];

        const second = yield* life(timers(lab)(), opened, { first: [Probe.make({ n: 2 })] });

        if (cutTimeout) {
          yield* Deferred.await(lab.entered);
          yield* second.cut;
        }

        const last = cutTimeout ? yield* life(timers(lab)(), opened, { first: [Probe.make({ n: 3 })] }) : second;

        yield* last.shows(cutTimeout ? 3 : 2);

        const ref = lab.refs.get(0);

        expect(
          lab.log.slice(lab.log.indexOf("probe-1") + 1),
          "the timeout is the first step of each later life, before its first new message",
        ).toEqual(cutTimeout ? [`timeout-${ref}`, `timeout-${ref}`, "probe-3"] : [`timeout-${ref}`, "probe-2"]);
        expect(
          lab.fired.map((fired) => [fired.ref, fired.at, fired.delivery]),
          "one timeout, its point the one it was set for, run again under the same delivery when cut",
        ).toEqual(lab.fired.map(() => [ref, zero + length, `timer:${ref}`]));

        yield* TestClock.adjust(DAY);
        yield* last.probe(4);

        expect(lab.fired.length, "no second timeout").toBe(cutTimeout ? 2 : 1);
        expect((yield* keptOn(opened)).timers, "the place keeps no timer").toEqual([]);
      }).pipe(Effect.scoped),
    check,
  );
};
