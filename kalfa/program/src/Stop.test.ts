// G1 to G3: how a process stops. It has no stop call of its own: the input stream ends, the stream's fiber is interrupted, or `Effect.timeout` runs out
// around the run. They run in memory on every pull request: the only journal is memory, the time limit runs on Effect's `TestClock`, and every stop is
// plain Effect.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Option,
  Schema,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { Journal } from "./index.ts";
import { tracing } from "./laws/support.test-support.ts";
import {
  beforeEnd,
  changes,
  draws,
  expected,
  holding,
  lastStep,
  launch,
  okSteps,
  SEED,
  stepsProgram,
  typedSteps,
  waitingStep,
} from "./Program.test-support.ts";

const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

// G1. Plant: end the run when the input ends without waiting for the last `dispatch`, and the last output is missing.
it.effect.prop(
  "G1 property: the gentle stop: when the input stream ends, the process ends after its last step: that step's output is the last element, every message was a step, and the run span has ended well",
  { draw: draws },
  ({ draw }) =>
    Effect.gen(function* () {
      const typed = typedSteps(draw);
      const messages = [...typed, lastStep(typed.length)];
      const want = expected("steps", messages);
      const made = tracing();
      const reads: Array<Array<number>> = [];

      const shown = yield* Stream.fromIterable(messages).pipe(
        Stream.tap(() => Effect.yieldNow),
        stepsProgram(reads)(),
        Stream.runCollect,
        Effect.provide(Journal.layerMemory),
        Effect.withTracer(made.tracer),
      );

      expect(shown.at(-1), "the last step's output is the last element").toEqual(
        want.outputs.at(-1),
      );
      expect(shown, "and every output before it is there").toEqual(want.outputs);
      expect(reads.length, "every message was a step").toBe(messages.length);

      const run = made.spans().find((span) => span.name === "program.run");

      expect(
        run?.exit !== undefined && Exit.isSuccess(run.exit),
        "the run span has ended, and ended well",
      ).toBe(true);
    }),
  check(100),
);

// G2. Plant: turn the run's interrupt into a defect, and (x) is red; report every failure the engine's sink hears, and (x) is red; save the step's buffer
// in an `Effect.onInterrupt` finalizer, and (x) is red; make the step cell uninterruptible, and (x) is red, the interrupt never returns.
it.effect.prop(
  "G2 property: the hard stop: a run forked in a scope whose step wrote and waits is interrupted with Fiber.interrupt: it returns with the step's own onInterrupt already run, the run's exit is interrupt-only with no defect, nothing of that step is saved, nothing more is emitted, and the reporter hears nothing",
  { draw: draws },
  ({ draw }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const prefix = beforeEnd(draw);
        const id = prefix.length;
        const messages = [...prefix, waitingStep(draw, id), lastStep(id + 1)];
        const want = expected("waits", messages);
        const hold = yield* holding;
        const run = yield* launch(hold, messages);

        yield* Deferred.await(hold.entered);
        yield* Fiber.interrupt(run.fiber);

        expect(
          hold.cut,
          "the interrupt returned with the waiting step's own onInterrupt run",
        ).toEqual([id]);

        const exit = yield* Fiber.await(run.fiber);

        expect(
          Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause),
          "the run's exit is interrupt-only, with no defect and no error",
        ).toBe(true);
        expect(run.outputs, "the steps before it are shown, and nothing more").toEqual(
          want.outputs,
        );
        expect(changes(run.saves()), "nothing of the waiting step is saved").toEqual(
          changes(want.models),
        );
        expect(run.reads, "no step after it runs").toEqual(want.reads);
        expect(run.heard(), "the reporter hears nothing").toEqual([]);
      }),
    ),
  check(100),
);

// G3. Plant: save the step's buffer in an `Effect.onInterrupt` finalizer, and (l) is red; make the step cell uninterruptible, and (l) is red, the limit
// waits on the step.
it.effect.prop(
  "G3 property: the time limit: the same run under Effect.timeout, after earlier steps ended well, fails with Cause.TimeoutError once the clock passes the limit; the earlier outputs and saves are kept, nothing of the waiting step is saved, and the reporter hears nothing",
  {
    draw: draws,
    limit: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3600 }))),
  },
  ({ draw, limit }) =>
    Effect.scoped(
      Effect.gen(function* () {
        const prefix = okSteps(draw);
        const id = prefix.length;
        const messages = [...prefix, waitingStep(draw, id), lastStep(id + 1)];
        const want = expected("waits", messages);
        const hold = yield* holding;
        const run = yield* launch(hold, messages, Duration.seconds(limit));

        yield* Deferred.await(hold.entered);
        yield* TestClock.adjust(Duration.seconds(limit + 1));

        const exit = yield* Fiber.await(run.fiber);

        expect(
          Exit.isFailure(exit) &&
            Option.exists(Cause.findErrorOption(exit.cause), Cause.isTimeoutError),
          "the run fails with Cause.TimeoutError",
        ).toBe(true);
        expect(hold.cut, "the waiting step was interrupted").toEqual([id]);
        expect(run.outputs, "the earlier steps' outputs are kept").toEqual(want.outputs);
        expect(
          changes(run.saves()),
          "the earlier saves are kept, and nothing of the waiting step",
        ).toEqual(changes(want.models));
        expect(run.heard(), "the reporter hears nothing").toEqual([]);
      }),
    ),
  check(100),
);
