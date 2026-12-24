import { it } from "@effect/vitest";
import { Effect, TxRef } from "effect";
import { expect } from "vitest";

it.effect("a failed transaction keeps none of its writes, and the journal is readable inside", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const seen: Array<unknown> = [];
    const exit = yield* Effect.exit(
      Effect.tx(
        Effect.gen(function* () {
          yield* TxRef.set(ref, 1);
          const tx = yield* Effect.Transaction;
          for (const [, entry] of tx.journal) seen.push([entry.value, entry.written]);
          return yield* Effect.fail("boom");
        }),
      ),
    );
    expect(exit._tag).toBe("Failure");
    expect(seen).toEqual([[1, true]]);
    expect(yield* TxRef.get(ref)).toBe(0);
  }),
);
