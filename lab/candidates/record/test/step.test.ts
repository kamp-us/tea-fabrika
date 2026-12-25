/** The step: whole or absent, never waiting, one writer at a time, and safe with several live copies. */
import { it } from "@effect/vitest";
import { Effect, Fiber, Schema, Semaphore } from "effect";
import { expect } from "vitest";
import * as Sequence from "../lib/Sequence.ts";
import { Notes, NotesImpl } from "../programs/Notes.ts";
import { Process, Program } from "../program/index.ts";
import { Journal, State, Step, Store } from "../state/index.ts";
import { life, makeStore, once, quiet, turn } from "./kit.ts";

const a = State.make("a", { schema: Schema.Int, defaultValue: () => 0 });
const b = State.make("b", { schema: Schema.Int, defaultValue: () => 0 });
class Did extends Schema.TaggedClass<Did>()("did", {}) {}
class No extends Schema.TaggedError<No>()("No", {}) {}
const both = Effect.andThen(State.set(a, 1), State.set(b, 1));
const One = Program.make("one", { inputs: { go: {} }, events: [Did], error: No });
type Body = Program.Handlers<typeof One, typeof a | typeof b>["go"];
/** A process with one input that does what the test says. */
const one = (go: Body) => Process.make(Program.implement(One, { uses: [a, b], handlers: { go } }), { id: "one" });
const values = (process: Process.Process<typeof One, any>) => process.query(Effect.all([State.get(a), State.get(b)]));
const failure = (exit: { readonly _tag: string }) => String((exit as any).cause ?? "none");

it.effect("T1: a step that writes two states, has an event in hand and then fails leaves nothing", () =>
  Effect.gen(function* () {
    for (const end of [Effect.fail(new No()), Effect.die("bug"), Effect.interrupt] as ReadonlyArray<Effect.Effect<never, No>>) {
      const disk = new Store.Disk();
      yield* life(disk, Effect.gen(function* () {
        const process = yield* one(() => Effect.andThen(both, Effect.as(end, new Did())));
        expect((yield* Effect.exit(process.send("go", {}, { id: "m" })))._tag).toBe("Failure");
        expect(yield* values(process)).toEqual([0, 0]);
        expect(disk.records.size).toBe(0);
      }));
    }
  }));

it.effect("T1, tx, service: a part that fails and is caught, or tried again, leaves none of its writes", () =>
  Effect.gen(function* () {
    let tries = 0;
    const part = Step.attempt(Effect.andThen(State.update(a, (n) => n + 1), Effect.suspend(() => (++tries < 3 ? Effect.fail("not yet") : Effect.void))));
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const process = yield* one(() => Effect.as(Effect.orDie(Effect.retry(part, { times: 5 })), new Did()));
      yield* process.send("go", {});
      expect([tries, yield* values(process)]).toEqual([3, [1, 0]]);
    }));
  }));

it.effect("I-l, service, atom: a value changed in place leaks nothing, in a failed step or a kept one", () =>
  Effect.gen(function* () {
    const list = State.make("list", { schema: Schema.mutable(Schema.Array(Schema.Int)), defaultValue: () => [] });
    const doc = State.make("doc", { schema: Schema.Json, defaultValue: () => ({}) });
    const disk = new Store.Disk();
    const read = Effect.all([State.get(list), State.get(doc)]);
    const seen = yield* life(disk, Effect.gen(function* () {
      const journal = yield* Journal.open("j", { states: [list, doc] });
      yield* journal.step(Effect.andThen(State.set(list, [1]), State.set(doc, { n: 1 })));
      yield* Effect.exit(journal.step(Effect.andThen(Effect.map(State.get(list), (all) => all.push(2)), Effect.fail("no"))));
      yield* journal.step(Effect.map(State.get(list), (all) => void all.push(3)));
      // Open JSON is shared, so it is frozen: a change in place is an error, not a silent one.
      const exit = yield* Effect.exit(journal.step(Effect.map(State.get(doc), (json) => void ((json as any).n = 2))));
      expect(failure(exit)).toContain("read only");
      const mine = { n: 5 };
      yield* journal.step(State.set(doc, mine));
      expect(() => { mine.n = 6; }).toThrow();
      return yield* journal.query(read);
    }));
    expect(seen).toEqual([[1], { n: 5 }]);
    expect(yield* life(disk, Effect.flatMap(Journal.open("j", { states: [list, doc] }), (journal) => journal.query(read)))).toEqual(seen);
  }));

