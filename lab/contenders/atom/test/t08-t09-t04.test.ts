import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { Atom, AtomRegistry } from "effect/reactivity";
import { expect } from "vitest";
import * as Process from "../kernel.ts";
import * as Sequence from "../lib/sequence.ts";
import * as Undo from "../lib/undo.ts";
import * as NotesModule from "../programs/notes.ts";
import { active, ids, Notes, notes } from "../programs/notes.ts";
import { eventsOnDisk, life, makeDisk } from "./harness.ts";

const Nothing = Schema.TaggedStruct("nothing", {});
const empty = Schema.Struct({});

// ---- T8 identity ---------------------------------------------------------------------------------------------------

it.effect("T8 one library used twice: two sequences do not share a counter", () =>
  Effect.gen(function* () {
    const first = Sequence.make("orders");
    const second = Sequence.make("invoices");
    const program = Process.make("two", {
      events: Nothing,
      inputs: { go: Process.input(empty, () => Effect.andThen(first.next, Effect.andThen(first.next, second.next))) },
    });
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(program, "a");
        yield* process.send("go", {});
        expect([process.get(first.state), process.get(second.state)]).toEqual([3, 2]);
      }),
    );
  }),
);

it.effect("T8 declarations reordered, a state used only in a branch, a state per key made in a loop: all the same state", () =>
  Effect.gen(function* () {
    const perPath = Atom.family((path: string) =>
      Atom.make(0).pipe(Atom.serializable({ key: `seen/${path}`, schema: Schema.Int })),
    );
    const disk = makeDisk();
    // Life 1 declares a, b in that order and touches the family in a loop, and `rare` in a branch.
    yield* life(
      disk,
      Effect.gen(function* () {
        const a = Sequence.make("a");
        const b = Sequence.make("b");
        const rare = Atom.make("unset").pipe(Atom.serializable({ key: "rare", schema: Schema.String }));
        const program = Process.make("order", {
          events: Nothing,
          inputs: {
            go: Process.input(Schema.Struct({ branch: Schema.Boolean }), ({ branch }) =>
              Effect.gen(function* () {
                yield* a.next;
                if (branch) yield* Atom.set(rare, "set in a branch");
                for (const path of ["x", "y", "x"]) yield* Atom.update(perPath(path), (n) => n + 1);
                yield* b.next;
                yield* b.next;
              }),
            ),
          },
        });
        const process = yield* Process.open(program, "p");
        yield* process.send("go", { branch: false });
        yield* process.send("go", { branch: true });
      }),
    );
    // Life 2 is "new code": b before a, new atom objects, a new family object. Only the keys are the same.
    yield* life(
      disk,
      Effect.gen(function* () {
        const b = Sequence.make("b");
        const a = Sequence.make("a");
        const again = Atom.family((path: string) =>
          Atom.make(0).pipe(Atom.serializable({ key: `seen/${path}`, schema: Schema.Int })),
        );
        const rare = Atom.make("unset").pipe(Atom.serializable({ key: "rare", schema: Schema.String }));
        const process = yield* Process.open(Process.make("order", { events: Nothing, inputs: {} }), "p");
        expect([process.get(a.state), process.get(b.state)]).toEqual([3, 5]);
        expect([process.get(again("x")), process.get(again("y")), process.get(again("z"))]).toEqual([4, 2, 0]);
        expect(process.get(rare)).toBe("set in a branch");
      }),
    );
  }),
);

it.effect("T8 BREAKS: two libraries that picked the same state name share one state, silently", () =>
  Effect.gen(function* () {
    // Two strangers. Each made a counter and each called it "counter/next".
    const theirs = Sequence.make("counter");
    const mine = Sequence.make("counter");
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const program = Process.make("clash", {
          events: Nothing,
          inputs: { go: Process.input(empty, () => Effect.andThen(theirs.next, mine.next)) },
        });
        const process = yield* Process.open(program, "a");
        yield* process.send("go", {});
        // Each library believes it handed out id 1. In fact they share: one got 1, the other 2.
        expect(process.get(theirs.state)).toBe(3);
        expect(theirs.state).not.toBe(mine.state); // two atom objects, one key, one node
      }),
    );
  }),
);

