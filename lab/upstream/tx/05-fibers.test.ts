// Question 5: fibers forked in the body, and contention.
import { it } from "@effect/vitest";
import { Deferred, Effect, Fiber, TxRef } from "effect";
import { expect } from "vitest";
import { outside } from "./helpers.ts";

it.effect("5.1 a child forked in the body writes into the PARENT's journal: no commit of its own", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    let afterChild = -1;
    const exit = yield* Effect.exit(
      Effect.tx(
        Effect.gen(function* () {
          const child = yield* Effect.forkChild(TxRef.set(ref, 1));
          yield* Fiber.join(child);
          afterChild = ref.value; // the child's "own" transaction did not commit
          expect(yield* TxRef.get(ref)).toBe(1); // but the parent sees the write in its journal
          return yield* Effect.fail("parent fails");
        }),
      ),
    );
    expect(exit._tag).toBe("Failure");
    expect(afterChild).toBe(0);
    expect(ref.value).toBe(0); // rolled back with the parent
  }),
);

it.effect("5.2 a child left over from attempt 1 writes into attempt 2's journal, and that commits", () =>
  Effect.gen(function* () {
    const input = yield* TxRef.make("in-0");
    const out = yield* TxRef.make("unset");
    const go = yield* Deferred.make<void>();
    let attempts = 0;
    yield* Effect.tx(
      Effect.gen(function* () {
        attempts++;
        const seen = yield* TxRef.get(input);
        if (attempts === 1) {
          // a helper fiber that will record what THIS attempt saw
          yield* Effect.forkChild(Effect.andThen(Deferred.await(go), TxRef.set(out, `from attempt 1: ${seen}`)));
          yield* outside(TxRef.set(input, "in-1")); // forces a rerun
        } else {
          yield* Deferred.succeed(go, undefined);
          yield* Effect.yieldNow;
          yield* Effect.yieldNow;
        }
      }),
    );
    expect(attempts).toBe(2);
    // attempt 2 never wrote `out`; a stale value from the dead attempt was committed
    expect(out.value).toBe("from attempt 1: in-0");
  }),
);

it.effect("5.3 a child that outlives the transaction starts its own transactions afterwards", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const go = yield* Deferred.make<void>();
    const child = yield* Effect.tx(Effect.forkChild(Effect.andThen(Deferred.await(go), TxRef.set(ref, 42))));
    yield* Deferred.succeed(go, undefined);
    yield* Fiber.join(child);
    expect(ref.value).toBe(42);
  }),
);

it.effect("5.4 contention: 8 fibers x 25 increments, one yield in the body. Count the reruns", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const fibers = 8;
    const each = 25;
    const attemptsBy: Array<number> = Array.from({ length: fibers }, () => 0);
    const finished: Array<number> = [];
    yield* Effect.forEach(
      attemptsBy.map((_, i) => i),
      (i) =>
        Effect.gen(function* () {
          for (let n = 0; n < each; n++) {
            yield* Effect.tx(
              Effect.gen(function* () {
                attemptsBy[i]!++;
                const v = yield* TxRef.get(ref);
                yield* Effect.yieldNow;
                yield* TxRef.set(ref, v + 1);
              }),
            );
          }
          finished.push(i);
        }),
      { concurrency: "unbounded", discard: true },
    );
    const total = attemptsBy.reduce((a, b) => a + b, 0);
    console.log(`5.4 commits=${fibers * each} attempts=${total} per fiber=${attemptsBy.join(",")} finish order=${finished.join(",")}`);
    expect(ref.value).toBe(fibers * each); // correct
    expect(total).toBeGreaterThan(fibers * each * 2); // but most runs of the body are thrown away
  }),
);

it.live("5.5 starvation: a 5 ms body cannot commit while a 1 ms writer keeps committing", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const writes = 40;
    let slowAttempts = 0;
    let writerDoneAt = -1;
    let slowDoneAfterWrites = -1;
    const writer = yield* Effect.forkChild(
      Effect.gen(function* () {
        for (let i = 0; i < writes; i++) {
          yield* Effect.sleep("1 millis");
          yield* TxRef.update(ref, (n) => n + 1);
        }
        writerDoneAt = slowAttempts;
      }),
    );
    yield* Effect.tx(
      Effect.gen(function* () {
        slowAttempts++;
        const v = yield* TxRef.get(ref);
        yield* Effect.sleep("5 millis");
        yield* TxRef.set(ref, v + 1000);
      }),
    );
    slowDoneAfterWrites = ref.value - 1000;
    yield* Fiber.join(writer);
    console.log(`5.5 slow body attempts=${slowAttempts}, attempts while writer ran=${writerDoneAt}, writer commits before slow commit=${slowDoneAfterWrites}`);
    expect(slowDoneAfterWrites).toBe(writes); // it got in only after the writer stopped
    expect(slowAttempts).toBeGreaterThan(3);
  }),
);
