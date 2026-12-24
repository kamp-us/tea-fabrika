// Question 2: interruption before, during and after the body.
import { it } from "@effect/vitest";
import { Cause, Deferred, Effect, Exit, Fiber, TxRef } from "effect";
import { expect } from "vitest";
import { outside } from "./helpers.ts";

it.effect("2.1 interrupt before the body starts: the body never runs, nothing is written", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    let ran = false;
    const fiber = yield* Effect.forkChild(
      Effect.tx(
        Effect.gen(function* () {
          ran = true;
          yield* TxRef.set(ref, 1);
        }),
      ),
    );
    yield* Fiber.interrupt(fiber);
    expect(ran).toBe(false);
    expect(yield* TxRef.get(ref)).toBe(0);
  }),
);

it.effect("2.2 interrupt during the body: no ref is written; onExit and ensuring see the interrupt", () =>
  Effect.gen(function* () {
    const a = yield* TxRef.make(0);
    const b = yield* TxRef.make(0);
    const inBody = yield* Deferred.make<void>();
    const seen: Array<string> = [];
    const fiber = yield* Effect.forkChild(
      Effect.tx(
        Effect.gen(function* () {
          yield* TxRef.set(a, 1);
          yield* TxRef.set(b, 1);
          yield* Deferred.succeed(inBody, undefined);
          yield* Effect.never;
        }).pipe(
          Effect.onExit((exit) =>
            Effect.sync(() => {
              seen.push(Exit.isFailure(exit) && Cause.hasInterruptsOnly(exit.cause) ? "onExit:interrupt" : "onExit:other");
            }),
          ),
          Effect.ensuring(Effect.sync(() => seen.push("ensuring"))),
        ),
      ),
    );
    yield* Deferred.await(inBody);
    yield* Fiber.interrupt(fiber);
    expect(seen).toEqual(["onExit:interrupt", "ensuring"]);
    expect([a.value, b.value, a.version, b.version]).toEqual([0, 0, 0, 0]);
  }),
);

it.effect("2.3 interrupt that lands in an uninterruptible tail of the body: record what commits", () =>
  Effect.gen(function* () {
    const a = yield* TxRef.make(0);
    const b = yield* TxRef.make(0);
    const atTail = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const fiber = yield* Effect.forkChild(
      Effect.tx(
        Effect.gen(function* () {
          yield* TxRef.set(a, 1);
          yield* TxRef.set(b, 1);
          yield* Effect.uninterruptible(
            Effect.andThen(Deferred.succeed(atTail, undefined), Deferred.await(release)),
          );
        }),
      ),
    );
    yield* Deferred.await(atTail);
    const killer = yield* Effect.forkChild(Fiber.interrupt(fiber));
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    yield* Deferred.succeed(release, undefined);
    yield* Fiber.join(killer);
    const exit = yield* Fiber.await(fiber);
    // Whatever happens, it is all or nothing.
    expect(a.value).toBe(b.value);
    // Observed in 4.2.2: the body is cut at the first interruptible point after the tail,
    // so nothing commits. See REPORT.md, question 2.
    expect({ a: a.value, exit: exit._tag }).toEqual({ a: 0, exit: "Failure" });
  }),
);

it.effect("2.4 onExit inside the body reports Success for attempts that never commit", () =>
  Effect.gen(function* () {
    const ref = yield* TxRef.make(0);
    const exits: Array<string> = [];
    let attempts = 0;
    yield* Effect.tx(
      Effect.gen(function* () {
        attempts++;
        yield* TxRef.update(ref, (n) => n + 1);
        if (attempts === 1) yield* outside(TxRef.set(ref, 10));
      }).pipe(Effect.onExit((exit) => Effect.sync(() => exits.push(exit._tag)))),
    );
    expect(exits).toEqual(["Success", "Success"]);
    expect(yield* TxRef.get(ref)).toBe(11);
  }),
);

it.effect("2.5 interrupt while parked in txRetry: nothing written, no waiter left on the ref", () =>
  Effect.gen(function* () {
    const gate = yield* TxRef.make(false);
    const other = yield* TxRef.make(0);
    const fiber = yield* Effect.forkChild(
      Effect.tx(
        Effect.gen(function* () {
          yield* TxRef.set(other, 1);
          if (!(yield* TxRef.get(gate))) return yield* Effect.txRetry;
          return "through";
        }),
      ),
    );
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    expect(gate.pending.size).toBe(1);
    yield* Fiber.interrupt(fiber);
    expect(other.value).toBe(0);
    expect(gate.pending.size).toBe(0);
    expect(other.pending.size).toBe(0);
  }),
);

it.effect("2.6 a watcher that looks at every scheduler turn never sees a half-applied commit", () =>
  Effect.gen(function* () {
    const refs = Array.from({ length: 100 }, () => TxRef.makeUnsafe(0));
    let torn = 0;
    let looks = 0;
    const watcher = yield* Effect.forkChild(
      Effect.forever(
        Effect.andThen(
          Effect.sync(() => {
            looks++;
            if (new Set(refs.map((r) => r.value)).size !== 1) torn++;
          }),
          Effect.yieldNow,
        ),
      ),
    );
    for (let i = 1; i <= 200; i++) {
      yield* Effect.tx(
        Effect.forEach(refs, (r) => Effect.andThen(TxRef.set(r, i), Effect.yieldNow), { discard: true }),
      );
    }
    yield* Fiber.interrupt(watcher);
    expect(looks).toBeGreaterThan(1000);
    expect(torn).toBe(0);
  }),
);
