import { it } from "@effect/vitest";
import { Effect, Fiber, Latch, Layer, Schema, TxRef } from "effect";
import { describe, expect } from "vitest";
import { Cell, Process, Program } from "../kernel/index.ts";
import { Notes, notes } from "../programs/Notes.ts";
import { Folder, Watch } from "../programs/Watch.ts";
import { Disk } from "./Disk.ts";

const Empty = Program.make("empty", { inputs: {} });
const beat = Cell.make("lib/beat", { schema: Schema.Int, initial: 0 });
const total = Cell.make("total", { schema: Schema.Int, initial: 0 });

describe("T4 concurrency", () => {
  it.effect("100 saves at once give 100 notes with 100 ids, and they are all on disk", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Notes, "n");
          yield* Effect.forEach(Array.from({ length: 100 }, (_, i) => i), (i) => process.send("save", { text: `t${i}` }), {
            concurrency: "unbounded",
          });
        }),
      );
      const woke = yield* disk.life(Effect.flatMap(Process.open(Notes, "n"), (process) => process.transact(Cell.get(notes))));
      if (woke._tag !== "Success") throw new Error("no restart");
      expect(woke.value.length).toBe(100);
      expect(new Set(woke.value.map((note) => note.id)).size).toBe(100);
      expect(new Set(woke.value.map((note) => note.text)).size).toBe(100);
    }),
  );

  it.effect("two processes of Notes do not share notes or ids", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const one = yield* Process.open(Notes, "n1");
          const two = yield* Process.open(Notes, "n2");
          yield* one.send("save", { text: "one" });
          yield* two.send("save", { text: "two" });
          return [yield* one.transact(Cell.get(notes)), yield* two.transact(Cell.get(notes))];
        }),
      );
      expect(seen).toMatchObject({ value: [[{ id: 1, text: "one" }], [{ id: 1, text: "two" }]] });
    }),
  );

  it.effect("a library's background fiber that writes through `transact` while steps run: nothing is lost", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      disk.duringSet = Effect.yieldNow; // make every store write a point where fibers interleave
      yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          const ticker = yield* Effect.forkChild(
            Effect.forEach(Array.from({ length: 50 }), () => process.transact(Cell.update(beat, (n) => n + 1)), { discard: true }),
          );
          yield* Effect.forEach(
            Array.from({ length: 50 }),
            () => process.transact(Effect.flatMap(Cell.get(beat), (seen) => Cell.update(total, (n) => n + 1 + 0 * seen))),
            { concurrency: 10, discard: true },
          );
          yield* Fiber.join(ticker);
        }),
      );
      const woke = yield* disk.life(
        Effect.flatMap(Process.open(Empty, "p"), (process) => process.transact(Effect.all([Cell.get(beat), Cell.get(total)]))),
      );
      expect(woke).toMatchObject({ value: [50, 50] });
    }),
  );

  it.effect("BREAKS: a durable cell written by a plain Effect.tx outside a step is in memory only", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          const ref = yield* process.transact(Cell.ref(beat));
          yield* Effect.tx(TxRef.set(ref, 7)); // legal Effect, compiles, no step
          return yield* process.transact(Cell.get(beat));
        }),
      );
      const woke = yield* disk.life(Effect.flatMap(Process.open(Empty, "p"), (process) => process.transact(Cell.get(beat))));
      expect(seen).toMatchObject({ value: 7 }); // every reader in this life sees it
      expect(woke).toMatchObject({ value: 0 }); // and it was never stored
    }),
  );

  it.effect("a step of one process cannot take a step of another process: it is refused, not half done", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const one = yield* Process.open(Empty, "one");
          const two = yield* Process.open(Empty, "two");
          const exit = yield* Effect.exit(one.transact(Effect.andThen(Cell.set(beat, 1), two.transact(Cell.set(beat, 2)))));
          return [String(exit), yield* one.transact(Cell.get(beat)), yield* two.transact(Cell.get(beat))];
        }),
      );
      expect(seen).toMatchObject({ value: [expect.stringContaining("inside a transaction"), 0, 0] });
    }),
  );
});

describe("T11 a slow step", () => {
  it.effect("while the host answers inside a step, the process takes no other input; other processes do", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const gate = yield* Latch.make();
      const slow = Layer.succeed(Folder)({ changes: Effect.as(gate.await, []) });
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const watch = yield* Process.open(Watch, "w");
          const other = yield* Process.open(Notes, "n");
          const first = yield* Effect.forkChild(watch.send("scan", {}));
          const second = yield* Effect.forkChild(watch.send("scan", {}));
          yield* Effect.yieldNow;
          yield* other.send("save", { text: "meanwhile" });
          const waiting = [first.pollUnsafe() === undefined, second.pollUnsafe() === undefined];
          yield* gate.open;
          yield* Fiber.join(first);
          yield* Fiber.join(second);
          return { waiting, said: (yield* watch.events).length, other: (yield* other.events).length };
        }).pipe(Effect.provide(slow)),
      );
      expect(seen).toMatchObject({ value: { waiting: [true, true], said: 2, other: 1 } });
    }),
  );
});

describe("T11 the other way: ask the host between steps", () => {
  it.effect("while Watch's own scan waits for the host, the process still takes inputs", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const gate = yield* Latch.make();
      let asked = 0;
      const slow = Layer.succeed(Folder)({ changes: Effect.suspend(() => (++asked === 1 ? Effect.as(gate.await, []) : Effect.succeed([]))) });
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const watch = yield* Process.open(Watch, "w");
          yield* Effect.yieldNow; // the background scan is now waiting for the host, outside any step
          yield* watch.send("scan", {});
          return { asked, said: (yield* watch.events).length };
        }).pipe(Effect.provide(slow)),
      );
      expect(seen).toMatchObject({ value: { asked: 2, said: 1 } });
    }),
  );
});

describe("T3 interruption during the call to the host", () => {
  it.effect("the step is dropped whole, the host call is interrupted, and the process takes the next input", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const gate = yield* Latch.make();
      let interrupted = 0;
      const slow = Layer.succeed(Folder)({ changes: Effect.as(gate.await, []).pipe(Effect.onInterrupt(() => Effect.sync(() => interrupted++))) });
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const watch = yield* Process.open(Watch, "w");
          const fiber = yield* Effect.forkChild(watch.send("scan", {}, { id: "s1" }));
          yield* Effect.yieldNow;
          yield* Fiber.interrupt(fiber);
          const bytes = [...disk.data.keys()].filter((key) => !key.includes("log/0")); // log/0 is the background scan
          yield* gate.open;
          yield* watch.send("scan", {}, { id: "s1" }); // the same id again: it was never handled, so it runs
          return { bytes, said: (yield* watch.events).filter((event: any) => event._tag === "scanned").length };
        }).pipe(Effect.provide(slow)),
      );
      expect(seen).toMatchObject({ value: { bytes: [], said: 1 } });
      expect(interrupted).toBeGreaterThanOrEqual(1);
    }),
  );
});
