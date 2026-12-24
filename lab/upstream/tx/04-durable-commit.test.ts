// Question 4: write set, before-values, commit hooks, and "persist durably, then commit".
import { it } from "@effect/vitest";
import { Deferred, Effect, Fiber, Schema, TxRef } from "effect";
import { expect } from "vitest";
import {
  commitThenPersist,
  diskText,
  durableTx,
  makeDisk,
  makeStore,
  naiveTx,
  open,
  replay,
  writeSet,
  type Disk,
} from "./durable.ts";
import { outside, yields } from "./helpers.ts";

const memory = (...refs: Array<{ key: string; value: unknown }>) =>
  Object.fromEntries(refs.map((r) => [r.key, JSON.stringify(r.value)]));

it.effect("4.1 the body can read its full write set and each before-value just before commit", () =>
  Effect.gen(function* () {
    const a = yield* TxRef.make("a0");
    const b = yield* TxRef.make("b0");
    const onlyRead = yield* TxRef.make("r0");
    const sameValue = yield* TxRef.make("s0");
    const writes = yield* Effect.tx(
      Effect.gen(function* () {
        yield* TxRef.set(a, "a1");
        yield* TxRef.set(a, "a2");
        yield* TxRef.update(b, (s) => s + "+");
        yield* TxRef.get(onlyRead);
        yield* TxRef.set(sameValue, "s0");
        return yield* writeSet;
      }),
    );
    expect(writes.map((w) => [w.before, w.after, w.fresh])).toEqual([
      ["a0", "a2", true],
      ["b0", "b0+", true],
    ]);
    expect(writes.map((w) => w.ref)).toEqual([a, b]);
  }),
);

it("4.2 the Effect module exports nothing for transactions but tx, txRetry and Transaction", async () => {
  const Module = await import("effect/Effect");
  const names = Object.keys(Module).filter((k) => /^tx|transaction|commit|journal/i.test(k));
  expect(names.sort()).toEqual(["Transaction", "tx", "txRetry"]);
  expect(Object.keys(TxRef).sort()).toEqual(["get", "isTxRef", "make", "makeUnsafe", "modify", "set", "update"]);
});

// A world: x picks which of y or z a step writes. All three are durable.
const world = (disk: Disk) => ({
  x: open(disk, "x", Schema.Number, 0),
  y: open(disk, "y", Schema.Number, 0),
  z: open(disk, "z", Schema.Number, 0),
});
const step = (w: ReturnType<typeof world>) =>
  Effect.gen(function* () {
    if ((yield* TxRef.get(w.x)) === 0) yield* TxRef.set(w.y, 1);
    else yield* TxRef.set(w.z, 1);
  });

it.effect("4.3 naive (persist in the body): a conflict after the persist leaves a phantom write on disk", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const w = world(disk);
    let rivals = 0;
    disk.afterWrite = Effect.suspend(() => (rivals++ === 0 ? outside(TxRef.set(w.x, 5)) : Effect.void));
    yield* naiveTx(disk)(step(w));
    expect(disk.log).toEqual([{ y: "1" }, { z: "1" }]);
    expect([w.y.value, w.z.value]).toEqual([0, 1]); // memory never held y = 1
    expect(replay(disk)["y"]).toBe("1"); // the disk does
  }),
);

it.effect("4.4 naive: persist succeeds, then an interrupt lands: on disk, never in memory", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const w = world(disk);
    const onDisk = yield* Deferred.make<void>();
    const hold = yield* Deferred.make<void>();
    disk.afterWrite = Effect.andThen(Deferred.succeed(onDisk, undefined), Deferred.await(hold));
    const fiber = yield* Effect.forkChild(naiveTx(disk)(step(w)));
    yield* Deferred.await(onDisk);
    const killer = yield* Effect.forkChild(Fiber.interrupt(fiber));
    yield* yields(2);
    yield* Deferred.succeed(hold, undefined);
    yield* Fiber.join(killer);
    expect(disk.log).toEqual([{ y: "1" }]);
    expect(w.y.value).toBe(0);
  }),
);

