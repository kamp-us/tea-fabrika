// What the timer laws of this package share beyond the program in laws/timers.test-support.ts: the generators the plan names ((a) good whens, (b) bad
// whens, (c) timer scripts, (e) ties), a plain model of the timers with no engine and no Effect, the way a law plays a script on one life, and
// (g) the child kinds of `Process.layerMemory`.
import { Arbitrary, Clock, Context, Effect, Layer } from "effect";
import { TestClock } from "effect/testing";

import { Journal } from "./Journal.ts";
import { between, pick } from "./laws/support.test-support.ts";
import {
  Act,
  type Call,
  DAY,
  life,
  makeLab,
  Probe,
  runsOf,
  timers,
  until,
  type When,
} from "./laws/timers.test-support.ts";
import { policyOf, send as sendTo, settle as settleFor } from "./Process.test-support.ts";
import { Process } from "./Process.ts";
import * as Program from "./Program.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 214101;

const TWO_DAYS = 2 * DAY;

/** One place, opened on a fresh memory journal in the law's scope. */
export const memoryPlace = Effect.flatMap(Layer.build(Journal.layerMemory), (built) =>
  Context.get(built, Journal).open("timers"),
);

/** A lab, as `makeLab` makes it. */
type Lab = Effect.Success<typeof makeLab>;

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

/** The labels of the refs that fired, in the order their timeout steps ran, from what the lab noted. */
export const firedLabels = (lab: Lab): ReadonlyArray<number | string> => {
  const labels = new Map([...lab.refs].map(([label, ref]) => [ref, label] as const));

  return lab.fired.map((one) => labels.get(one.ref) ?? one.ref);
};

// ---- (a) good whens and (b) bad whens

/** One of the arbitraries, each as likely. */
export const oneOf = <A>(
  ...choices: ReadonlyArray<Arbitrary.Arbitrary<A>>
): Arbitrary.Arbitrary<A> =>
  between(0, choices.length - 1).pipe(
    Arbitrary.flatMap((index) => {
      const found = choices[index];

      if (found === undefined) {
        throw new Error("oneOf drew an index outside its choices");
      }

      return found;
    }),
  );

/** A length: 0, 1 ms, or drawn from 1 ms to 2 days. */
const lengths = oneOf(pick([0, 1]), between(1, TWO_DAYS));

/**
 * (a) A good when, drawn before the law knows `now`: a length of 0, 1 ms or 1 ms to 2 days in one drawn form, or a point offset from `now` by
 * up to 2 days either way, or exactly `now`, as a UTC or a zoned `DateTime`. `whenAt` makes it at `now`, so a point's epoch millis ride in
 * the message.
 */
export const offsets = Arbitrary.all({
  form: pick(["millis", "text", "object", "duration", "utc", "zoned"] as const),
  n: lengths,
  offset: oneOf(pick([0]), between(-TWO_DAYS, TWO_DAYS)),
});

type Offset = typeof offsets extends Arbitrary.Arbitrary<infer A> ? A : never;

/** A drawn when whose point is after `now`: a length of at least 1 ms, or a point at least 1 ms ahead. */
export const futureAt = (drawn: Offset, now: number): When =>
  drawn.form === "utc" || drawn.form === "zoned"
    ? { _tag: drawn.form, at: now + Math.abs(drawn.offset) + 1 }
    : { _tag: drawn.form, n: drawn.n + 1 };

/** A drawn when, made at `now`. */
export const whenAt = (drawn: Offset, now: number): When =>
  drawn.form === "utc" || drawn.form === "zoned"
    ? { _tag: drawn.form, at: now + drawn.offset }
    : { _tag: drawn.form, n: drawn.n };

/** (b) Each bad length, as a `Duration.Input`, so it passes the type and reaches the length check. */
export const badWhens: Arbitrary.Arbitrary<When> = pick([
  "negative",
  "negativeText",
  "infinityText",
  "infinity",
  "nan",
] as const).pipe(Arbitrary.map((kind) => ({ _tag: "bad", kind })));

// ---- (c) timer scripts, (e) ties, and their plain model

/** One drawn call, before labels are given: a start with a length or a point offset from the step's time, or a cancel of a kind. */
type DrawnCall =
  | { readonly _tag: "start"; readonly form: "millis" | "utc"; readonly n: number }
  | {
      readonly _tag: "cancel";
      readonly target: "live" | "same" | "fired" | "canceled" | "never";
      readonly pick: number;
    };