it.effect("atom T1: a value the schema refuses fails the whole step, and an input it refuses is a typed error", () =>
  Effect.gen(function* () {
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const process = yield* one(() => Effect.andThen(State.set(b, 1), Effect.as(State.set(a, 0.5), new Did())));
      expect(failure(yield* Effect.exit(process.send("go", {})))).toContain('the new value of "a" does not fit its schema');
      expect(yield* values(process)).toEqual([0, 0]);
      const notes = yield* Process.make(NotesImpl, { id: "n" });
      expect(yield* Effect.flip(notes.send("save", { text: "" }))).toMatchObject({ _tag: "InvalidInput", input: "save" });
    }));
  }));

it.effect("T3: a send that is interrupted before, during or after its append is whole or absent, and memory agrees with the disk", () =>
  Effect.gen(function* () {
    let kept = 0;
    for (let stop = 0; stop < 24; stop++) {
      const disk = new Store.Disk();
      const seen = yield* life(disk, Effect.gen(function* () {
        const process = yield* one(() => Effect.as(both, new Did()));
        const fiber = yield* Effect.forkChild(process.send("go", {}, { id: "m" }));
        for (let n = 0; n < stop; n++) yield* stop % 2 === 0 ? turn : Effect.yieldNow;
        yield* Fiber.interrupt(fiber);
        return yield* values(process);
      }), { slow: 4 });
      const after = yield* life(disk, Effect.flatMap(one(() => Effect.succeed([])), values));
      expect(after).toEqual(seen);
      expect([[0, 0], [1, 1]]).toContainEqual(after);
      kept += after[0]!;
    }
    expect(kept).toBeGreaterThan(3);
    expect(kept).toBeLessThan(21);
  }));

it.effect("a step never waits: a promise, a sleep, a held lock and a stuck fiber are refused by name, at once", () =>
  Effect.gen(function* () {
    const lock = yield* Semaphore.make(1);
    const waits: Record<string, Effect.Effect<unknown>> = {
      promise: Effect.promise(() => Promise.resolve(1)),
      sleep: Effect.sleep("1 minute"),
      never: Effect.never,
      lock: lock.withPermit(Effect.void),
      fiber: Effect.flatMap(Effect.forkChild(Effect.never), Fiber.join),
    };
    yield* lock.withPermit(life(new Store.Disk(), Effect.gen(function* () {
      for (const [name, wait] of Object.entries(waits)) {
        const process = yield* one(() => Effect.andThen(both, Effect.as(wait, new Did())));
        expect([name, failure(yield* Effect.exit(process.send("go", {})))]).toEqual([name, expect.stringContaining('"go" tried to wait')]);
        expect(yield* values(process)).toEqual([0, 0]);
      }
    })));
  }));

it.effect("I-k, F8, tx finding 2: a fiber that outlives its step is told that the step is over", () =>
  Effect.gen(function* () {
    const outcomes: Array<string> = [];
    const disk = new Store.Disk();
    yield* life(disk, Effect.gen(function* () {
      const process = yield* one(() => Effect.as(Effect.forkDetach(turn.pipe(Effect.andThen(State.set(a, 7)), Effect.exit, Effect.map((exit) => void outcomes.push(failure(exit))))), new Did()));
      yield* process.send("go", {});
      yield* quiet;
      expect(yield* values(process)).toEqual([0, 0]);
    }));
    expect(outcomes).toEqual([expect.stringContaining("this step is over")]);
  }));