it.effect("4.5 naive: a failed persist fails the transaction and nothing is committed (the one clean case)", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const w = world(disk);
    disk.failNext = true;
    const error = yield* Effect.flip(naiveTx(disk)(step(w)));
    expect(error).toBe("disk failed");
    expect([disk.log.length, w.y.value]).toEqual([0, 0]);
  }),
);

it.effect("4.6 commit then persist: a failed persist leaves memory ahead of disk, and others already saw it", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const w = world(disk);
    disk.failNext = true;
    const fiber = yield* Effect.forkChild(Effect.exit(commitThenPersist(disk)(step(w))));
    yield* Effect.yieldNow;
    const seenByOthers = yield* TxRef.get(w.y); // while the persist is still in flight
    const exit = yield* Fiber.join(fiber);
    expect(seenByOthers).toBe(1);
    expect(exit._tag).toBe("Failure");
    expect([w.y.value, disk.log.length]).toEqual([1, 0]);
  }),
);

it.effect("4.7 commit then persist: two commits can reach the disk in the other order, so replay is stale", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const w = world(disk);
    disk.latency = 6;
    const first = yield* Effect.forkChild(commitThenPersist(disk)(TxRef.set(w.x, 1)));
    yield* Effect.yieldNow;
    disk.latency = 1;
    yield* commitThenPersist(disk)(TxRef.set(w.x, 2));
    yield* Fiber.join(first);
    expect(w.x.value).toBe(2);
    expect(disk.log).toEqual([{ x: "2" }, { x: "1" }]);
    expect(replay(disk)["x"]).toBe("1");
  }),
);

// ---- Pattern B: lock, mask, persist as the body's last step -------------------------------

it.effect("4.8 pattern B under contention: 20 writers, one attempt each, disk replay equals memory", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const store = makeStore(disk);
    const w = world(disk);
    const attempts: Array<number> = [];
    yield* Effect.forEach(
      Array.from({ length: 20 }, (_, i) => i),
      () =>
        durableTx(store)(
          Effect.gen(function* () {
            attempts.push((yield* Effect.Transaction).attempt);
            const n = yield* TxRef.get(w.x);
            yield* Effect.yieldNow;
            yield* TxRef.set(w.x, n + 1);
          }),
        ),
      { concurrency: "unbounded", discard: true },
    );
    expect(w.x.value).toBe(20);
    expect(new Set(attempts)).toEqual(new Set([1]));
    expect(replay(disk)).toEqual(memory(w.x));
  }),
);

it.effect("4.9 pattern B: interrupt at every point of the step; disk and memory never part", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    disk.latency = 4;
    const store = makeStore(disk);
    const w = world(disk);
    let committed = 0;
    for (let k = 0; k < 24; k++) {
      const fiber = yield* Effect.forkChild(
        durableTx(store)(
          Effect.gen(function* () {
            const n = yield* TxRef.get(w.x);
            yield* yields(3);
            yield* TxRef.set(w.x, n + 1);
            yield* yields(3);
            yield* TxRef.set(w.y, n + 1);
          }),
        ),
      );
      yield* yields(k);
      yield* Fiber.interrupt(fiber);
      expect(w.x.value).toBe(w.y.value);
      if (w.x.value > 0) expect(replay(disk)).toEqual(memory(w.x, w.y));
      else expect(disk.log.length).toBe(0);
      committed = w.x.value;
    }
    // some of the 24 were cut before the persist and some after: both sides were exercised
    expect(committed).toBeGreaterThan(0);
    expect(committed).toBeLessThan(24);
  }),
);