it("T8 BREAKS worse: same key, different types. Upstream hands the first atom's value to the second one's reader", () => {
  const asNumber = Atom.make(7).pipe(Atom.serializable({ key: "thing", schema: Schema.Int }));
  const asText = Atom.make("seven").pipe(Atom.serializable({ key: "thing", schema: Schema.String }));
  const registry = AtomRegistry.make();
  expect(registry.get(asNumber)).toBe(7);
  expect(registry.get(asText)).toBe(7); // typed string, holds a number. No error anywhere.
});

// ---- T9 undo -------------------------------------------------------------------------------------------------------

const undo = Undo.make("notes/undo", { except: [ids.state] }); // ids stay used: an id is never handed out twice
const tags = Sequence.make("notes/tags"); // a second library's state, NOT left out
const tagged = Atom.make<ReadonlyArray<string>>([]).pipe(
  Atom.serializable({ key: "notes/tagged", schema: Schema.Array(Schema.String) }),
);
// The opt-in: wrap the inputs, add two inputs, add Undo's events. Notes' own handlers are not touched.
const NotesWithUndo = Process.make("notes", {
  events: Schema.Union([...Notes.events.members, Undo.Undone, Undo.Redone, Undo.NothingToUndo]),
  inputs: {
    save: Process.input(Notes.inputs.save.schema, (input) =>
      undo.track(
        Effect.gen(function* () {
          yield* NotesModule.save(input);
          const tag = yield* tags.next;
          yield* Atom.update(tagged, (all) => [...all, `tag-${tag}`]);
        }),
      ),
    ),
    archive: Process.input(Notes.inputs.archive.schema, (input) => undo.track(NotesModule.archive(input))),
    find: Notes.inputs.find,
    undo: Process.input(empty, () => undo.undo(Process.say)),
    redo: Process.input(empty, () => undo.redo(Process.say)),
  },
});

it.effect("T9 undo a step that changed states of two libraries, redo, undo after a restart, undo twice", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(NotesWithUndo, "a");
        yield* process.send("save", { text: "one" });
        yield* process.send("save", { text: "two" });
        expect([process.get(notes).length, process.get(tags.state), process.get(tagged), process.get(ids.state)]).toEqual([
          2, 3, ["tag-1", "tag-2"], 3,
        ]);
        const undone = yield* process.send("undo", {});
        // `notes`, the tag sequence and `tagged` went back. The id sequence was left out on purpose.
        expect(undone.events).toEqual([{ _tag: "undone", keys: ["notes", "notes/tags/next", "notes/tagged"] }]);
        expect([process.get(notes).length, process.get(tags.state), process.get(tagged), process.get(ids.state)]).toEqual([
          1, 2, ["tag-1"], 3,
        ]);
        expect(process.get(active).map((note) => note.text)).toEqual(["one"]); // the view follows
        yield* process.send("redo", {});
        expect([process.get(notes).length, process.get(tags.state), process.get(tagged)]).toEqual([2, 3, ["tag-1", "tag-2"]]);
        // Undo is one storage record, like any step.
        expect(process.seq()).toBe(4);
      }),
    );
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(NotesWithUndo, "a");
        yield* process.send("undo", {}); // after a restart
        expect(process.get(notes).map((note) => note.text)).toEqual(["one"]);
        yield* process.send("undo", {}); // twice: the step before
        expect([process.get(notes), process.get(tags.state), process.get(tagged)]).toEqual([[], 1, []]);
        expect((yield* process.send("undo", {})).events).toEqual([{ _tag: "nothing-to-undo" }]);
        yield* process.send("redo", {});
        expect(process.get(notes).map((note) => note.text)).toEqual(["one"]);
        // A new save after an undo: the id is 3, never 2 again, and redo has nothing left.
        expect((yield* process.send("save", { text: "three" })).events).toMatchObject([{ note: { id: 3 } }]);
        expect((yield* process.send("redo", {})).events).toEqual([{ _tag: "nothing-to-undo" }]);
      }),
    );
    // The events the undone steps said stay said. Undo adds `undone`. Nothing is unsaid.
    expect(eventsOnDisk(disk).map((event) => event._tag)).toEqual([
      "saved", "saved", "undone", "redone", "undone", "undone", "nothing-to-undo", "redone", "saved", "nothing-to-undo",
    ]);
  }),
);