it.effect("P7, F7, ideal change 5: a handler that sends to its own process, or to another, is refused and nothing is kept", () =>
  Effect.gen(function* () {
    yield* life(new Store.Disk(), Effect.gen(function* () {
      const notes = yield* Process.make(NotesImpl, { id: "notes" });
      const process: Process.Process<typeof One, any> = yield* one(() => Effect.as(Effect.orDie(notes.send("save", { text: "x" })), new Did()));
      expect(failure(yield* Effect.exit(process.send("go", {})))).toContain("cannot take another process along");
      expect(yield* notes.send("find", { text: "" })).toMatchObject([{ notes: [] }]);
      const selfish: Process.Process<typeof One, any> = yield* one(() => Effect.as(Effect.orDie(Effect.suspend(() => selfish.send("go", {}))), new Did()));
      expect(failure(yield* Effect.exit(selfish.send("go", {})))).toContain("cannot take another process along");
    }));
  }));

it.effect("F10, finding 5: a step that changed nothing, said nothing and has no id leaves no record", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    yield* life(disk, Effect.gen(function* () {
      const process = yield* one(() => Effect.as(State.set(a, 1), []));
      for (let n = 0; n < 5; n++) yield* process.send("go", {});
    }));
    expect(disk.records.get("one")!.texts.length).toBe(1);
  }));

it.effect("T4: a hundred saves at once are a hundred ids", () =>
  life(new Store.Disk(), Effect.gen(function* () {
    const notes = yield* Process.make(NotesImpl, { id: "n" });
    const said = yield* Effect.forEach(Array.from({ length: 100 }), (_, n) => notes.send("save", { text: `${n}` }), { concurrency: "unbounded" });
    expect(new Set(said.map(([saved]) => (saved as any).note.id)).size).toBe(100);
  }), { slow: 1 }));

it.effect("C-k, tx finding 4, atom `copies`: three live copies on one store, drawn steps, repeats and stops: nothing lost, doubled or out of step", () =>
  Effect.gen(function* () {
    const ids = Sequence.make("ids");
    const log = State.make("log", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    for (let seed = 1; seed <= 60; seed++) {
      let r = seed;
      const next = (n: number) => (r = (r * 48271) % 2147483647) % n;
      const disk = new Store.Disk();
      const open = Journal.open("j", { states: [ids, log], settings: { snapshotEvery: 7, remember: 5 } });
      const add = (name: string) => Effect.gen(function* () {
        const id = yield* Sequence.next(ids);
        yield* State.update(log, (all) => [...all, `${id}:${name}`]);
        return id;
      });
      const store = Effect.provideService(open, Store.Store, makeStore(disk, { slow: seed % 2 }));
      const copies = [yield* store, yield* store, yield* store];
      const work = Array.from({ length: 30 }, (_, n) => {
        const name = `m${next(4) === 0 ? next(30) : n}`; // some names come twice, at any two copies
        const send = copies[next(3)]!.once(name, Schema.Int, add(name));
        return Effect.map(send, (id) => [name, id] as const);
      });
      const answers = yield* Effect.all(work, { concurrency: 5 });
      const final = yield* Effect.flatMap(store, (journal) => journal.query(State.get(log)));
      expect(final).toEqual(final.map((line, at) => `${at + 1}:${line.split(":")[1]}`));
      expect(new Set(final.map((line) => line.split(":")[1])).size).toBe(final.length);
      for (const [name, id] of answers) expect(final).toContain(`${id}:${name}`);
      for (const copy of copies) expect(yield* copy.query(State.get(log))).toEqual(final);
    }
  }));

it.effect("the store is away, or its answer is lost: the caller is told, the same id again is one step, and memory is right", () =>
  Effect.gen(function* () {
    for (const weather of [{ refuse: once() }, { loseAnswer: once() }]) {
      const disk = new Store.Disk();
      yield* life(disk, Effect.gen(function* () {
        const notes: Process.Process<typeof Notes, any> = yield* Process.make(NotesImpl, { id: "n" });
        expect(yield* Effect.flip(notes.send("save", { text: "tea" }, { id: "m" }))).toMatchObject({ _tag: "StoreError" });
        expect(yield* notes.send("save", { text: "tea" }, { id: "m" })).toMatchObject([{ note: { id: 1 } }]);
        expect(yield* notes.send("find", { text: "" })).toMatchObject([{ notes: [{ id: 1 }] }]);
      }), weather);
      expect(disk.records.get("n")!.texts.length).toBe(2);
    }
  }));

it.effect("a repeat gets the first answer, also when the handler would fail now, and over a restart", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    let broken = false;
    const go = one(() => (broken ? Effect.fail(new No()) : Effect.as(both, new Did())));
    yield* life(disk, Effect.flatMap(go, (process) => process.send("go", {}, { id: "m" })));
    broken = true;
    yield* life(disk, Effect.gen(function* () {
      const process = yield* go;
      expect(yield* process.send("go", {}, { id: "m" })).toMatchObject([{ _tag: "did" }]);
      expect(yield* Effect.flip(process.send("go", {}, { id: "m2" }))).toMatchObject({ _tag: "No" });
      // A step that failed was not kept, so its id is free and the message can be sent again.
      broken = false;
      expect(yield* process.send("go", {}, { id: "m2" })).toMatchObject([{ _tag: "did" }]);
    }));
  }));

