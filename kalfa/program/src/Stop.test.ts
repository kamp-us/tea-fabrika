// G1 to G3: how a process stops. A caller can stop it: the input stream ends, the stream's fiber is interrupted, or `Effect.timeout` runs out
// around the run. They run in memory on every pull request: the only journal is memory, the time limit runs on Effect's `TestClock`, and every stop is
// plain Effect.
import { expect, it } from "@effect/vitest";
import {
  Arbitrary,
  Cause,
  Context,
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

import { Journal, Process, Program, State, Tool } from "./index.ts";
import { memoryText } from "./internal/journal.ts";
import { labelled } from "./internal/Labelled.test-support.ts";
import { stopped } from "./laws/deferred.test-support.ts";
import { between, live, placeIn, tracing } from "./laws/support.test-support.ts";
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

const Step = Schema.TaggedStruct("step", { n: Schema.Int, last: Schema.Boolean });
const Count = State.make("count", { schema: Schema.Int, defaultValue: () => 0 });

it.effect("N2 scenario: no caller, init or output can finish a step by supplying Step", () =>
  Effect.gen(function* () {
    const fake = Effect.provideService(Process.finish, Program.Step, {
      id: Program.DeliveryId.make("fake"),
      metadata: {},
    });
    const init = Program.make("init").pipe(Program.init(() => fake));
    const output = Program.make("output").pipe(
      Program.inputs(Step, () => Effect.void),
      Program.outputs(Schema.Int, function* () {
        yield* fake;
        return 1;
      }),
    );
    const bare = Effect.provideContext(Process.finish, Context.makeUnsafe<Program.Step>(new Map()));
    for (const misuse of [
      bare,
      fake,
      Stream.empty.pipe(init(), Stream.runDrain),
      Stream.make(Step.make({ n: 1, last: false })).pipe(output(), Stream.runDrain),
    ]) {
      const exit = yield* Effect.exit(Effect.provide(misuse, Journal.layerMemory));
      expect(Exit.isFailure(exit) && Cause.hasDies(exit.cause)).toBe(true);
    }
  }),
);

it.effect.prop(
  "N3 property: finish keeps the entire last step, then takes no more input",
  {
    prefix: Arbitrary.array(between(1, 99), { maxLength: 4 }),
    final: between(1, 99),
    suffix: Arbitrary.array(between(1, 99), { minLength: 1, maxLength: 4 }),
  },
  ({ prefix, final, suffix }) =>
    Effect.gen(function* () {
      for (const outputs of [true, false]) {
        for (const twice of [true, false]) {
          const seen: number[] = [];
          const base = Program.make("ending").pipe(
            Program.inputs(Step, function* ({ n, last }) {
              seen.push(n);
              yield* Count.update((total) => total + n);
              if (last) {
                yield* Process.finish;
                if (twice) yield* Process.finish;
              }
              yield* Count.update((total) => total + n);
            }),
          );
          const shown = base.pipe(
            Program.outputs(Schema.Int, function* () {
              return yield* Count;
            }),
          );
          let total = 0;
          const expected = [...prefix, final].map((n, i) => ({
            _tag: "shown",
            answers: "step-" + i,
            value: (total += 2 * n),
          }));
          const mail = [...prefix, final, ...suffix].map((n, i) =>
            Program.deliver(Step.make({ n, last: i === prefix.length }), {
              id: Program.DeliveryId.make("step-" + i),
            }),
          );
          const blocked = yield* Deferred.make<void>();
          let pulls = 0;
          const input = Stream.fromEffectRepeat(
            Effect.suspend(() => {
              const next = mail[pulls++];
              return next === undefined || (twice && pulls > expected.length)
                ? Effect.andThen(Deferred.succeed(blocked, undefined), Effect.never)
                : Effect.succeed(next);
            }),
          );
          const run = (outputs ? labelled(shown)(input) : labelled(base)(input)).pipe(
            Stream.runCollect,
            Effect.provide(Journal.layerMemory),
          );
          const extra = Effect.andThen(Deferred.await(blocked), Effect.die("pulled after finish"));
          expect(yield* Effect.raceFirst(run, extra)).toEqual(outputs ? expected : []);
          expect(seen).toEqual([...prefix, final]);
          expect(pulls).toBe(expected.length);
        }
      }
    }),
  check(10),
);

it.effect.prop(
  "N4 property: a failed step drops the finish and writes and retains its failure",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const kind of ["typed", "die", "interrupt", "encode", "save"]) {
        const error = new Error(kind);
        const p = Program.make("failed").pipe(
          Program.inputs(Step, function* (m) {
            yield* Count.update((total) => total + m.n);
            if (!m.last) return;
            yield* Process.finish;
            switch (kind) {
              case "typed":
                return yield* Effect.fail(error);
              case "die":
                return yield* Effect.die(error);
              case "interrupt":
                return yield* Effect.interrupt;
              case "encode":
                yield* Count.set(0.5);
            }
          }),
          Program.outputs(Schema.Int, function* () {
            return yield* Count;
          }),
        );
        const opened = yield* placeIn(memoryText(), "journal/failure");
        const run = yield* live(p(), kind === "save" ? stopped(opened, "step_ok", false) : opened, [
          Step.make({ n, last: true }),
          Step.make({ n, last: false }),
        ]);
        if (kind === "typed") {
          expect(Exit.isSuccess(run.exit)).toBe(true);
          expect(run.heard.map(Cause.squash)).toEqual([error]);
          expect(run.outputs).toEqual([n]);
        } else {
          expect(run.outputs).toEqual([]);
          expect(Exit.isFailure(run.exit) && Cause.hasDies(run.exit.cause)).toBe(true);
          if (kind === "die" && Exit.isFailure(run.exit))
            expect(Cause.squash(run.exit.cause)).toBe(error);
          const retry = Program.make("failed").pipe(
            Program.inputs(Step, (m) => Count.update((total) => total + m.n)),
            Program.outputs(Schema.Int, function* () {
              return yield* Count;
            }),
          );
          expect((yield* live(retry(), opened, [Step.make({ n, last: false })])).outputs).toEqual([
            n,
            2 * n,
          ]);
        }
      }
    }),
  check(10),
);

