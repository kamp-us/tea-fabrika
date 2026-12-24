import { it } from "@effect/vitest";
import { Effect, Fiber, Latch, Schema, TxRef } from "effect";
import { describe, expect } from "vitest";
import { Cell, Process, Program } from "../kernel/index.ts";
import { ids, Notes, notes } from "../programs/Notes.ts";
import { Disk } from "./Disk.ts";

const a = Cell.make("a", { schema: Schema.Int, initial: 0 });
const b = Cell.make("b", { schema: Schema.Int, initial: 0 });
const Done = Schema.TaggedStruct("done", { n: Schema.Int });
const Empty = Program.make("empty", { inputs: {} });

/** What a process looks like from outside: its notes, its next id and its events. */
const look = (process: Process.Process<typeof Notes>) =>
  Effect.gen(function* () {
    const state = yield* process.transact(Effect.all({ notes: Cell.get(notes), next: Cell.get(ids.cell) }));
    const events = (yield* process.events).map((event: any) => event._tag);
    return { texts: state.notes.map((note) => note.text), ids: state.notes.map((note) => note.id), next: state.next, events };
  });

describe("T1 all or nothing", () => {
  it.effect("a step that writes two cells, says an event and then fails leaves nothing, in memory or on disk", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          const exit = yield* Effect.exit(
            process.transact(
              Effect.gen(function* () {
                yield* Cell.set(a, 1);
                yield* Cell.set(b, 2);
                yield* Process.say(Done, { n: 1 });
                return yield* Effect.fail("boom" as const);
              }),
            ),
          );
          return { exit: exit._tag, cells: yield* process.transact(Effect.all([Cell.get(a), Cell.get(b)])), events: yield* process.events };
        }),
      );
      expect(seen).toMatchObject({ _tag: "Success", value: { exit: "Failure", cells: [0, 0], events: [] } });
      expect([...disk.data.keys()]).toEqual([]);
      expect(disk.trace.filter((call) => call.startsWith("set"))).toEqual([]);
    }),
  );
});

describe("T2 crash at every storage call", () => {
  it.effect("the step is whole or absent, the input is not lost, the event is said once", () =>
    Effect.gen(function* () {
      const start = new Disk();
      yield* start.life(Effect.flatMap(Process.open(Notes, "n"), (process) => process.send("save", { text: "a" }, { id: "m0" })));
      const outcomes: Array<string> = [];
      let finished = false;
      for (let call = 1; !finished; call++) {
        for (const when of ["before", "after"] as const) {
          const disk = start.copy();
          // Life 1: the process dies at storage call number `call` while it handles m1.
          const died = yield* disk.life(
            Effect.flatMap(Process.open(Notes, "n"), (process) => process.send("save", { text: "b" }, { id: "m1" })),
            { call, when },
          );
          if (died._tag === "Success") {
            finished = true;
            break;
          }
          const at = `${when} ${disk.trace.at(-1)}`;
          // Life 2: what is there before anybody sends anything again.
          const woke = yield* disk.life(Effect.flatMap(Process.open(Notes, "n"), look));
          if (woke._tag !== "Success") throw new Error("could not restart");
          const applied = woke.value.texts.length === 2;
          expect(woke.value).toEqual(
            applied
              ? { texts: ["a", "b"], ids: [1, 2], next: 3, events: ["saved", "saved"] }
              : { texts: ["a"], ids: [1], next: 2, events: ["saved"] },
          );
          // Life 3: the sender got no answer, so it sends m1 again.
          const again = yield* disk.life(
            Effect.gen(function* () {
              const process = yield* Process.open(Notes, "n");
              yield* process.send("save", { text: "b" }, { id: "m1" });
              return yield* look(process);
            }),
          );
          expect(again).toMatchObject({ value: { texts: ["a", "b"], ids: [1, 2], next: 3, events: ["saved", "saved"] } });
          outcomes.push(`${at}: ${applied ? "whole" : "absent"}`);
        }
      }
      expect(outcomes).toEqual([
        "before get n/log/0: absent",
        "after get n/log/0: absent",
        "before get n/log/1: absent",
        "after get n/log/1: absent",
        "before set n/log/1: absent",
        "after set n/log/1: whole",
      ]);
    }),
  );

  for (const landed of [false, true]) {
    it.effect(`the store answers the write with an error (bytes ${landed ? "landed" : "did not land"}): the step is taken out and the process goes on`, () =>
      Effect.gen(function* () {
        const disk = new Disk();
        const seen = yield* disk.life(
          Effect.gen(function* () {
            const process = yield* Process.open(Notes, "n");
            disk.failAt = { call: disk.calls + 1, landed };
            const exit = yield* Effect.exit(process.send("save", { text: "a" }, { id: "m1" }));
            const after = yield* look(process);
            const bytes = [...disk.data.keys()];
            yield* process.send("save", { text: "a" }, { id: "m1" });
            return { exit: exit._tag, after, bytes, end: yield* look(process) };
          }),
        );
        expect(seen).toMatchObject({
          value: {
            exit: "Failure",
            after: { texts: [], next: 1, events: [] },
            bytes: [],
            end: { texts: ["a"], ids: [1], next: 2, events: ["saved"] },
          },
        });
        expect(disk.trace.filter((call) => !call.startsWith("get"))).toEqual(["set n/log/0", "remove n/log/0", "set n/log/0"]);
      }),
    );
  }

  it.effect("the write lands, its answer is an error, and taking it out fails too: the process stops, a restart finds the step whole", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Notes, "n");
          disk.failAt = { call: disk.calls + 1, landed: true };
          disk.killAt = { call: disk.calls + 2, when: "before" };
          const first = yield* Effect.exit(process.send("save", { text: "a" }, { id: "m1" }));
          disk.dead = false; // the disk is back, the process must still refuse
          const second = yield* Effect.exit(process.send("save", { text: "z" }));
          return [first._tag, String(second)];
        }),
      );
      expect(seen).toMatchObject({ value: ["Failure", expect.stringContaining("Broken")] });
      const woke = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Notes, "n");
          yield* process.send("save", { text: "a" }, { id: "m1" });
          return yield* look(process);
        }),
      );
      expect(woke).toMatchObject({ value: { texts: ["a"], ids: [1], next: 2, events: ["saved"] } });
    }),
  );
});

