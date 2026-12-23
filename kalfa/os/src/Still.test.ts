import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Exit, Schema } from "effect";
import { TestClock } from "effect/testing";

import { closing, slowBy, still } from "./Still.test-support.ts";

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
  { one: chain, two: chain, late: Arbitrary.schema(Schema.Literals([0, 0, 3])) },
  ({ one, two, late }) =>
    Effect.gen(function* () {
      yield* slowBy(late);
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

// Plants: let the limit pass at once, and work that can end is dropped; never let it pass, and stuck work holds the close until the test's own limit.
it.effect.prop(
  "SL2 property: a closing host is done at once: work that can end does end first, stuck work is dropped as at the engine's limit, and the real clock is back after it, also when the close fails",
  { work: chain, stuck: Schema.Boolean, fails: Schema.Boolean },
  ({ work, stuck, fails }) =>
    Effect.gen(function* () {
      const clock = globalThis.setTimeout;
      const start = performance.now();
      const over = Effect.runPromise(
        Effect.gen(function* () {
          for (const kind of work) yield* steps[kind];
          if (stuck) return yield* Effect.never;
          return "ended";
        }),
      );
      // The engine's own wait: a real timer against the work.
      const close = Effect.promise(
        () =>
          new Promise<string>((done) => {
            setTimeout(() => done("dropped"), 5000);
            void over.then(done);
          }),
      );
      const exit = yield* Effect.exit(closing(fails ? Effect.flip(close) : close));
      const end = stuck ? "dropped" : "ended";
      expect(exit).toEqual(fails ? Exit.fail(end) : Exit.succeed(end));
      expect(performance.now() - start).toBeLessThan(4000);
      expect(globalThis.setTimeout).toBe(clock);
    }),
  { arbitrary: { runs: runsFor({ fast: 30, full: 100 }) } },
);