it.effect.prop(
  "N7 property: ordinary input, a reply, a local failure or a timeout can be the last step",
  { n: between(1, 999) },
  ({ n }) =>
    Effect.gen(function* () {
      for (const source of ["input", "reply", "local", "timer"]) {
        for (const finish of [true, false]) {
          const seen: string[] = [];
          const replies = yield* Deferred.make<Tool.Token<"later", number, number>>();
          const later = Tool.deferred("later", {
            parameters: Schema.Int,
            success: Schema.Int,
            error: Schema.Int,
            execute: (i, _, token) =>
              source === "reply" && i === 0
                ? Effect.asVoid(Deferred.succeed(replies, token))
                : Effect.fail(i),
          });
          const p = Program.make("pending").pipe(
            Program.inputs(
              Schema.Union([Step, later.answer, Process.Timeout]),
              function* (message) {
                seen.push(message._tag);
                yield* Count.update((total) => total + n);
                if (message._tag === "step" && message.last) {
                  if (source !== "timer") yield* later(0);
                  if (source === "local") yield* later(1);
                  if (source === "reply") return;
                  yield* Process.startTimer(0);
                  yield* Process.startTimer(0);
                }
                if (message._tag === "tool_answer" && source === "reply")
                  yield* Process.startTimer(0);
                if (finish && seen.length === (source === "input" ? 1 : 2)) yield* Process.finish;
              },
            ),
            Program.outputs(Schema.Int, function* () {
              return yield* Count;
            }),
          );
          const input = Stream.make(Step.make({ n, last: true })).pipe(
            Stream.concat(
              source === "reply"
                ? Stream.fromEffect(
                    Effect.map(Deferred.await(replies), (token) => Tool.succeed(token, n)),
                  )
                : Stream.empty,
            ),
            Stream.concat(Stream.make(Step.make({ n, last: false }))),
          );
          const outputs = yield* input.pipe(
            p(),
            Stream.runCollect,
            Effect.provide(Journal.layerMemory),
          );
          const all = [
            "step",
            ...Array<string>(source === "timer" ? 0 : source === "local" ? 2 : 1).fill(
              "tool_answer",
            ),
            ...Array<string>(source === "reply" ? 1 : 2).fill("timeout"),
            "step",
          ];
          const want = finish ? all.slice(0, source === "input" ? 1 : 2) : all;
          expect(seen, source).toEqual(want);
          expect(outputs).toEqual(want.map((_, i) => (i + 1) * n));
        }
      }
    }),
  check(8),
);