const drawnCall = oneOf<DrawnCall>(
  Arbitrary.all({
    form: pick(["millis", "utc"] as const),
    // A small set of lengths and offsets makes ties (e) and steps that start and fire at once common.
    n: oneOf(pick([0, 1, 1000, 5000]), between(0, TWO_DAYS)),
  }).pipe(Arbitrary.map(({ form, n }) => ({ _tag: "start", form, n }))),
  Arbitrary.all({
    target: pick(["live", "same", "fired", "canceled", "never"] as const),
    pick: between(0, 1000),
  }).pipe(Arbitrary.map(({ target, pick }) => ({ _tag: "cancel", target, pick }))),
);

/** One drawn step: 0 to 3 calls, how it ends, and how far the clock moves after it. */
const drawnStep = Arbitrary.all({
  calls: Arbitrary.array(drawnCall, { minLength: 0, maxLength: 3 }),
  end: pick(["ok", "ok", "ok", "fail"] as const),
  move: oneOf(pick([0, 1, 999, 1000, 5000]), between(0, TWO_DAYS)),
});

/** (c) A timer script: 1 to 8 steps. */
export const scripts = Arbitrary.array(drawnStep, { minLength: 1, maxLength: 8 });

export type Script = typeof scripts extends Arbitrary.Arbitrary<infer A> ? A : never;

/** One step of a script with its labels given and its points made: what the law sends, and how far it then moves the clock. */
export interface Planned {
  readonly calls: ReadonlyArray<Call>;
  readonly end: "ok" | "fail";
  readonly move: number;
}

/** A timer in the plain model: its label and its point, from the law's zero. */
interface Held {
  readonly label: number;
  readonly at: number;
}

/** What the plain model says of a script: the labels that fire, in order, and the timers left, in start order. */
interface Modelled {
  readonly fired: ReadonlyArray<number>;
  readonly left: ReadonlyArray<Held>;
}

/** The plain model: a list of timers in start order, with no engine and no Effect. A step that fails folds nothing. */
export const model = (steps: ReadonlyArray<Planned>, zero = 0): Modelled => {
  let now = zero;
  let held: ReadonlyArray<Held> = [];
  const fired: Array<number> = [];

  const fire = () => {
    const due = held.filter((timer) => timer.at <= now).toSorted((a, b) => a.at - b.at);

    fired.push(...due.map((timer) => timer.label));
    held = held.filter((timer) => timer.at > now);
  };

  for (const step of steps) {
    const started: Array<Held> = [];
    const canceled = new Set<number>();

    for (const call of step.calls) {
      if (call._tag === "start") {
        started.push({ label: call.label, at: pointOf(call.when, now) });
      } else if (call._tag === "cancel") {
        const index = started.findIndex((timer) => timer.label === call.label);

        if (index === -1) {
          canceled.add(call.label);
        } else {
          started.splice(index, 1);
        }
      }
    }

    if (step.end === "ok") {
      held = [...held.filter((timer) => !canceled.has(timer.label)), ...started];
    }

    fire();
    now += step.move;
    fire();
  }

  return { fired, left: held };
};

/** A label no start ever gets. */
export const NEVER = 1_000_000;

/**
 * Gives a drawn script its labels and its points, from the law's zero: each start a new label, each cancel the label its kind names, found
 * by walking the plain model as the steps go. A kind with nothing to name names a label never started.
 */
export const plan = (script: Script, zero: number): ReadonlyArray<Planned> => {
  const planned: Array<Planned> = [];
  let next = 0;

  for (const step of script) {
    const before = model(planned, zero);
    const firedSet = new Set(before.fired);
    const live = before.left.map((timer) => timer.label);
    const everCanceled = planned.flatMap((one) =>
      one.end === "ok"
        ? one.calls.flatMap((call) => (call._tag === "cancel" ? [call.label] : []))
        : [],
    );
    const now = zero + planned.reduce((sum, one) => sum + one.move, 0);
    const calls: Array<Call> = [];
    const mine: Array<number> = [];

    for (const call of step.calls) {
      if (call._tag === "start") {
        const label = next;

        next += 1;
        mine.push(label);
        calls.push({
          _tag: "start",
          label,
          when:
            call.form === "millis"
              ? { _tag: "millis", n: call.n }
              : { _tag: "utc", at: now + call.n },
        });
      } else {
        const choices = {
          live,
          same: mine,
          fired: [...firedSet],
          canceled: everCanceled,
          never: [],
        }[call.target];
        const label =
          choices.length === 0 ? NEVER + call.pick : (choices[call.pick % choices.length] ?? NEVER);

        calls.push({ _tag: "cancel", label });
      }
    }

    planned.push({ calls, end: step.end, move: step.move });
  }

  return planned;
};

