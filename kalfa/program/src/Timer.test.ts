// T1, T2, T4 to T9, T11 and S4: a process's own timers, started and canceled in a step or an init, kept with its state, and fired as one step on a
// `Process.Timeout` each. They run in memory on every pull request: the memory journal, the memory records and Effect's TestClock, which every law
// moves itself, so no law waits on real time. T3 runs in the suite every journal passes (laws/timers.ts); T7 on the ledger, in
// JournalLedger.timers.test.ts; T10 in Timer.types.test.ts.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Cause, Clock, Deferred, Effect, Exit, Fiber, Schema, Stream } from "effect";
import { TestClock } from "effect/testing";

import { Journal, Process, Program } from "./index.ts";
import { between, tracing } from "./laws/support.test-support.ts";
import {
  Act,
  type Call,
  DAY,
  keptOn,
  life,
  makeLab,
  Probe,
  runsOf,
  timers,
  until,
} from "./laws/timers.test-support.ts";
import { policyOf } from "./Process.test-support.ts";
import {
  badWhens,
  childKinds,
  firedLabels,
  futureAt,
  memoryPlace,
  model,
  NEVER,
  offsets,
  oneOf,
  type Planned,
  plan,
  pointOf,
  runPlanned,
  SEED,
  type Script,
  scripts,
  tieSteps,
  ties,
  whenAt,
} from "./Timer.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

const now = Clock.currentTimeMillis;

/** Moves the TestClock, when there is anywhere to move. */
const adjust = (millis: number) => (millis > 0 ? TestClock.adjust(millis) : Effect.void);

/** The message of a defect a life ended with, or none. */
const defectOf = (exit: Exit.Exit<unknown, unknown>): string | undefined => {
  if (Exit.isSuccess(exit)) {
    return undefined;
  }

  const defect = exit.cause.reasons.find(Cause.isDieReason)?.defect;

  return defect instanceof Error ? defect.message : String(defect);
};

// T1. Plant: mint the ref or read the `Clock` in the buffer on each run, not in the use, and the cut line is red; add the length to the step's
// start time, and the point line is red when the law moved the clock inside the step before the call.
it.effect.prop(
  "T1 property: a start answers a ref, and its point is fixed once: for every good when, the timeout's `at` is the call's Clock time plus the length, or the point given, though the clock moved inside the step before the call; a step cut after its start was kept, the clock moved, and run again in the next life gets the same ref and the same point",
  { drawn: offsets, before: oneOf(Arbitrary.Constant(0), between(1, DAY)), later: between(1, DAY) },
  ({ drawn, before, later }) =>
    Effect.gen(function* () {
      const lab = yield* makeLab;
      const opened = yield* memoryPlace;
      const zero = yield* now;
      const when = whenAt(drawn, zero + before);
      const first = yield* life(timers(lab)(), opened);

      yield* first.send(
        Act.make({
          id: 0,
          calls: [{ _tag: "pause" }, { _tag: "start", label: 0, when }],
          end: "waitOnce",
        }),
      );
      yield* Deferred.await(lab.paused);
      // (the clock moves inside the step, before the call)
      yield* adjust(before);
      yield* Deferred.succeed(lab.gate, undefined);
      yield* Deferred.await(lab.entered);
      // (the clock moves after the start was kept, then the life is cut)
      yield* adjust(later);
      yield* first.cut;

      const second = yield* life(timers(lab)(), opened);
      const point = pointOf(when, zero + before);

      yield* second.probe(1);
      yield* adjust(Math.max(0, point - (yield* now)));
      yield* second.probe(2);

      expect(runsOf(lab, "act-0"), "the step ran again in the second life").toBe(2);
      expect(lab.answers.get(0), "every run of the step got the first run's ref").toEqual([
        lab.refs.get(0),
        lab.refs.get(0),
      ]);
      expect(
        lab.fired.map((one) => [one.ref, one.at]),
        "one timeout, with that ref and the point made at the call",
      ).toEqual([[lab.refs.get(0), point]]);
    }).pipe(Effect.scoped),
  check(100),
);

