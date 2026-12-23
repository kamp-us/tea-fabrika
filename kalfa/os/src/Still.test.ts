import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";
import { TestClock } from "effect/testing";

import { still } from "./Still.test-support.ts";

const steps = {
  turn: Effect.yieldNow,
  promise: Effect.promise(async () => {}),
  hash: Effect.promise(() => crypto.subtle.digest("SHA-256", new Uint8Array(1 << 20))),
  fork: Effect.asVoid(Effect.forkChild(Effect.yieldNow)),
};
const kinds = ["turn", "promise", "hash", "fork"] as const;
const chain = Arbitrary.schema(
  Schema.Array(Schema.Literals(kinds)).check(Schema.isMinLength(1), Schema.isMaxLength(12)),
);

// Plants: leave the hashes out, or stop at the first turn, and a chain is cut short; or move the clock.
it.effect.prop(
  "SL1 property: still ends once every fiber has done all it can at this time, whatever turns, promises and hashes that takes, and one that sleeps stays asleep",
  { one: chain, two: chain },
  ({ one, two }) =>
    Effect.gen(function* () {
      const done: string[] = [];
      const run = (names: readonly (typeof kinds)[number][], name: string) =>
        Effect.gen(function* () {
          for (const kind of names) yield* steps[kind];
          done.push(name + " asks");
          yield* Effect.sleep(1);
          done.push(name + " slept");
        });
      yield* Effect.forkChild(run(one, "a"));
      yield* Effect.forkChild(run(two, "b"));
      yield* still;
      expect(done.toSorted()).toEqual(["a asks", "b asks"]);
      yield* TestClock.adjust(1);
      yield* still;
      expect(done.toSorted()).toEqual(["a asks", "a slept", "b asks", "b slept"]);
    }),
  { arbitrary: { runs: runsFor({ fast: 30, full: 100 }) } },
);
