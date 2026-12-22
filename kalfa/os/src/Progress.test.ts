import { expect, it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit } from "effect";

import { progress } from "./Progress.test-support.ts";

/** What a watched draw fails with. */
const failed = <E>(work: Effect.Effect<void, E>) =>
  Effect.map(Effect.exit(work), (exit) =>
    Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "nothing",
  );

for (const [kind, hang] of [
  ["a wait", Effect.never],
  ["a wait nothing can stop", Effect.uninterruptible(Effect.callback<never>(() => {}))],
] as const)
  it.effect(`a hang in ${kind} says the step it is in, and smaller draws do not fail`, () =>
    Effect.gen(function* () {
      const { at, watch } = progress("X1", 300, 100);
      yield* watch(Effect.sync(() => at("quick")));
      const work = Effect.andThen(
        Effect.sync(() => at("stuck")),
        hang,
      );
      const told = yield* failed(watch(work));
      expect(told).toMatch(/X1 ran out of time in draw 2, 0\.\d s into: stuck\./u);
      expect(told).toMatch(/Draws before it: 0\.0 s\./u);
      expect(told).toMatch(/This draw: begin 0\.0 s, stuck 0\.\d s/u);
      expect(yield* failed(watch(Effect.fail("not run")))).toBe("nothing");
    }),
  );

it.effect("work that is out of time is told to stop", () =>
  Effect.gen(function* () {
    const { watch } = progress("X3", 300, 100);
    const stopped = yield* Deferred.make<void>();
    const work = Effect.onInterrupt(Effect.never, () => Deferred.succeed(stopped, undefined));
    expect(yield* failed(watch(work))).toContain("X3 ran out of time");
    yield* Deferred.await(stopped);
  }),
);

it.effect(
  "a draw that fails by itself keeps its own failure, also when the time runs out after it",
  () =>
    Effect.gen(function* () {
      const { watch } = progress("X2", 300, 100);
      expect(yield* failed(watch(Effect.fail("the count is wrong")))).toContain(
        "the count is wrong",
      );
      expect(yield* failed(watch(Effect.fail("another")))).toContain("another");
      expect(yield* failed(watch(Effect.void))).toBe("nothing");
      expect(yield* failed(watch(Effect.never))).toContain("the count is wrong");
    }),
);