// T2. Plant: sleep one millisecond short, and the early line is red; put the fire time in `at`, and the point line is red on every run that
// fires late; drop the sleeper, so only a message fires a timer, and the wake line is red.
it.effect.prop(
  "T2 property: never early, and it carries the point: for every future good when, at one millisecond before its point no timeout has come, and at its point exactly one comes with no message sent, its `at` the point and its ref the start's answer; once the clock moves on, still one",
  { drawn: offsets, past: between(0, DAY) },
  ({ drawn, past }) =>
    Effect.gen(function* () {
      const lab = yield* makeLab;
      const opened = yield* memoryPlace;
      const zero = yield* now;
      const when = futureAt(drawn, zero);
      const point = pointOf(when, zero);
      const one = yield* life(timers(lab)(), opened);

      yield* one.send(Act.make({ id: 0, calls: [{ _tag: "start", label: 0, when }], end: "ok" }));
      yield* one.probe(1);
      yield* adjust(point - 1 - zero);
      yield* one.probe(2);

      expect(lab.fired, "nothing has come one millisecond early").toEqual([]);

      yield* TestClock.adjust(1);
      yield* until(
        () => lab.fired.length > 0,
        "the timeout came at its point, with no message sent",
      );

      expect(
        lab.fired.map((fired) => [fired.ref, fired.at]),
        "one timeout, with the start's ref and the point",
      ).toEqual([[lab.refs.get(0), point]]);

      yield* adjust(past);
      yield* one.probe(3);

      expect(lab.fired.length, "still one").toBe(1);
    }).pipe(Effect.scoped),
  check(100),
);

// T4. Plant: key the Model's timers by their point, and (e) is red; keep one timer per process, and the many line is red; sort ties by ref, and (e)
// is red; put a fired timer back, and the once line is red.
it.effect.prop(
  "T4 property: many timers, none replaced, none repeated: for every timer script and every tie, the timeouts that come are the plain model's, in order of their point and then of their start, each ref at most once, and the timers the place keeps at the end are the model's",
  { script: scripts, tie: ties },
  ({ script, tie }) =>
    Effect.gen(function* () {
      const lab = yield* makeLab;
      const opened = yield* memoryPlace;
      const zero = yield* now;
      const steps = plan(script, zero);
      const labels = steps
        .flatMap((step) => step.calls)
        .filter((call) => call._tag === "start").length;
      const tied = tieSteps(tie, zero + steps.reduce((sum, step) => sum + step.move, 0), labels);
      const all: ReadonlyArray<Planned> = [...steps, ...tied];
      const want = model(all, zero);
      const one = yield* life(timers(lab)(), opened);

      yield* runPlanned(all, one, adjust);

      expect(firedLabels(lab), "the timeouts, in the model's order").toEqual(want.fired);
      expect(new Set(lab.fired.map((fired) => fired.ref)).size, "each ref at most once").toBe(
        lab.fired.length,
      );
      const tiedLabels = new Set(startOrder(tied));

      expect(
        firedLabels(lab).filter((label) => typeof label === "number" && tiedLabels.has(label)),
        "(e) the tied timers came in start order",
      ).toEqual(startOrder(tied));
      expect(
        (yield* keptOn(opened)).timers.map((timer) => timer.ref),
        "the place keeps the model's timers, in start order",
      ).toEqual(want.left.map((timer) => lab.refs.get(timer.label)));

      yield* one.end;
    }).pipe(Effect.scoped),
  check(100),
);

/** The labels of tied starts, in the order they were started. */
const startOrder = (steps: ReadonlyArray<Planned>): ReadonlyArray<number> =>
  steps.flatMap((step) =>
    step.calls.flatMap((call) => (call._tag === "start" ? [call.label] : [])),
  );

/**
 * The steps every T5 and T8 run adds after its drawn script, so each class is in every run: A and B far off, D at once; then a step that cancels
 * A (live), starts and cancels C (same step), cancels D (fired) and a label never started; then one that cancels A again (canceled before);
 * then E started in a step that fails typed, and a cancel of B in another that fails typed.
 */
