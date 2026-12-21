import { expect, expectTypeOf, it } from "@effect/vitest";
import { Cause, Effect, Exit, Fiber, Schema } from "effect";
import { TestClock } from "effect/testing";

import { Program } from "./index.ts";
import { between, SEED } from "./laws/support.test-support.ts";

const check = { arbitrary: { runs: 10, seed: SEED } };
const away = { _tag: "BindingUnavailable", role: "changes" } as const;
type Answer = { readonly _tag: "ready"; readonly n: number } | { readonly _tag: "pending" };
const pending = (answer: Answer): answer is Extract<Answer, { _tag: "pending" }> =>
  answer._tag === "pending";

it("U1 type: retryWhile takes a provider's call and leaves no failure", () => {
  const call = (): Effect.Effect<Answer, typeof away> => Effect.fail(away);
  expectTypeOf(Program.retryWhile(call, pending)).toEqualTypeOf<
    Effect.Effect<Extract<Answer, { _tag: "ready" }>>
  >();
});

it.effect.prop(
  "U1 property: retryWhile asks again after each pending answer and each absent provider, gives the first ready answer once, and an interrupt ends the wait",
  { before: Schema.Array(Schema.Boolean).check(Schema.isMaxLength(6)), n: between(1, 999) },
  ({ before, n }) =>
    Effect.gen(function* () {
      let asked = 0;
      const request = (last: Effect.Effect<Answer, typeof away>) => () =>
        Effect.suspend((): Effect.Effect<Answer, typeof away> => {
          const missing = before[asked++];
          if (missing === undefined) return last;
          return missing ? Effect.fail(away) : Effect.succeed({ _tag: "pending" });
        });
      const run = yield* Effect.forkChild(
        Program.retryWhile(request(Effect.succeed({ _tag: "ready", n })), pending),
      );
      for (let i = 0; i < 40 && !run.pollUnsafe(); i++) yield* TestClock.adjust("5 seconds");
      expect(run.pollUnsafe()).toEqual(Exit.succeed({ _tag: "ready", n }));
      expect(asked).toBe(before.length + 1);
      const stuck = yield* Effect.forkChild(
        Program.retryWhile(request(Effect.fail(away)), pending),
      );
      yield* TestClock.adjust("1 minute");
      expect(stuck.pollUnsafe()).toBeUndefined();
      yield* Fiber.interrupt(stuck);
      const stopped = yield* Fiber.await(stuck);
      expect(Exit.isFailure(stopped) && Cause.hasInterruptsOnly(stopped.cause)).toBe(true);
    }),
  check,
);