describe("T3 interruption", () => {
  const step = (gate: Latch.Latch, where: "before" | "between") =>
    Effect.gen(function* () {
      if (where === "before") yield* gate.await;
      yield* Cell.set(a, 1);
      if (where === "between") yield* gate.await;
      yield* Cell.set(b, 2);
      yield* Process.say(Done, { n: 1 });
    });

  for (const where of ["before", "between"] as const) {
    it.effect(`interrupted ${where} the writes: nothing of the step is kept, and the process goes on`, () =>
      Effect.gen(function* () {
        const disk = new Disk();
        const seen = yield* disk.life(
          Effect.gen(function* () {
            const process = yield* Process.open(Empty, "p");
            const gate = yield* Latch.make();
            const fiber = yield* Effect.forkChild(process.transact(step(gate, where)));
            yield* Effect.yieldNow;
            yield* Fiber.interrupt(fiber);
            const cells = yield* process.transact(Effect.all([Cell.get(a), Cell.get(b)]));
            return { cells, events: yield* process.events, bytes: [...disk.data.keys()] };
          }),
        );
        expect(seen).toMatchObject({ value: { cells: [0, 0], events: [], bytes: [] } });
      }),
    );
  }

  it.effect("interrupted after the writes, while the record is being stored: the step is whole in memory and on disk", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          const gate = yield* Latch.make();
          const inSet = yield* Latch.make();
          disk.duringSet = Effect.andThen(inSet.open, gate.await);
          const fiber = yield* Effect.forkChild(process.transact(step(gate, "before")));
          yield* gate.open; // let the body run to the store
          yield* inSet.await;
          yield* gate.close;
          const stop = yield* Effect.forkChild(Fiber.interrupt(fiber)); // arrives while the bytes are landed
          yield* Effect.yieldNow;
          disk.duringSet = Effect.void;
          yield* gate.open;
          yield* Fiber.join(stop);
          const exit = yield* Fiber.await(fiber);
          const cells = yield* process.transact(Effect.all([Cell.get(a), Cell.get(b)]));
          return { exit: exit._tag, cells, events: (yield* process.events).length };
        }),
      );
      const woke = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          return { cells: yield* process.transact(Effect.all([Cell.get(a), Cell.get(b)])), events: (yield* process.events).length };
        }),
      );
      // Memory in the first life and the store agree, whatever the fiber's own exit was.
      expect(seen).toMatchObject({ value: { cells: [1, 2], events: 1 } });
      expect(woke).toMatchObject({ value: { cells: [1, 2], events: 1 } });
      console.log("T3 exit of a step interrupted during the store write:", (seen as any).value.exit);
    }),
  );
});