const epilogue = (zero: number, first: number): ReadonlyArray<Planned> => {
  const [a, b, c, d, e] = [first, first + 1, first + 2, first + 3, first + 4];
  const far = { _tag: "utc", at: zero + 3 * DAY } as const;

  return [
    {
      calls: [
        { _tag: "start", label: a, when: far },
        { _tag: "start", label: b, when: { _tag: "utc", at: zero + 4 * DAY } },
        { _tag: "start", label: d, when: { _tag: "millis", n: 0 } },
      ],
      end: "ok",
      move: 0,
    },
    {
      calls: [
        { _tag: "cancel", label: a },
        { _tag: "start", label: c, when: far },
        { _tag: "cancel", label: c },
        { _tag: "cancel", label: d },
        { _tag: "cancel", label: NEVER - 1 },
      ],
      end: "ok",
      move: 0,
    },
    { calls: [{ _tag: "cancel", label: a }], end: "ok", move: 0 },
    { calls: [{ _tag: "start", label: e, when: far }], end: "fail", move: 0 },
    { calls: [{ _tag: "cancel", label: b }], end: "fail", move: 5 * DAY },
  ];
};

/** Runs a drawn script and the epilogue on one life, from the law's zero. */
const withEpilogue = (script: Script) =>
  Effect.gen(function* () {
    const lab = yield* makeLab;
    const opened = yield* memoryPlace;
    const zero = yield* now;
    const steps = plan(script, zero);
    const labels = steps
      .flatMap((step) => step.calls)
      .filter((call) => call._tag === "start").length;
    const moved = steps.reduce((sum, step) => sum + step.move, 0);
    const all = [...steps, ...epilogue(zero + moved, labels)];
    const one = yield* life(timers(lab)(), opened);

    yield* runPlanned(all, one, adjust);

    const shown = yield* one.end;

    return { lab, opened, all, want: model(all, zero), labels, shown };
  });

// T5. Plant: fail `cancelTimer` on a ref that is not there, and the ends-well line is red; cancel every timer, and B's line is red; keep a
// same-step start in `started` after its cancel, and C's line is red.
it.effect.prop(
  "T5 property: a cancel does nothing to what is not there: for every timer script with a cancel of a fired ref, a canceled ref and a ref never started, each such step ends well and its writes are kept, and every other timer still fires as the model says; a cancel of a live ref, or of one started in the same step, means it never fires and leaves nothing in the place",
  { script: scripts },
  ({ script }) =>
    Effect.gen(function* () {
      const { lab, opened, all, want, labels } = yield* withEpilogue(script);
      const [a, b, c, d] = [labels, labels + 1, labels + 2, labels + 3];
      const kept = yield* keptOn(opened);
      const okIds = all.flatMap((step, id) => (step.end === "ok" ? [id] : []));

      expect(firedLabels(lab), "every other timer fires as the model says").toEqual(want.fired);
      expect(firedLabels(lab).includes(a), "A, canceled live, never fires").toBe(false);
      expect(firedLabels(lab).includes(c), "C, canceled in its own step, never fires").toBe(false);
      expect(
        firedLabels(lab).filter((label) => label === d),
        "D fired once, before its cancel",
      ).toEqual([d]);
      expect(firedLabels(lab).includes(b), "B, untouched by a kept cancel, fires").toBe(true);
      expect(
        kept.timers.some((timer) => timer.ref === lab.refs.get(a) || timer.ref === lab.refs.get(c)),
        "nothing of A or C is kept",
      ).toBe(false);
      expect(
        okIds.every((id) => runsOf(lab, `act-${id}`) === 1),
        "every step ran once, the cancels of nothing among them",
      ).toBe(true);
      expect(kept.acted, "every step that ended well kept its write").toEqual(okIds);
    }).pipe(Effect.scoped),
  check(100),
);

// T8. Plant: fold the timers on `step_err`, and E's line is red; fold the cancels alone on `step_err`, and B's line is red.
it.effect.prop(
  "T8 property: a typed error drops the step's timers: a step that starts a timer and then fails typed leaves no timer, so it never fires, and a cancel in a step that fails typed leaves its timer live, so it fires; every other timer fires as the model says",
  { script: scripts },
  ({ script }) =>
    Effect.gen(function* () {
      const { lab, opened, want, labels } = yield* withEpilogue(script);
      const [b, e] = [labels + 1, labels + 4];

      expect(firedLabels(lab), "the timeouts follow the model").toEqual(want.fired);
      expect(firedLabels(lab).includes(e), "E, started in a step that failed, never fires").toBe(
        false,
      );
      expect(firedLabels(lab).includes(b), "B, canceled in a step that failed, fires").toBe(true);
      expect(
        (yield* keptOn(opened)).timers.some((timer) => timer.ref === lab.refs.get(e)),
        "E is not kept",
      ).toBe(false);
    }).pipe(Effect.scoped),
  check(50),
);

