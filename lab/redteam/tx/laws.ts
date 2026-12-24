/**
 * One list of small scenarios. Each returns what it saw, beside what a sound model shows. They run against two
 * kernels: the prototype's (`tx.test.ts`) and the plain write buffer of this folder (`buffer/laws.test.ts`).
 *
 * A row that a kernel breaks is listed with the exact wrong answer it gives, so the suite is green while the wrong
 * answer is there. Run with `SHOW=1` to hold every row to the right answer and see the breaks as red tests.
 */
import { Effect, Fiber, Latch, Schema, type Scope, TxRef } from "effect";
import type { KeyValueStore } from "effect/persistence/KeyValueStore";
import { describe, expect, it } from "vitest";
import { Cell, Connection, Process, Program } from "../../contenders/tx/kernel/index.ts";
import * as Sequence from "../../contenders/tx/lib/Sequence.ts";
import * as Undo from "../../contenders/tx/lib/Undo.ts";
import { Disk } from "../../contenders/tx/test/Disk.ts";

export type Wrong = { readonly [law: string]: unknown };

const Empty = Program.make("empty", { inputs: {} });
type P = Process.Process<typeof Empty>;
const a = Cell.make("a", { schema: Schema.Int, initial: 0 });
const Said = Schema.TaggedStruct("said", { n: Schema.Int });
const Texts = Schema.Array(Schema.String);
const list = Cell.make("notes", { schema: Texts, initial: [] });
const listV2 = Cell.make("notes/v2", { schema: Texts, initial: [], from: [Cell.source(list, (old) => old)] });

const spin = (times: number) => Effect.forEach(Array.from({ length: times }), () => Effect.yieldNow, { discard: true });

/** One life of a process over the disk. A failure of the life itself is a failure of the test. */
const life = <A, E>(disk: Disk, body: (process: P) => Effect.Effect<A, E, KeyValueStore | Scope.Scope>, id = "p") =>
  Effect.flatMap(disk.life(Effect.flatMap(Process.open(Empty, id), body)), (exit) => exit as Effect.Effect<A, E>);
const add = (text: string) => (all: ReadonlyArray<string>) => [...all, text];