it.effect("4.10 pattern B: a failed persist commits nothing, and the next step still works", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const store = makeStore(disk);
    const w = world(disk);
    disk.failNext = true;
    expect(yield* Effect.flip(durableTx(store)(step(w)))).toBe("disk failed");
    expect([w.y.value, disk.log.length]).toEqual([0, 0]);
    yield* durableTx(store)(step(w));
    expect(replay(disk)).toEqual(memory(w.y));
  }),
);

it.effect("4.11 pattern B BREAKS when any writer goes around the lock: the phantom is back", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    const store = makeStore(disk);
    const w = world(disk);
    let rivals = 0;
    // a plain TxRef.set on a durable ref, from code that does not know about the store
    disk.afterWrite = Effect.suspend(() => (rivals++ === 0 ? outside(TxRef.set(w.x, 5)) : Effect.void));
    yield* durableTx(store)(step(w));
    expect([w.x.value, w.y.value, w.z.value]).toEqual([5, 0, 1]);
    expect(replay(disk)).toEqual({ y: "1", z: "1" }); // y is a phantom, and x = 5 was never saved
  }),
);

// ---- The two Kalfa laws, on pattern B ------------------------------------------------------

const program = (disk: Disk, calls: { outsideWork: number }) => {
  const store = makeStore(disk);
  const cursor = open(disk, "cursor", Schema.Number, 0);
  const total = open(disk, "total", Schema.Number, 0);
  const answers = open(disk, "answers", Schema.Record(Schema.String, Schema.Number), {});
  /** outside work is done outside any transaction, then recorded once under a name */
  const once = (name: string, work: Effect.Effect<number>) =>
    Effect.gen(function* () {
      const known = (yield* TxRef.get(answers))[name];
      if (known !== undefined) return known;
      const answer = yield* work;
      return yield* durableTx(store)(
        TxRef.modify(answers, (all) => {
          const kept = all[name] ?? answer;
          return [kept, { ...all, [name]: kept }];
        }),
      );
    });
  const steps = [1, 2, 3, 4, 5].map((i) =>
    Effect.gen(function* () {
      const asked = yield* once(`ask-${i}`, Effect.sync(() => (calls.outsideWork++, i * 10)));
      yield* durableTx(store)(
        Effect.gen(function* () {
          if ((yield* TxRef.get(cursor)) !== i - 1) return;
          yield* TxRef.update(total, (t) => t * 2 + asked);
          yield* TxRef.set(cursor, i);
        }),
      );
    }),
  );
  return { steps, state: () => ({ cursor: cursor.value, total: total.value, answers: answers.value }) };
};

it.effect("4.12 law 1: stop after any step, restart from the disk text, and the run ends the same", () =>
  Effect.gen(function* () {
    const whole = program(makeDisk(), { outsideWork: 0 });
    yield* Effect.all(whole.steps, { discard: true });
    for (let stopAfter = 0; stopAfter <= 5; stopAfter++) {
      const calls = { outsideWork: 0 };
      const disk = makeDisk();
      yield* Effect.all(program(disk, calls).steps.slice(0, stopAfter), { discard: true });
      const text = diskText(disk); // the process ends here; only text survives
      const restarted = program(makeDisk(text), calls);
      yield* Effect.all(restarted.steps, { discard: true }); // replay runs every step again
      expect(restarted.state()).toEqual(whole.state());
      // law 2: replay ran the code again but did the outside work once per answer
      expect(calls.outsideWork).toBe(5);
    }
  }),
);

it.effect("4.13 law 2 has one window left: stop between the outside work and its record, and it runs twice", () =>
  Effect.gen(function* () {
    const calls = { outsideWork: 0 };
    const disk = makeDisk();
    disk.failNext = true; // the record of the first answer does not reach the disk
    const first = program(disk, calls);
    yield* Effect.exit(first.steps[0]!);
    const restarted = program(makeDisk(diskText(disk)), calls);
    yield* restarted.steps[0]!;
    expect(calls.outsideWork).toBe(2);
  }),
);