it.effect("T9 an undo that fails half way takes nothing back", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(NotesWithUndo, "a");
        yield* process.send("save", { text: "one" });
        yield* Effect.exit(process.step(Effect.andThen(undo.undo(Process.say), Effect.fail("boom"))));
        expect([process.get(notes).length, process.get(tagged)]).toEqual([1, ["tag-1"]]);
        yield* process.send("undo", {});
        expect([process.get(notes).length, process.get(tagged)]).toEqual([0, []]);
      }),
    );
  }),
);

// ---- T4 concurrency ------------------------------------------------------------------------------------------------

it.effect("T4 100 saves at once give 100 notes with 100 ids", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        yield* Effect.forEach(Array.from({ length: 100 }, (_, n) => n), (n) => process.send("save", { text: `n${n}` }), {
          concurrency: "unbounded",
        });
        expect(new Set(process.get(notes).map((note) => note.id)).size).toBe(100);
        expect(process.get(ids.state)).toBe(101);
      }),
    );
    yield* life(disk, Effect.map(Process.open(Notes, "a"), (process) => expect(process.get(notes).length).toBe(100)));
  }),
);

it.effect("T4 two processes of Notes do not share notes, though they share the atom objects", () =>
  Effect.gen(function* () {
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const one = yield* Process.open(Notes, "one");
        const two = yield* Process.open(Notes, "two");
        yield* one.send("save", { text: "mine" });
        yield* two.send("save", { text: "yours" });
        yield* two.send("save", { text: "yours too" });
        expect([one.get(notes).length, two.get(notes).length]).toEqual([1, 2]);
        expect([one.get(ids.state), two.get(ids.state)]).toEqual([2, 3]);
      }),
    );
  }),
);

it.live("T4 a library's background fiber writes a state while steps run: no write is lost", () =>
  Effect.gen(function* () {
    const beats = Atom.make(0).pipe(Atom.serializable({ key: "beats", schema: Schema.Int }));
    const disk = makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.open(Notes, "a");
        // The library's fiber has no other door than `process.step`.
        const beat = process.step(Atom.update(beats, (n) => n + 1));
        const background = Effect.forEach(Array.from({ length: 50 }), () => Effect.andThen(Effect.yieldNow, beat), { discard: true });
        const steps = Effect.forEach(
          Array.from({ length: 50 }),
          () => process.step(Effect.andThen(Effect.yieldNow, Effect.andThen(Atom.update(beats, (n) => n + 1), Effect.yieldNow))),
          { discard: true, concurrency: 5 },
        );
        yield* Effect.all([background, steps], { concurrency: "unbounded" });
        expect(process.get(beats)).toBe(100);
      }),
    );
  }),
);

it("T4 COUNTEREXAMPLE without the kernel: a plain registry write between a read and a write is lost, and nothing is saved", () => {
  const beats = Atom.make(0).pipe(Atom.serializable({ key: "beats", schema: Schema.Int }));
  const registry = AtomRegistry.make();
  const read = registry.get(beats); // a step reads, then waits on its host
  registry.set(beats, registry.get(beats) + 1); // a background fiber writes
  registry.set(beats, read + 1); // the step writes what it worked out
  expect(registry.get(beats)).toBe(1); // one of two writes is gone
});

it("T4 FINDING: upstream forgets an unobserved atom at the next tick. A step that waits would lose its write", async () => {
  const beats = Atom.make(0).pipe(Atom.serializable({ key: "beats", schema: Schema.Int }));
  const registry = AtomRegistry.make();
  registry.set(beats, 5);
  expect(registry.get(beats)).toBe(5);
  await new Promise((resolve) => setTimeout(resolve, 5)); // the step waits for its host
  expect(registry.get(beats)).toBe(0); // the write is gone: the node was removed and built again from the default
  // The kernel mounts keyed atoms in every registry it makes (`hold`), which the test above this one depends on.
});
