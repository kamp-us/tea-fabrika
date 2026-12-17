import { expect, it } from "@effect/vitest";
import { Effect, Schema } from "effect";

import { tracer } from "./index.ts";
import { make } from "./MemoryStore.ts";
import { suite } from "./StoreTest.ts";

suite("MemoryStore", { make: Effect.sync(make) });

it.effect.prop(
  "M1: memory stores are independent, and later ends do not change earlier reads",
  { name: Schema.String.check(Schema.isBetweenLength(1, 40)) },
  ({ name }) =>
    Effect.gen(function* () {
      const left = make();
      const right = make();
      const finish = (label: string, store: ReturnType<typeof make>["store"]) =>
        Effect.void.pipe(Effect.withSpan(`${name}.${label}`), Effect.withTracer(tracer(store)));
      yield* finish("first", left.store);
      const earlier = yield* left.read;
      expect(earlier.map((span) => span.name)).toEqual([`${name}.first`]);
      expect(yield* right.read).toEqual([]);
      yield* finish("other", right.store);
      yield* finish("later", left.store);
      expect(earlier.map((span) => span.name)).toEqual([`${name}.first`]);
      expect((yield* left.read).map((span) => span.name).toSorted()).toEqual([
        `${name}.first`,
        `${name}.later`,
      ]);
      expect((yield* right.read).map((span) => span.name)).toEqual([`${name}.other`]);
    }),
  { arbitrary: { runs: 200, seed: 2221 } },
);