// T6. Plant: arm only after the first input message, and the before-any-message line is red for a point already past; fold an init's
// `started` twice on a re-run, and the one-timer line is red; give init the step's tool path, so its `use` dies, and every line is red.
it.effect.prop(
  "T6 property: a timer in init: for every good when, an init's timer whose point is already past fires as the first message, before any input message, and a future one fires at its point and not before; an init that dies after its start runs again and the place holds one timer, not two, which fires once",
  { drawn: offsets },
  ({ drawn }) =>
    Effect.gen(function* () {
      const lab = yield* makeLab;
      const opened = yield* memoryPlace;
      const zero = yield* now;
      const when = whenAt(drawn, zero);
      const point = pointOf(when, zero);
      const one = yield* life(
        timers(lab, "timers", { calls: [{ _tag: "start", label: 0, when }], end: "ok" })(),
        opened,
        {
          first: [Probe.make({ n: 1 })],
        },
      );

      yield* one.shows(1);

      if (point <= zero) {
        expect(lab.log, "a past timer fires as the first message").toEqual([
          "init",
          `timeout-${lab.refs.get(0)}`,
          "probe-1",
        ]);
      } else {
        expect(lab.log, "a future timer has not fired").toEqual(["init", "probe-1"]);
        yield* adjust(point - zero - 1);
        yield* one.probe(2);
        expect(lab.fired, "not one millisecond early").toEqual([]);
        yield* TestClock.adjust(1);
        yield* until(() => lab.fired.length > 0, "the init's timer fired at its point");
      }

      expect(
        lab.fired.map((fired) => [fired.ref, fired.at]),
        "one timeout, with the init's ref and its point",
      ).toEqual([[lab.refs.get(0), point]]);

      // (d) an init that dies after its start, supervised, runs again; the place keeps one timer.
      const restartAt = yield* now;
      const again = yield* makeLab;
      const place = yield* memoryPlace;
      const cut = Program.supervise(
        timers(again, "timers", { calls: [{ _tag: "start", label: 0, when }], end: "dieOnce" }),
        {
          restart: policyOf(3),
        },
      );
      const two = yield* life(cut(), place, { first: [Probe.make({ n: 1 })] });

      yield* two.shows(1);

      expect(runsOf(again, "init"), "the init ran again").toBe(2);
      expect(
        (yield* keptOn(place)).timers.length + again.fired.length,
        "one timer, kept or fired, not two",
      ).toBe(1);

      yield* adjust(Math.max(0, pointOf(when, restartAt) - restartAt));
      yield* two.probe(2);

      expect(
        again.fired.map((fired) => fired.ref),
        "it fires once, the second run's",
      ).toEqual([again.answers.get(0)?.[1]]);
    }).pipe(Effect.scoped),
  check(50),
);

// T7 on the memory journal; its twin on the ledger is in JournalLedger.timers.test.ts. Plant: keep the timers by process name, so a name
// started again finds them, and the ended line is red; drop the Model's timers when a life dies, and the restarted line is red.
it.effect.prop(
  "T7 property: a start from init has none, a recovery keeps them: on the keyed memory journal, a child ended with a timer pending and started again under its name gets no timeout, even once the clock is past it; a supervised child restarted after its step died gets its pending timeout at its point, and not before",
  { length: between(2, DAY) },
  ({ length }) =>
    Effect.gen(function* () {
      const seen = yield* childKinds(Journal.layerMemory, length);

      expect(seen.endedFired, "a name started again gets no timeout").toEqual([]);
      expect(seen.early, "the restarted child's timeout is not early").toEqual([]);
      expect(seen.restarted, "the restarted child's timeout comes, with its ref and point").toEqual(
        seen.want,
      );
    }).pipe(Effect.scoped),
  check(30),
);