export const laws = (wrong: Wrong): void => {
  const law = (name: string, right: unknown, body: () => Effect.Effect<unknown, unknown>) =>
    it(name in wrong ? `BREAKS ${name}` : name, async () => {
      const seen = await Effect.runPromise(body() as Effect.Effect<unknown>);
      expect(seen).toEqual(name in wrong && process.env["SHOW"] === undefined ? wrong[name] : right);
    });

  describe("saved data moves to a new version", () => {
    law("a failed step after an upgrade loses nothing", ["one", "two", "three"], () =>
      Effect.gen(function* () {
        const disk = new Disk();
        yield* life(disk, (p) => p.transact(Cell.set(list, ["one", "two"])));
        yield* life(disk, (p) =>
          Effect.gen(function* () {
            // The first step of the new version reads the notes, then says no.
            yield* Effect.exit(p.transact(Effect.andThen(Cell.get(listV2), Effect.fail("not allowed"))));
            yield* p.transact(Cell.update(listV2, add("three")));
          }),
        );
        return yield* life(disk, (p) => p.transact(Cell.get(listV2)));
      }));

    law("an interrupted step after an upgrade loses nothing", ["one", "two", "three"], () =>
      Effect.gen(function* () {
        const disk = new Disk();
        yield* life(disk, (p) => p.transact(Cell.set(list, ["one", "two"])));
        yield* life(disk, (p) =>
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(p.transact(Effect.andThen(Cell.get(listV2), Effect.never)));
            yield* spin(5);
            yield* Fiber.interrupt(fiber);
            yield* p.transact(Cell.update(listV2, add("three")));
          }),
        );
        return yield* life(disk, (p) => p.transact(Cell.get(listV2)));
      }));

    law("undo of the first step after an upgrade takes back that step only", ["one", "two"], () =>
      Effect.gen(function* () {
        const disk = new Disk();
        const undo = Undo.make("undo");
        yield* life(disk, (p) => p.transact(Cell.set(list, ["one", "two"])));
        yield* life(disk, (p) => p.transact(undo.tracked(Cell.update(listV2, add("three")))));
        yield* life(disk, (p) => p.transact(undo.undo));
        return yield* life(disk, (p) => p.transact(Cell.get(listV2)));
      }));

    law("undo after an upgrade takes back a step made before it", ["one"], () =>
      Effect.gen(function* () {
        const disk = new Disk();
        const undo = Undo.make("undo");
        yield* life(disk, (p) => p.transact(undo.tracked(Cell.update(list, add("one")))));
        yield* life(disk, (p) => p.transact(undo.tracked(Cell.update(list, add("two")))));
        yield* life(disk, (p) => p.transact(Cell.get(listV2))); // the new version reads, and so moves the state
        yield* life(disk, (p) => p.transact(undo.undo));
        return yield* life(disk, (p) => p.transact(Cell.get(listV2)));
      }));

    law("code that still writes the old name and then reads the new one sees that write", ["one", "two"], () =>
      Effect.gen(function* () {
        const disk = new Disk();
        yield* life(disk, (p) => p.transact(Cell.set(list, ["one"])));
        return yield* life(disk, (p) =>
          Effect.andThen(p.transact(Cell.update(list, add("two"))), p.transact(Cell.get(listV2))),
        );
      }));

    law("a state per key can be renamed like any other", 7, () =>
      Effect.gen(function* () {
        const disk = new Disk();
        const renamed = Cell.make("b", { schema: Schema.Int, initial: 0, from: [Cell.source(a, (old) => old)] });
        yield* life(disk, (p) => p.transact(Cell.set(Cell.at(a, "readme.md"), 7)));
        return yield* life(disk, (p) => p.transact(Cell.get(Cell.at(renamed, "readme.md"))));
      }));
  });

  describe("a fiber that outlives its step", () => {
    law("a write by a fiber left over from a step is stored or refused, never memory only", "memory and disk agree", () =>
      Effect.gen(function* () {
        const disk = new Disk();
        const memory = yield* life(disk, (p) =>
          Effect.gen(function* () {
            // It compiles: the step's own type gives the fork the `Current` it needs.
            yield* p.transact(Effect.forkChild(Effect.andThen(spin(20), Cell.set(a, 7))));
            yield* spin(50);
            return yield* p.transact(Cell.get(a));
          }),
        );
        const stored = yield* life(disk, (p) => p.transact(Cell.get(a)));
        return memory === stored ? "memory and disk agree" : { memory, stored };
      }));

    law("a write that lands during the store call is stored or refused", "memory and disk agree", () =>
      Effect.gen(function* () {
        const disk = new Disk();
        disk.duringSet = spin(10);
        const memory = yield* life(disk, (p) =>
          Effect.gen(function* () {
            yield* p.transact(Effect.andThen(Cell.set(a, 1), Effect.forkChild(Effect.andThen(spin(5), Cell.set(a, 2)))));
            yield* spin(50);
            return yield* p.transact(Cell.get(a));
          }),
        );
        const stored = yield* life(disk, (p) => p.transact(Cell.get(a)));
        return memory === stored ? "memory and disk agree" : { memory, stored };
      }));

    law("an event said by a left-over fiber never costs a receiver a later event", [1, 2], () =>
      Effect.gen(function* () {
        const disk = new Disk();
        const heard = Cell.make("heard", { schema: Schema.Array(Schema.Int), initial: [] });
        const Hears = Program.make("hears", {
          inputs: { hear: Program.input(Schema.Struct({ n: Schema.Int }), ({ n }) => Cell.update(heard, (all) => [...all, n])) },
        });
        yield* life(disk, (from) =>
          Effect.gen(function* () {
            const to = yield* Process.open(Hears, "to");
            const wire = yield* Effect.forkChild(Connection.run({ from: from as any, event: "said", to, input: "hear" }));
            yield* from.transact(Process.say(Said, { n: 1 }));
            yield* from.transact(Effect.forkChild(Effect.andThen(spin(20), Process.say(Said, { n: 99 }))));
            yield* spin(100);
            // The connection stops, the sender says one more event, and then everything stops.
            yield* Fiber.interrupt(wire);
            yield* from.transact(Process.say(Said, { n: 2 }));
          }),
        );
        return yield* life(disk, (from) =>
          Effect.gen(function* () {
            const to = yield* Process.open(Hears, "to");
            yield* Effect.forkChild(Connection.run({ from: from as any, event: "said", to, input: "hear" }));
            yield* spin(100);
            return (yield* to.transact(Cell.get(heard))).filter((n) => n !== 99);
          }),
        );
      }));

    law("a worker started from a step can take steps of its own later", "Success", () =>
      Effect.gen(function* () {
        const disk = new Disk();
        return yield* life(disk, (p) =>
          Effect.gen(function* () {
            const worker = yield* p.transact(Effect.forkChild(Effect.andThen(spin(20), p.transact(Cell.set(a, 1)))));
            const exit = yield* Fiber.await(worker);
            return exit._tag === "Success" ? "Success" : /inside a transaction/.test(String(exit)) ? "dies: called inside a transaction" : String(exit);
          }),
        );
      }));
  });

  describe("volatile `TxRef`s a step touches", () => {
    law("an interrupted step never takes back what another fiber committed", "the other fiber's 100 is there", () =>
      Effect.gen(function* () {
        const disk = new Disk();
        const hits = yield* TxRef.make(0);
        yield* life(disk, (p) =>
          Effect.gen(function* () {
            const stored = yield* Latch.make();
            const gate = yield* Latch.make();
            disk.duringSet = Effect.andThen(stored.open, gate.await);
            const fiber = yield* Effect.forkChild(
              p.transact(Effect.andThen(TxRef.update(hits, (n) => n + 1), Cell.update(a, (n) => n + 1))),
            );
            yield* stored.await;
            yield* TxRef.set(hits, 100); // commits, while the step's record is being stored
            const stop = yield* Effect.forkChild(Fiber.interrupt(fiber));
            yield* spin(3);
            yield* gate.open;
            yield* Fiber.join(stop);
          }),
        );
        const now = yield* TxRef.get(hits);
        return now >= 100 ? "the other fiber's 100 is there" : { hits: now };
      }));

    law("a step that fails takes its writes to a volatile index back too", 0, () =>
      Effect.gen(function* () {
        const index = yield* TxRef.make(0);
        yield* life(new Disk(), (p) =>
          Effect.exit(p.transact(Effect.andThen(TxRef.set(index, 1), Effect.andThen(Cell.set(a, 1), Effect.fail("no"))))),
        );
        return yield* TxRef.get(index);
      }));

    /** `x + y` is 0 in every committed state. A step reads one, waits, and reads the other. */
    const sum = (crash: boolean) =>
      Effect.gen(function* () {
        const disk = new Disk();
        const x = yield* TxRef.make(0);
        const y = yield* TxRef.make(0);
        yield* disk.life(
          Effect.gen(function* () {
            const p = yield* Process.open(Empty, "p");
            if (crash) disk.killAt = { call: disk.calls + 2, when: "before" };
            const move = Effect.tx(Effect.andThen(TxRef.set(x, 5), TxRef.set(y, -5)));
            let moved = false;
            yield* p.transact(
              Effect.gen(function* () {
                const left = yield* TxRef.get(x);
                if (!moved) yield* Effect.promise(() => ((moved = true), Effect.runPromise(move)));
                const right = yield* TxRef.get(y);
                yield* Cell.set(a, left + right);
              }),
            );
          }),
        );
        return yield* life(disk, (p) => p.transact(Cell.get(a)));
      });
    law("a step never stores a sum of two refs that never was", 0, () => sum(false));
    law("nor when the process dies while the step runs again", 0, () => sum(true));

    law("a step that looks at another process's events asks its host once", 1, () =>
      Effect.gen(function* () {
        const disk = new Disk();
        let asked = 0;
        yield* life(disk, (p) =>
          Effect.gen(function* () {
            const other = yield* Process.open(Empty, "other");
            const otherSpeaks = Effect.promise(() => Effect.runPromise(other.transact(Process.say(Said, { n: 1 }))));
            yield* p.transact(
              Effect.gen(function* () {
                const before = (yield* other.events).length; // a public read, and it joins this step's read set
                const answer = yield* Effect.sync(() => ++asked);
                if (asked <= 3) yield* otherSpeaks; // the other process goes on with its work
                yield* Cell.set(a, before + answer);
              }),
            );
          }),
        );
        return asked;
      }));
  });

  describe("parts of a step", () => {
    law("a part that fails and is caught leaves nothing half done, or undo knows of it", 0, () =>
      Effect.gen(function* () {
        const undo = Undo.make("undo");
        const part = undo.tracked(Effect.andThen(Cell.set(a, 1), Effect.fail("no")));
        return yield* life(new Disk(), (p) =>
          Effect.gen(function* () {
            yield* p.transact(Effect.exit(part));
            yield* p.transact(undo.undo);
            return yield* p.transact(Cell.get(a));
          }),
        );
      }));

    law("one undo takes back one step, also when the step was made of two inputs", 0, () =>
      Effect.gen(function* () {
        const undo = Undo.make("undo");
        const input = undo.tracked(Cell.update(a, (n) => n + 1));
        return yield* life(new Disk(), (p) =>
          Effect.gen(function* () {
            yield* p.transact(Effect.andThen(input, input));
            yield* p.transact(undo.undo);
            return yield* p.transact(Cell.get(a));
          }),
        );
      }));

    law("undo of a step keeps what a later, untracked step wrote", ["synced"], () =>
      Effect.gen(function* () {
        const undo = Undo.make("undo");
        return yield* life(new Disk(), (p) =>
          Effect.gen(function* () {
            yield* p.transact(undo.tracked(Cell.update(list, add("typed"))));
            yield* p.transact(Cell.update(list, add("synced"))); // a background fiber of a library that knows no Undo
            yield* p.transact(undo.undo);
            return yield* p.transact(Cell.get(list));
          }),
        );
      }));
  });

  describe("names", () => {
    law("a state per key never meets another library's state", 1, () =>
      Effect.gen(function* () {
        const words = Cell.make("words", { schema: Schema.Int, initial: 0 }); // how often each word was seen
        const ids = Sequence.make("words"); // the ids of the words, named by the same program
        return yield* life(new Disk(), (p) =>
          Effect.gen(function* () {
            for (const word of ["go", "to", "the", "next", "next"]) yield* p.transact(Cell.update(Cell.at(words, word), (n) => n + 1));
            return yield* p.transact(ids.next);
          }),
        );
      }));

    law("a library cannot store a value the owner of the state cannot read", "refused or readable", () =>
      Effect.gen(function* () {
        const disk = new Disk();
        yield* life(disk, (p) => p.transact(Cell.set(a, 1)));
        yield* life(disk, (p) => Effect.exit(p.transact(Cell.restore("a", "not a number"))));
        const exit = yield* life(disk, (p) => Effect.exit(p.transact(Cell.get(a))));
        return exit._tag === "Success" ? "refused or readable" : "every later step that reads it dies";
      }));
  });

  describe("two of one thing", () => {
    law("a process opened twice keeps every step it confirmed", ["x", "y"], () =>
      Effect.gen(function* () {
        const disk = new Disk();
        yield* life(disk, (one) =>
          Effect.gen(function* () {
            const two = yield* Process.open(Empty, "p"); // refusing here would be right too
            yield* one.transact(Cell.update(list, add("x")));
            yield* two.transact(Cell.update(list, add("y")));
          }),
        );
        return yield* life(disk, (p) => p.transact(Cell.get(list)));
      }));

    const wired = (copies: number, events: ReadonlyArray<number>, poison?: number) =>
      Effect.gen(function* () {
        const heard = Cell.make("heard", { schema: Schema.Array(Schema.Int), initial: [] });
        const Hears = Program.make("hears", {
          inputs: {
            hear: Program.input(Schema.Struct({ n: Schema.Int }), ({ n }) =>
              n === poison ? Effect.fail("cannot handle this one") : Cell.update(heard, (all) => [...all, n]),
            ),
          },
        });
        const disk = new Disk();
        disk.duringSet = spin(1); // a store write takes at least one turn, as every real one does
        return yield* life(disk, (from) =>
          Effect.gen(function* () {
            const to = yield* Process.open(Hears, "to");
            for (let i = 0; i < copies; i++) {
              yield* Effect.forkChild(Connection.run({ from: from as any, event: "said", to, input: "hear" }));
            }
            for (const n of events) yield* from.transact(Process.say(Said, { n }));
            yield* spin(200);
            return yield* to.transact(Cell.get(heard));
          }),
        );
      });
    law("a connection started twice delivers once", [1, 2], () => wired(2, [1, 2]));
    law("one event the receiver cannot handle does not silence the connection", [1, 3], () => wired(1, [1, 2, 3], 2));
  });
};