/** (e) Ties: 2 to 5 timers at one point, started across 1 to 3 steps, in a drawn order. */
export const ties = Arbitrary.all({
  count: between(2, 5),
  steps: between(1, 3),
  point: between(1, TWO_DAYS),
  order: Arbitrary.array(between(0, 2), { minLength: 5, maxLength: 5 }),
});

type Ties = typeof ties extends Arbitrary.Arbitrary<infer A> ? A : never;

/** The steps of a tie draw: each timer started at the one point, in the step the draw puts it in; the clock moves only at the end. */
export const tieSteps = (drawn: Ties, zero: number, firstLabel: number): ReadonlyArray<Planned> =>
  Array.from({ length: drawn.steps }, (_, step) => ({
    calls: Array.from({ length: drawn.count }, (_, index) => index)
      .filter((index) => (drawn.order[index] ?? 0) % drawn.steps === step)
      .map((index): Call => ({
        _tag: "start",
        label: firstLabel + index,
        when: { _tag: "utc", at: zero + drawn.point },
      })),
    end: "ok" as const,
    move: step === drawn.steps - 1 ? drawn.point : 0,
  }));

/**
 * Runs planned steps on one life: each step is sent with a probe after it, then the clock moves, then another probe, so every timer due by
 * then has fired before the next step is sent. The life's input ends at the end. Act ids start from `firstId`.
 */
export const runPlanned = (
  steps: ReadonlyArray<Planned>,
  one: Effect.Success<ReturnType<typeof life>>,
  adjust: (millis: number) => Effect.Effect<void>,
  firstId = 0,
) =>
  Effect.gen(function* () {
    let probe = 0;

    for (const [index, step] of steps.entries()) {
      yield* one.send(Act.make({ id: firstId + index, calls: step.calls, end: step.end }));
      probe += 1;
      yield* one.probe(firstId * 100 + probe);
      yield* adjust(step.move);
      probe += 1;
      yield* one.probe(firstId * 100 + probe);
    }
  });

// ---- (g) process kinds under `Process.layerMemory`

/** What a law needs of the process service: the memory registry, the memory records, and the journal it names. */
const processLayer = (journal: Layer.Layer<Journal>) =>
  Layer.mergeAll(journal, SupervisorMemory.layer, Process.layerMemory());

/**
 * (g) The two child kinds on one journal: a child of `timers` started under a name, set a timer `length` ahead, ended, and started again under
 * that name, with the clock moved past the timer; and a supervised child that set the same timer, then had a step die and restart. What came
 * to each, and when.
 */
export const childKinds = (journal: Layer.Layer<Journal>, length: number) =>
  Effect.gen(function* () {
    const ended = yield* makeLab;
    const restarted = yield* makeLab;
    const name = Process.Name.make("timers:1");
    const sup = Process.Name.make("timers:2");
    const process = yield* Process;
    const start = Act.make({
      id: 0,
      calls: [{ _tag: "start", label: 0, when: { _tag: "millis", n: length } }],
      end: "ok",
    });

    // A name ended and started again: a new journal key, so no timers.
    yield* process.startChild({ name, program: timers(ended) }, { id: "a" });
    yield* sendTo(name, start);
    yield* until(() => runsOf(ended, "act-0") === 1, "the first process started its timer");
    yield* process.terminateChild(name, { id: "t" });
    yield* process.startChild({ name, program: timers(ended) }, { id: "b" });
    yield* TestClock.adjust(length + 1);
    yield* sendTo(name, Probe.make({ n: 1 }));
    yield* until(() => runsOf(ended, "probe-1") === 1, "the second process took its probe");
    yield* settleFor();

    const afterRestart = { fired: [...ended.fired] };

    // A supervised child whose step dies: the same place, so its timer stays.
    const zero = yield* Clock.currentTimeMillis;

    yield* process.startChild(
      { name: sup, program: Program.supervise(timers(restarted), { restart: policyOf(3) }) },
      { id: "c" },
    );
    yield* sendTo(sup, start);
    yield* sendTo(sup, Act.make({ id: 1, calls: [], end: "dieOnce" }));
    yield* until(() => runsOf(restarted, "act-1") === 2, "the step that died ran again");
    yield* TestClock.adjust(length - 1);
    yield* sendTo(sup, Probe.make({ n: 1 }));
    yield* until(() => runsOf(restarted, "probe-1") === 1, "the restarted process took its probe");

    const early = [...restarted.fired];

    yield* TestClock.adjust(1);
    yield* until(() => restarted.fired.length > 0, "the restarted process's timeout came");

    return {
      endedFired: afterRestart.fired,
      early,
      restarted: restarted.fired.map((fired) => [fired.ref, fired.at]),
      want: [[restarted.refs.get(0), zero + length]],
    };
  }).pipe(Effect.provide(processLayer(journal)));
