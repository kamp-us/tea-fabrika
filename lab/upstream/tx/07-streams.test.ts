// Question 7: changes stream and outbox, in the same transaction as state writes.
import { it } from "@effect/vitest";
import { Effect, Fiber, Option, Stream, TxPubSub, TxQueue, TxRef, TxSubscriptionRef } from "effect";
import { expect } from "vitest";
import { writeSet } from "./durable.ts";
import { outside } from "./helpers.ts";

const drain = <A>(queue: TxQueue.TxQueue<A>) =>
  Effect.gen(function* () {
    const out: Array<A> = [];
    for (;;) {
      const next = yield* TxQueue.poll(queue);
      if (Option.isNone(next)) return out;
      out.push(next.value);
    }
  });

it.effect("7.1 changes: a subscriber gets a change if and only if the transaction that made it commits", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const status = yield* TxSubscriptionRef.make("idle");
      const balance = yield* TxRef.make(0);
      const sub = yield* TxSubscriptionRef.changes(status);
      expect(yield* drain(sub)).toEqual(["idle"]); // the current value comes first

      yield* Effect.exit(
        Effect.tx(
          Effect.gen(function* () {
            yield* TxRef.set(balance, 100);
            yield* TxSubscriptionRef.set(status, "paid");
            return yield* Effect.fail("declined");
          }),
        ),
      );
      expect(yield* drain(sub)).toEqual([]);
      expect(balance.value).toBe(0);

      let attempts = 0;
      yield* Effect.tx(
        Effect.gen(function* () {
          attempts++;
          const b = yield* TxRef.get(balance);
          if (attempts === 1) yield* outside(TxRef.set(balance, 1));
          yield* TxRef.set(balance, b + 100);
          yield* TxSubscriptionRef.set(status, "paid");
        }),
      );
      expect(attempts).toBe(2);
      expect(yield* drain(sub)).toEqual(["paid"]); // once, though the body ran twice
      expect(balance.value).toBe(101);
    }),
  ),
);

it.effect("7.2 changesStream reads the same thing as a Stream", () =>
  Effect.gen(function* () {
    const ref = yield* TxSubscriptionRef.make(0);
    const fiber = yield* Effect.forkChild(Stream.runCollect(Stream.take(TxSubscriptionRef.changesStream(ref), 3)));
    yield* Effect.yieldNow;
    yield* Effect.yieldNow;
    yield* Effect.tx(Effect.andThen(TxSubscriptionRef.set(ref, 1), TxSubscriptionRef.set(ref, 2)));
    expect(Array.from(yield* Fiber.join(fiber))).toEqual([0, 1, 2]);
  }),
);

it.effect("7.3 a change with no subscriber is gone: TxPubSub keeps nothing, so it is not an outbox", () =>
  Effect.scoped(
    Effect.gen(function* () {
      const hub = yield* TxPubSub.unbounded<string>();
      yield* TxPubSub.publish(hub, "early");
      const sub = yield* TxPubSub.subscribe(hub);
      yield* TxPubSub.publish(hub, "late");
      expect(yield* drain(sub)).toEqual(["late"]);
    }),
  ),
);

it.effect("7.4 outbox: a TxQueue offer is atomic with the state write", () =>
  Effect.gen(function* () {
    const outbox = yield* TxQueue.unbounded<string>();
    const orders = yield* TxRef.make(0);
    const place = (fail: boolean) =>
      Effect.tx(
        Effect.gen(function* () {
          const n = yield* TxRef.modify(orders, (k) => [k + 1, k + 1]);
          yield* TxQueue.offer(outbox, `email for order ${n}`);
          if (fail) return yield* Effect.fail("no stock");
        }),
      );
    yield* Effect.exit(place(true));
    expect([orders.value, yield* TxQueue.size(outbox)]).toEqual([0, 0]);
    yield* place(false);
    expect(yield* drain(outbox)).toEqual(["email for order 1"]);
  }),
);

it.effect("7.5 outbox drain: send inside the take transaction repeats the send; the choice is the usual one", () =>
  Effect.gen(function* () {
    const outbox = yield* TxQueue.unbounded<string>();
    const unrelated = yield* TxRef.make(0);
    yield* TxQueue.offer(outbox, "m1");
    const sent: Array<string> = [];
    let attempts = 0;
    // take, then send, in one transaction: a conflict on anything the body read repeats the send
    yield* Effect.tx(
      Effect.gen(function* () {
        attempts++;
        yield* TxRef.get(unrelated);
        const message = yield* TxQueue.take(outbox);
        sent.push(message);
        if (attempts === 1) yield* outside(TxRef.set(unrelated, 1));
      }),
    );
    expect(sent).toEqual(["m1", "m1"]); // at least once
    expect(yield* TxQueue.size(outbox)).toBe(0);
  }),
);

it.effect("7.6 a queued message shows in the write set as the whole queue chunk, with no key to save it under", () =>
  Effect.gen(function* () {
    const outbox = yield* TxQueue.unbounded<string>();
    const writes = yield* Effect.tx(Effect.andThen(TxQueue.offer(outbox, "m1"), writeSet));
    expect(writes.map((w) => w.ref)).toEqual([outbox.items.ref]);
  }),
);
