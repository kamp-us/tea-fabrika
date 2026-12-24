// Question 3: typed failure, defect, interrupt, and nested tx (no savepoint).
import { it } from "@effect/vitest";
import { Cause, Effect, Exit, TxRef } from "effect";
import { expect } from "vitest";

const kind = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isSuccess(exit)
    ? "success"
    : Cause.hasInterruptsOnly(exit.cause)
      ? "interrupt"
      : Cause.hasDies(exit.cause)
        ? "die"
        : "fail";

it.effect("3.1 fail, die and interrupt in a nested tx each roll back every write of the whole tx", () =>
  Effect.gen(function* () {
    const endings = {
      fail: Effect.fail("boom"),
      die: Effect.die("defect"),
      interrupt: Effect.interrupt,
    } as const;
    for (const [name, ending] of Object.entries(endings)) {
      const outer = yield* TxRef.make(0);
      const inner = yield* TxRef.make(0);
      const exit = yield* Effect.exit(
        Effect.tx(
          Effect.gen(function* () {
            yield* TxRef.set(outer, 1);
            yield* Effect.tx(Effect.andThen(TxRef.set(inner, 1), ending));
          }),
        ),
      );
      expect(kind(exit)).toBe(name);
      expect([outer.value, inner.value]).toEqual([0, 0]);
    }
  }),
);

it.effect("3.2 no savepoint: a nested tx that fails and is caught keeps its writes, and they commit", () =>
  Effect.gen(function* () {
    const a = yield* TxRef.make(0);
    const b = yield* TxRef.make(0);
    yield* Effect.tx(
      Effect.gen(function* () {
        yield* TxRef.set(a, 1);
        yield* Effect.tx(Effect.andThen(TxRef.set(b, 99), Effect.fail("inner"))).pipe(Effect.catch(() => Effect.void));
        // still inside the same journal: the failed inner write is visible
        expect(yield* TxRef.get(b)).toBe(99);
      }),
    );
    expect([a.value, b.value]).toEqual([1, 99]);
  }),
);

it.effect("3.3 a caught defect in a nested tx leaves its writes in place too", () =>
  Effect.gen(function* () {
    const b = yield* TxRef.make(0);
    yield* Effect.tx(
      Effect.tx(Effect.andThen(TxRef.set(b, 7), Effect.die("x"))).pipe(Effect.catchCause(() => Effect.void)),
    );
    expect(b.value).toBe(7);
  }),
);

it.effect("3.4 Effect.tx(Effect.result(body)) commits the writes of a body that failed", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const result = yield* Effect.tx(Effect.result(Effect.andThen(TxRef.set(ref, 1), Effect.fail("late"))));
    expect(result._tag).toBe("Failure");
    expect(ref.value).toBe(1);
  }),
);

/**
 * A userland savepoint. It works, but only by writing to the journal map, which the public
 * type calls ReadonlyMap with readonly entries (the mutable shape is `@internal`).
 */
const savepoint = <A, E, R>(body: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const tx = yield* Effect.Transaction;
    const journal = tx.journal as Map<TxRef.TxRef<unknown>, { version: number; value: unknown; written: boolean }>;
    const saved = new Map([...journal].map(([ref, entry]) => [ref, { ...entry }] as const));
    return yield* Effect.onError(body, () =>
      Effect.sync(() => {
        for (const [ref, entry] of journal) {
          const old = saved.get(ref);
          // keep the read (and its version) so a rival commit still conflicts; drop the write
          if (old) Object.assign(entry, { value: old.value, written: old.written });
          else Object.assign(entry, { value: ref.version === entry.version ? ref.value : entry.value, written: false });
        }
      }),
    );
  });

it.effect("3.5 a savepoint can be built in userland, by casting the journal to its internal mutable shape", () =>
  Effect.gen(function* () {
    const a = yield* TxRef.make(0);
    const b = yield* TxRef.make(0);
    const c = yield* TxRef.make(0);
    yield* Effect.tx(
      Effect.gen(function* () {
        yield* TxRef.set(a, 1);
        yield* savepoint(
          Effect.gen(function* () {
            yield* TxRef.set(a, 50);
            yield* TxRef.set(b, 50);
            return yield* Effect.fail("inner");
          }),
        ).pipe(Effect.catch(() => Effect.void));
        expect([yield* TxRef.get(a), yield* TxRef.get(b)]).toEqual([1, 0]);
        yield* TxRef.set(c, 1);
      }),
    );
    expect([a.value, b.value, c.value]).toEqual([1, 0, 1]);
  }),
);
