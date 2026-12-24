/** What is special to a step that is an `Effect.tx`: the branch nobody reached, waiting inside a step, stray writes, size. */
import { it } from "@effect/vitest";
import { Effect, Fiber, Latch, Schema, TxRef } from "effect";
import { expect } from "vitest";
import { Cell, Process, Program } from "../../contenders/tx/kernel/index.ts";
import { Notes, notes } from "../../contenders/tx/programs/Notes.ts";
import { Disk } from "../../contenders/tx/test/Disk.ts";

const Empty = Program.make("empty", { inputs: {} });
const a = Cell.make("a", { schema: Schema.Int, initial: 0 });
const spin = (times: number) => Effect.forEach(Array.from({ length: times }), () => Effect.yieldNow, { discard: true });

it.effect("the branch no test reached: one interrupt during the store write gets there, with no conflict", () =>
  Effect.gen(function* () {
    const disk = new Disk();
    const seen = yield* disk.life(
      Effect.gen(function* () {
        const p = yield* Process.open(Empty, "p");
        const storing = yield* Latch.make();
        const gate = yield* Latch.make();
        disk.duringSet = Effect.andThen(storing.open, gate.await);
        const fiber = yield* Effect.forkChild(p.transact(Cell.set(a, 1)));
        yield* storing.await;
        expect(fiber.pollUnsafe()).toBeUndefined(); // the write is still under way: the builder's T3 test has no such check
        const stop = yield* Effect.forkChild(Fiber.interrupt(fiber));
        yield* spin(3);
        disk.duringSet = Effect.void;
        yield* gate.open;
        yield* Fiber.join(stop);
        const exit = yield* Fiber.await(fiber);
        return { exit: exit._tag, a: yield* p.transact(Cell.get(a)), next: yield* Effect.map(p.transact(Cell.set(a, 2)), () => [...disk.data.keys()]) };
      }),
    );
    // A `Failure` whose writes are there: only the roll-forward does that. A plain commit answers `Success`.
    // State and disk agree, and the sender is told "interrupted" about a step that happened.
    expect(seen).toMatchObject({ value: { exit: "Failure", a: 1, next: ["p/log/0", "p/log/1"] } });
  }),
);

it.effect("the builder's own T3 test for that window: the write is over before its interrupt is sent", () =>
  Effect.gen(function* () {
    const disk = new Disk();
    const state = yield* disk.life(
      Effect.gen(function* () {
        // The same moves in the same order as `crash.test.ts`, "interrupted after the writes".
        const p = yield* Process.open(Empty, "p");
        const gate = yield* Latch.make();
        const inSet = yield* Latch.make();
        disk.duringSet = Effect.andThen(inSet.open, gate.await);
        const fiber = yield* Effect.forkChild(p.transact(Effect.andThen(gate.await, Cell.set(a, 1))));
        yield* gate.open;
        yield* inSet.await;
        yield* gate.close;
        yield* spin(5); // no interrupt at all, only time
        return fiber.pollUnsafe()?._tag ?? "still storing";
      }),
    );
    expect(state).toMatchObject({ value: "Success" }); // the gate was open, so the write never waited
  }),
);

it.effect("BREAKS: a step that waits for state with `Effect.txRetry` stops its process for good", () =>
  Effect.gen(function* () {
    // Without the `Effect.tx` here `txRetry` does not compile in a step. With it, as Undo wraps its own parts, it does.
    const take = Effect.tx(Effect.gen(function* () {
      const n = yield* Cell.get(a);
      if (n === 0) return yield* Effect.txRetry;
      yield* Cell.set(a, n - 1);
    }));
    const seen = yield* new Disk().life(
      Effect.gen(function* () {
        const p = yield* Process.open(Empty, "p");
        const taker = yield* Effect.forkChild(p.transact(take));
        yield* spin(5);
        const giver = yield* Effect.forkChild(p.transact(Cell.set(a, 1)));
        yield* spin(500);
        return [taker.pollUnsafe()?._tag ?? "waits", giver.pollUnsafe()?._tag ?? "waits"];
      }),
    );
    expect(seen).toMatchObject({ value: ["waits", "waits"] });
    // The same two on bare `Effect.tx`: the taker wakes. The lock is what takes this away.
    const ref = yield* TxRef.make(0);
    const taker = yield* Effect.forkChild(Effect.tx(Effect.flatMap(TxRef.get(ref), (n) => (n === 0 ? Effect.txRetry : TxRef.set(ref, n - 1)))));
    yield* spin(5);
    yield* TxRef.set(ref, 1);
    yield* Fiber.join(taker);
    expect(yield* TxRef.get(ref)).toBe(0);
  }),
);

it.effect("a kernel could catch a stray write: a ref whose `value` refuses what no step stored", () =>
  Effect.gen(function* () {
    // Not in the prototype. The kernel makes every cell's `TxRef`, and `value` is a plain public field that the commit
    // sets, so the kernel can make it an accessor. `allowed` stands for "the value the current step just stored".
    let value = 0;
    let allowed: unknown;
    const ref = Object.defineProperty(TxRef.makeUnsafe(0), "value", {
      get: () => value,
      set: (next) => {
        if (next !== allowed) throw new Error("this cell was written outside a step");
        value = next;
      },
    });
    allowed = 1;
    yield* TxRef.set(ref, 1);
    const stray = yield* Effect.exit(TxRef.set(ref, 2));
    expect(String(stray)).toContain("written outside a step"); // at the very line that made the mistake
    expect(yield* TxRef.get(ref)).toBe(1);
  }),
);

it("SIZE: the store grows with the cube of the number of saves, and Undo's history is why", async () => {
  const grow = async (saves: number) => {
    const disk = new Disk();
    await Effect.runPromise(
      disk.life(
        Effect.gen(function* () {
          const p = yield* Process.open(Notes, "n");
          for (let i = 0; i < saves; i++) yield* p.send("save", { text: `note number ${i} about readme.md` }, { id: `message-${i}` });
        }),
      ),
    );
    const last = JSON.parse(disk.data.get(`n/log/${saves - 1}`)!).cells;
    const size = (value: unknown) => JSON.stringify(value).length;
    return { log: [...disk.data.values()].reduce((sum, text) => sum + text.length, 0), past: size(last["notes/undo/past"]), notes: size(last[notes.name]) };
  };
  const [small, big] = [await grow(50), await grow(150)];
  const times = big.log / small.log;
  console.log(`50 saves: ${small.log} bytes, 150 saves: ${big.log} bytes, ${times.toFixed(1)} times as many; last record: notes ${big.notes}, undo history ${big.past}`);
  expect(times).toBeGreaterThan(22); // three times the saves: 27 is the cube, 9 the square
  expect(big.past).toBeGreaterThan(100 * big.notes);
});