describe("T6 the same message twice", () => {
  it.effect("one id is handled once, in one life and across a restart", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Notes, "n");
          yield* process.send("save", { text: "a" }, { id: "m1" });
          yield* process.send("save", { text: "a" }, { id: "m1" });
        }),
      );
      const woke = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Notes, "n");
          yield* process.send("save", { text: "a" }, { id: "m1" });
          return yield* look(process);
        }),
      );
      expect(woke).toMatchObject({ value: { texts: ["a"], ids: [1], events: ["saved"] } });
    }),
  );
});

describe("the body can run again after it stored its record", () => {
  it.effect("a volatile TxRef the step read changes during the store write: the body reruns, one record is kept", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          const volatile = yield* TxRef.make(10);
          let runs = 0;
          let hostCalls = 0;
          const inSet = yield* Latch.make();
          const gate = yield* Latch.make();
          let once = true;
          disk.duringSet = Effect.suspend(() => {
            if (!once) return Effect.void;
            once = false;
            return Effect.andThen(inSet.open, gate.await);
          });
          // Another fiber commits to the volatile ref while our bytes are landing.
          yield* Effect.forkChild(inSet.await.pipe(Effect.andThen(TxRef.set(volatile, 20)), Effect.andThen(gate.open)));
          yield* process.transact(
            Effect.gen(function* () {
              runs++;
              yield* Effect.sync(() => hostCalls++); // stands for a call to the outside world
              const seenValue = yield* TxRef.get(volatile);
              yield* Cell.set(a, seenValue);
              yield* Process.say(Done, { n: seenValue });
            }),
          );
          return { runs, hostCalls, a: yield* process.transact(Cell.get(a)), events: yield* process.events };
        }),
      );
      expect(seen).toMatchObject({ value: { runs: 2, hostCalls: 2, a: 20, events: [{ n: 20 }] } });
      expect(disk.trace.filter((call) => call.startsWith("set"))).toEqual(["set p/log/0", "set p/log/0"]);
      const woke = yield* disk.life(
        Effect.gen(function* () {
          const process = yield* Process.open(Empty, "p");
          return { a: yield* process.transact(Cell.get(a)), events: yield* process.events };
        }),
      );
      expect(woke).toMatchObject({ value: { a: 20, events: [{ n: 20 }] } });
    }),
  );
});

describe("the body reran after it stored a record, and then", () => {
  const setUp = (disk: Disk, second: "dies" | "fails") =>
    Effect.gen(function* () {
      const process = yield* Process.open(Empty, "p");
      const volatile = yield* TxRef.make(10);
      const inSet = yield* Latch.make();
      const gate = yield* Latch.make();
      let sets = 0;
      disk.duringSet = Effect.suspend(() => (++sets === 1 ? Effect.andThen(inSet.open, gate.await) : Effect.void));
      yield* Effect.forkChild(inSet.await.pipe(Effect.andThen(TxRef.set(volatile, 20)), Effect.andThen(gate.open)));
      if (second === "dies") disk.killAt = { call: disk.calls + 2, when: "before" };
      const exit = yield* Effect.exit(
        process.transact(
          Effect.gen(function* () {
            const seenValue = yield* TxRef.get(volatile);
            yield* Cell.set(a, seenValue);
            yield* Process.say(Done, { n: seenValue });
            if (second === "fails" && seenValue === 20) return yield* Effect.fail("no" as const);
          }),
        ),
      );
      return { exit: exit._tag, a: yield* Effect.exit(process.transact(Cell.get(a))), bytes: [...disk.data.keys()] };
    });
  const wake = (disk: Disk) =>
    disk.life(
      Effect.gen(function* () {
        const process = yield* Process.open(Empty, "p");
        return { a: yield* process.transact(Cell.get(a)), events: yield* process.events };
      }),
    );

  it.effect("the process dies before the second record lands: the first attempt's record is what a restart finds", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      yield* disk.life(setUp(disk, "dies"));
      // The first attempt read a volatile value (10) that no longer held when it would have committed.
      // After a crash nothing volatile is left, so the stored step is one the caller could have seen happen.
      expect(yield* wake(disk)).toMatchObject({ value: { a: 10, events: [{ n: 10 }] } });
    }),
  );

  it.effect("the second attempt fails: the first attempt's record is taken out of the store", () =>
    Effect.gen(function* () {
      const disk = new Disk();
      const seen = yield* disk.life(setUp(disk, "fails"));
      expect(seen).toMatchObject({ value: { exit: "Failure", a: { value: 0 }, bytes: [] } });
      expect(disk.trace.filter((call) => !call.startsWith("get"))).toEqual(["set p/log/0", "remove p/log/0"]);
      expect(yield* wake(disk)).toMatchObject({ value: { a: 0, events: [] } });
    }),
  );
});