// T9. Plant: pump the input ahead into an unbounded queue, and the one-ahead line is red; ask the feed again while an ask is out (delete its
// `asked` guard), and the one-ahead line is red; make a feed for each life, so a dead life's pull is lost, and the every-message line is red.
it.effect.prop(
  "T9 property: no message is lost to a timer: a supervised process whose timeout step dies, woken by its timer while it waited for its next message, restarts, runs that timeout again, and then runs every message sent after, each once and in order; the input is never read more than one message ahead of the steps that ended",
  { length: between(1, DAY), count: between(1, 6) },
  ({ length, count }) =>
    Effect.gen(function* () {
      const lab = yield* makeLab;
      const opened = yield* memoryPlace;
      let pulls = 0;
      const ahead: Array<number> = [];

      lab.timeout = "dieOnce";

      const supervised = Program.supervise(timers(lab), { restart: policyOf(3) });
      const one = yield* life(supervised(), opened, {
        pulled: () => {
          pulls += 1;
          ahead.push(pulls - lab.ended);
        },
      });

      yield* one.send(
        Act.make({
          id: 0,
          calls: [{ _tag: "start", label: 0, when: { _tag: "millis", n: length } }],
          end: "ok",
        }),
      );
      yield* one.probe(1);
      yield* TestClock.adjust(length);
      yield* until(() => lab.fired.length === 2, "the timeout step died and ran again");

      // All at once, so a read further ahead than one would find the next message waiting; the first pauses, so its step is still running
      // while the law gives every other fiber its turns, and only then goes on.
      yield* one.sendAll(
        Array.from({ length: count }, (_, at) =>
          Act.make({ id: at + 1, calls: at === 0 ? [{ _tag: "pause" }] : [], end: "ok" }),
        ),
      );
      yield* Deferred.await(lab.paused);
      for (let turn = 0; turn < 100; turn += 1) {
        yield* Effect.yieldNow;
      }

      yield* Deferred.succeed(lab.gate, undefined);

      yield* one.probe(2);

      const acts = lab.log.filter((key) => key.startsWith("act-"));

      expect(acts, "every message one step, once, in order").toEqual(
        Array.from({ length: count + 1 }, (_, id) => `act-${id}`),
      );
      expect(
        lab.fired.map((fired) => fired.ref),
        "the timeout ran twice, as one timeout",
      ).toEqual([lab.refs.get(0), lab.refs.get(0)]);
      expect(Math.max(...ahead), "never more than one message ahead").toBeLessThanOrEqual(1);
    }).pipe(Effect.scoped),
  check(50),
);

/** A program as a caller from JavaScript runs it: a run call with no args, on a stream of numbers. */
type Runnable = () => (input: Stream.Stream<number>) => Stream.Stream<unknown, unknown, Journal>;

/** A member as a caller from JavaScript reaches it: by a name the types do not know, so past the requirement they hold. */
const fromJavaScript = (target: object, name: string) => Reflect.get(target, name);

// T11. Plant: clamp a negative length to 0, and (b) is red; let `Infinity` through, and (b) is red: the Model holds a number JSON cannot.
it.effect.prop(
  "T11 property: the checks at run time: for every bad length, the call is a defect that says a timer's length must be finite and not negative, and nothing is kept; a call outside a step or an init, outputs among them, dies with `a timer was set outside a step or an init`; a program built from JavaScript that does not take a Timeout dies when its timer fires, with the program's name",
  { bad: badWhens },
  ({ bad }) =>
    Effect.gen(function* () {
      const lab = yield* makeLab;
      const opened = yield* memoryPlace;
      const one = yield* life(timers(lab)(), opened);

      yield* one.send(
        Act.make({ id: 0, calls: [{ _tag: "start", label: 0, when: bad }], end: "ok" }),
      );

      const exit = yield* Fiber.await(one.fiber);
      const kept = yield* keptOn(opened);

      expect(defectOf(exit), "(b) the call is a defect").toBe(
        "a timer's length must be finite and not negative",
      );
      expect([kept.timers, kept.answered], "nothing is kept: no timer, no answer").toEqual([
        [],
        [],
      ]);

      // outside a step or an init
      // The calls as a caller from JavaScript reaches them, past the requirement the types hold.
      const start: (when: number) => Effect.Effect<unknown> = fromJavaScript(Process, "startTimer");
      const cancel: (ref: string) => Effect.Effect<unknown> = fromJavaScript(
        Process,
        "cancelTimer",
      );

      for (const call of [start(1), cancel("a-ref")]) {
        expect(defectOf(yield* Effect.exit(call)), "a call outside a step or an init").toBe(
          "a timer was set outside a step or an init",
        );
      }

      // in outputs, past the types
      const outputs: (
        schema: Schema.Top,
        output: () => Generator<unknown, number>,
      ) => (program: object) => Runnable = fromJavaScript(Program, "outputs");
      const inOutputs = outputs(Schema.Int, function* () {
        yield* start(1);

        return 1;
      })(Program.make("in-outputs").pipe(Program.inputs(Schema.Int, () => Effect.void)))();
      const shown = yield* Stream.make(1).pipe(
        inOutputs,
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
        Effect.exit,
      );

      expect(defectOf(shown), "a call in outputs").toBe(
        "a timer was set outside a step or an init",
      );

      // a program built from JavaScript that does not take a Timeout
      const inputs: (
        schema: Schema.Top,
        step: () => Effect.Effect<unknown>,
      ) => (program: object) => Runnable = fromJavaScript(Program, "inputs");
      const plain = inputs(Schema.Int, () => start(0))(Program.make("js-timers"))();
      const fired = yield* Stream.make(1).pipe(
        plain,
        Stream.runDrain,
        Effect.provide(Journal.layerMemory),
        Effect.exit,
      );

      expect(defectOf(fired), "a program that does not take a Timeout dies at the fire").toBe(
        "program js-timers: a timer fired, and the program does not take Process.Timeout",
      );
    }).pipe(Effect.scoped),
  check(50),
);

