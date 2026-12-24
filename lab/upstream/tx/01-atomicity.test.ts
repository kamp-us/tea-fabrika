// Question 1: unit of atomicity and isolation, what the body may be, reruns.
import { it } from "@effect/vitest";
import { Deferred, Effect, Fiber, TxRef } from "effect";
import { expect } from "vitest";
import { outside } from "./helpers.ts";

it.live("1.1 the body is any Effect (promise, sleep, fork); nobody sees its writes before commit", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const inBody = yield* Deferred.make<void>();
    const go = yield* Deferred.make<void>();
    const fiber = yield* Effect.forkChild(
      Effect.tx(
        Effect.gen(function* () {
          yield* TxRef.set(ref, 1);
          yield* Effect.promise(() => new Promise((resolve) => setTimeout(resolve, 5)));
          yield* Effect.sleep("5 millis");
          const child = yield* Effect.forkChild(Effect.succeed(41));
          const n = yield* Fiber.join(child);
          yield* Deferred.succeed(inBody, undefined);
          yield* Deferred.await(go);
          return n + 1;
        }),
      ),
    );
    yield* Deferred.await(inBody);
    expect(ref.value).toBe(0);
    expect(yield* TxRef.get(ref)).toBe(0);
    yield* Deferred.succeed(go, undefined);
    expect(yield* Fiber.join(fiber)).toBe(42);
    expect(yield* TxRef.get(ref)).toBe(1);
  }),
);

it.effect("1.2 a conflict reruns the whole body, side effects and all, with no cap on reruns", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const out = yield* TxRef.make(-1);
    const conflicts = 50;
    let sideEffects = 0;
    const reasons = new Set<unknown>();
    let lastAttempt = 0;
    yield* Effect.tx(
      Effect.gen(function* () {
        const v = yield* TxRef.get(ref);
        sideEffects++; // stands for an email, an HTTP call, a model call
        const tx = yield* Effect.Transaction;
        lastAttempt = tx.attempt;
        reasons.add(tx.retryReason);
        if (tx.attempt <= conflicts) yield* outside(TxRef.update(ref, (n) => n + 1));
        yield* TxRef.set(out, v);
      }),
    );
    expect(lastAttempt).toBe(conflicts + 1);
    expect(sideEffects).toBe(conflicts + 1);
    expect([...reasons]).toEqual([undefined, "conflict"]);
    expect(yield* TxRef.get(out)).toBe(conflicts);
  }),
);

it.effect("1.3 no snapshot isolation inside the body: it can see a state that never existed, then reruns", () =>
  Effect.gen(function* () {
    // Invariant kept by every committed transaction: a + b === 0.
    const a = yield* TxRef.make(1);
    const b = yield* TxRef.make(-1);
    const sums: Array<number> = [];
    yield* Effect.tx(
      Effect.gen(function* () {
        const tx = yield* Effect.Transaction;
        const x = yield* TxRef.get(a);
        if (tx.attempt === 1) {
          yield* outside(Effect.tx(Effect.andThen(TxRef.set(a, 2), TxRef.set(b, -2))));
        }
        const y = yield* TxRef.get(b);
        sums.push(x + y); // a side effect here would act on the broken view
      }),
    );
    expect(sums).toEqual([-1, 0]);
  }),
);

it.effect("1.4 a blind write (set without get) still conflicts with a rival commit", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    let attempts = 0;
    yield* Effect.tx(
      Effect.gen(function* () {
        attempts++;
        yield* TxRef.set(ref, 5);
        if (attempts === 1) yield* outside(TxRef.set(ref, 9));
      }),
    );
    expect(attempts).toBe(2);
    expect(yield* TxRef.get(ref)).toBe(5);
  }),
);

it.effect("1.5 a body that FAILS on a stale read is rerun, not failed", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    let attempts = 0;
    const exit = yield* Effect.exit(
      Effect.tx(
        Effect.gen(function* () {
          attempts++;
          const v = yield* TxRef.get(ref);
          if (attempts === 1) yield* outside(TxRef.set(ref, 1));
          if (v === 0) return yield* Effect.fail("saw zero");
          return v;
        }),
      ),
    );
    expect(attempts).toBe(2);
    expect(exit._tag).toBe("Success");
  }),
);

it.effect("1.6 conflict is by version, not value: same-value write is no conflict, A-B-A is one", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const run = (rival: Effect.Effect<void>) => {
      let attempts = 0;
      return Effect.tx(
        Effect.gen(function* () {
          attempts++;
          yield* TxRef.get(ref);
          if (attempts === 1) yield* outside(rival);
          return attempts;
        }),
      );
    };
    expect(yield* run(TxRef.set(ref, 0))).toBe(1);
    expect(ref.version).toBe(0);
    expect(yield* run(Effect.andThen(TxRef.set(ref, 1), TxRef.set(ref, 0)))).toBe(2);
    expect(ref.version).toBe(2);
  }),
);

it.effect("1.7 each Tx operation outside Effect.tx is its own transaction: get then set loses updates", () =>
  Effect.gen(function* () {
    const bump = (ref: TxRef.TxRef<number>) =>
      Effect.gen(function* () {
        const v = yield* TxRef.get(ref);
        yield* Effect.yieldNow;
        yield* TxRef.set(ref, v + 1);
      });
    const loose = yield* TxRef.make(0);
    yield* Effect.all([bump(loose), bump(loose)], { concurrency: "unbounded" });
    expect(yield* TxRef.get(loose)).toBe(1);
    const tight = yield* TxRef.make(0);
    yield* Effect.all([Effect.tx(bump(tight)), Effect.tx(bump(tight))], { concurrency: "unbounded" });
    expect(yield* TxRef.get(tight)).toBe(2);
  }),
);