it.effect("the sync test: a journal folded from its records, or from a snapshot and the rest, is the one in memory", () =>
  Effect.gen(function* () {
    const keyed = State.family("keyed", { schema: Schema.Int });
    for (let seed = 1; seed <= 40; seed++) {
      let r = seed * 77;
      const next = (n: number) => (r = (r * 48271) % 2147483647) % n;
      const disk = new Store.Disk();
      const states = [a, keyed];
      const all = Effect.all([State.get(a), State.entries(keyed), Effect.map(Step.history, (past) => past.map(({ seq, writes }) => [seq, writes.length]))]);
      const live = yield* life(disk, Effect.gen(function* () {
        const journal = yield* Journal.open("j", { states, settings: { snapshotEvery: 9, remember: 1000 } });
        for (let n = 0; n < 40; n++) {
          const key = keyed(`k${next(5)}`);
          yield* journal.step(next(3) === 0 ? State.remove(key) : next(2) === 0 ? State.set(key, n) : Effect.andThen(State.update(a, (n) => n + 1), State.set(key, -n)));
        }
        return yield* journal.query(all);
      }));
      const again = life(disk, Effect.flatMap(Journal.open("j", { states }), (journal) => journal.query(all)));
      expect(yield* again).toEqual(live);
      disk.snapshots.clear();
      expect(yield* again).toEqual(live);
      disk.snapshots.set("j", "not a snapshot");
      expect(yield* again).toEqual(live);
    }
  }));

it.effect("the records alone decide: a snapshot put back, lost, or left behind when the records were put back changes nothing", () =>
  Effect.gen(function* () {
    const n = State.make("n", { schema: Schema.Int, defaultValue: () => 0 });
    const steps = (disk: Store.Disk, values: ReadonlyArray<number>) =>
      life(disk, Effect.gen(function* () {
        const journal = yield* Journal.open("j", { states: [n], settings: { snapshotEvery: 2 } });
        for (const value of values) yield* journal.step(State.set(n, value));
        return [yield* journal.query(State.get(n)), journal.head()];
      }));
    const copy = (disk: Store.Disk) => structuredClone({ records: disk.records, snapshots: disk.snapshots }) as Store.Disk;
    const disk = new Store.Disk();
    yield* steps(disk, [1, 2]);
    const early = copy(disk);
    yield* steps(disk, [3, 4]);
    const late = copy(disk);
    const mixed = (records: Store.Disk, snapshots: Store.Disk | undefined): Store.Disk => ({ records: copy(records).records, snapshots: snapshots === undefined ? new Map() : copy(snapshots).snapshots });
    expect(yield* steps(mixed(late, early), [])).toEqual([4, 4]);
    expect(yield* steps(mixed(late, undefined), [])).toEqual([4, 4]);
    expect(yield* steps(mixed(early, late), [])).toEqual([2, 2]);
    expect(yield* steps(mixed(new Store.Disk(), late), [])).toEqual([0, 0]);
    // Another history that has grown past the place of a snapshot that is not its own.
    const other = mixed(early, late);
    yield* steps(other, [7]);
    other.snapshots.set("j", late.snapshots.get("j")!);
    yield* life(other, Effect.flatMap(Journal.open("j", { states: [n], settings: { snapshotEvery: 100 } }), (journal) => journal.step(State.set(n, 8))));
    expect(yield* steps(other, [])).toEqual([8, 4]);
  }));