// S4. Plant: link to the use's span, not the step's, and the link line is red; drop `link` from the Model, and the restart line is red.
it.effect.prop(
  "S4 property: spans: each start is one `program.startTimer` span and each cancel one `program.cancelTimer` span, in their step's or init's span; a timeout's `program.step` span links to the span of the step or init that started its timer, also when it fires in a later life",
  { length: between(1, DAY), starts: between(1, 3) },
  ({ length, starts }) =>
    Effect.gen(function* () {
      const traced = tracing();
      const lab = yield* makeLab;
      const opened = yield* memoryPlace;
      const zero = yield* now;
      const calls: Array<Call> = [
        ...Array.from({ length: starts }, (_, label): Call => ({
          _tag: "start",
          label,
          when: { _tag: "millis", n: length },
        })),
        { _tag: "cancel", label: 0 },
      ];
      const program = timers(lab, "timers", {
        calls: [{ _tag: "start", label: 100, when: { _tag: "utc", at: zero + length } }],
        end: "ok",
      });
      const first = yield* life(program(), opened, { traced });

      yield* first.send(
        Program.deliver(Act.make({ id: 0, calls, end: "ok" }), {
          id: Program.DeliveryId.make("act-0"),
        }),
      );
      yield* first.probe(1);
      yield* first.end;

      const spans = () => traced.spans();
      const step = spans().find(
        (span) =>
          span.name === "program.step" && span.attributes.get("kalfa.program.delivery") === "act-0",
      );
      const init = spans().find((span) => span.name === "program.init");

      expect(
        spans()
          .filter((span) => span.name === "program.startTimer")
          .map((span) => span.parent),
        "one start span per start, each in its step's or init's span",
      ).toEqual([init?.spanId, ...Array.from({ length: starts }, () => step?.spanId)]);
      expect(
        spans()
          .filter((span) => span.name === "program.cancelTimer")
          .map((span) => span.parent),
        "one cancel span per cancel, in its step's span",
      ).toEqual([step?.spanId]);

      // A later life on the same place fires them, each linked to its starter.
      const second = yield* life(program(), opened, { traced });

      yield* adjust(length);
      yield* second.probe(2);

      const timeoutSpans = spans().filter(
        (span) =>
          span.name === "program.step" &&
          String(span.attributes.get("kalfa.program.delivery")).startsWith("timer:"),
      );
      const linkOf = (ref: string | undefined) =>
        timeoutSpans.find(
          (span) => span.attributes.get("kalfa.program.delivery") === `timer:${ref}`,
        )?.links;

      expect(linkOf(lab.refs.get(100)), "the init's timer links to the init's span").toEqual([
        init?.spanId,
      ]);

      for (let label = 1; label < starts; label += 1) {
        expect(linkOf(lab.refs.get(label)), `timer ${label} links to its step's span`).toEqual([
          step?.spanId,
        ]);
      }

      expect(timeoutSpans.length, "one timeout step per timer not canceled").toBe(starts);
    }).pipe(Effect.scoped),
  check(30),
);
