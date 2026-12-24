import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";

import { Process, Program, State, Store } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { ids, notes, NotesLive } from "../programs/notes.ts";
import { layerKillable, life } from "./support.ts";

const texts = Effect.map(notes, (all) => all.map((note) => `${note.id}:${note.text}`));

it.effect("T9 Notes: undo, redo, undo after a restart, undo twice, and what happens to events and ids", () =>
  Effect.gen(function* () {
    const disk = Store.makeDisk();
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "notes-1");
        yield* process.call("save", { text: "one" }, { id: "m1" });
        yield* process.call("save", { text: "two" }, { id: "m2" });
        yield* process.call("find", { text: "" }); // a step that changes nothing is not on the stack
        expect(yield* process.call("undo", {})).toEqual([
          { name: "undone", payload: { step: "m2", states: ["notes"] } },
        ]);
        expect(yield* process.read(texts)).toEqual(["1:one"]);
        expect(yield* process.call("redo", {})).toMatchObject([{ name: "redone", payload: { step: "m2" } }]);
        expect(yield* process.read(texts)).toEqual(["1:one", "2:two"]);
      }),
    );
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(NotesLive, "notes-1");
        yield* process.call("undo", {}); // after a restart
        yield* process.call("undo", {}); // twice
        expect(yield* process.read(texts)).toEqual([]);
        expect(yield* process.call("undo", {})).toEqual([{ name: "nothing", payload: {} }]);
        // The sequence is left out on purpose: an id that was handed out never comes back.
        expect(yield* process.read(ids.state)).toBe(3);
        yield* process.call("redo", {});
        expect(yield* process.call("save", { text: "three" })).toMatchObject([{ payload: { id: 3 } }]);
        expect(yield* process.read(texts)).toEqual(["1:one", "3:three"]);
        // A new step clears redo.
        expect(yield* process.call("redo", {})).toEqual([{ name: "nothing", payload: {} }]);
        // The events of the undone steps stay said: an event is a fact, and others may have heard it.
        expect((yield* process.events).map((event) => event.name)).toEqual(
          ["saved", "saved", "found", "undone", "redone", "undone", "undone", "nothing", "redone", "saved", "nothing"],
        );
      }),
    );
  }),
);

// Two libraries by two strangers, and the program's own state. Undo here leaves nothing out.
const tally = (name: string) => {
  const state = State.make(`${name}/tally`, { schema: Schema.Record(Schema.String, Schema.Int), defaultValue: () => ({}) });
  return { state, add: (key: string) => state.update((all) => ({ ...all, [key]: (all[key] ?? 0) + 1 })) };
};
const seq = Sequence.make("duo/seq");
const words = tally("duo/words");
const last = State.make("duo/last", { schema: Schema.String, defaultValue: () => "" });
const undo = Undo.make("duo/undo");
const Duo = Program.make("duo", {
  inputs: { word: Schema.Struct({ word: Schema.String }), undo: Schema.Struct({}), redo: Schema.Struct({}) },
  events: { ...Undo.events },
});
const DuoLive = Program.implement(Duo, {
  around: undo.track,
  inputs: {
    word: Effect.fnUntraced(function* ({ word }) {
      yield* seq.next;
      yield* words.add(word);
      yield* last.set(word);
    }),
    undo: () => Effect.flatMap(undo.undo, (out) => (out ? Duo.say("undone", out) : Duo.say("nothing", {}))),
    redo: () => Effect.flatMap(undo.redo, (out) => (out ? Duo.say("redone", out) : Duo.say("nothing", {}))),
  },
});
const all = Effect.all([seq.state, words.state, last]);

it.effect("T9 undo takes back a step that changed three states of two libraries and the program, and redo puts it back", () =>
  Effect.gen(function* () {
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(DuoLive, "duo-1");
        yield* process.call("word", { word: "tea" });
        yield* process.call("word", { word: "tea" }, { id: "m2" });
        expect(yield* process.read(all)).toEqual([3, { tea: 2 }, "tea"]);
        expect(yield* process.call("undo", {})).toEqual([
          { name: "undone", payload: { step: "m2", states: ["duo/seq/next", "duo/words/tally"] } }, // `last` was set to what it held: not a change
        ]);
        expect(yield* process.read(all)).toEqual([2, { tea: 1 }, "tea"]);
        yield* process.call("undo", {});
        expect(yield* process.read(all)).toEqual([1, {}, ""]); // back to "nothing stored"
        yield* process.call("redo", {});
        yield* process.call("redo", {});
        expect(yield* process.read(all)).toEqual([3, { tea: 2 }, "tea"]);
      }),
    );
  }),
);

it.effect("T9 undo is one atomic step: killed at any storage call it is whole or absent", () =>
  Effect.gen(function* () {
    const base = Store.makeDisk();
    yield* life(
      base,
      Effect.gen(function* () {
        const process = yield* Process.make(DuoLive, "duo-1");
        yield* process.call("word", { word: "tea" });
      }),
    );
    const copy = () => new Map([...base].map(([log, lines]) => [log, [...lines]]));
    const undoIt = Effect.flatMap(Process.make(DuoLive, "duo-1"), (process) => process.call("undo", {}, { id: "u1" }));
    const count = { calls: 0 };
    yield* life(copy(), undoIt, layerKillable(copy(), undefined, count));
    for (let at = 1; at <= count.calls; at++)
      for (const when of ["before", "after"] as const) {
        const disk = copy();
        yield* Effect.exit(life(disk, undoIt, layerKillable(disk, { at, when })));
        const sent = (disk.get("duo-1") ?? []).some((line) => line.includes('"id":"u1"'));
        const after = yield* life(
          disk,
          Effect.gen(function* () {
            const process = yield* Process.make(DuoLive, "duo-1");
            yield* process.call("word", { word: "x" }, { id: "probe" }).pipe(Effect.andThen(process.call("undo", {}, { id: "probe-undo" })));
            return yield* process.read(all);
          }),
        );
        expect(after, `kill ${when} call ${at}`).toEqual(sent ? [1, {}, ""] : [2, { tea: 1 }, "tea"]);
      }
  }),
);

// A counterexample the report tells: undo sees every step, so "the last step" may be a library's background step.
const beats = State.make("bg/beats", { schema: Schema.Int, defaultValue: () => 0 });
const word = State.make("bg/word", { schema: Schema.String, defaultValue: () => "" });
const bgUndo = Undo.make("bg/undo");
const Bg = Program.make("bg", {
  inputs: { word: Schema.Struct({ word: Schema.String }), undo: Schema.Struct({}) },
  events: { ...Undo.events },
});
const BgLive = Program.implement(Bg, {
  around: bgUndo.track,
  inputs: {
    word: ({ word: next }) => word.set(next),
    undo: () => Effect.flatMap(bgUndo.undo, (out) => (out ? Bg.say("undone", out) : Bg.say("nothing", {}))),
  },
  background: Effect.never,
});

it.effect("T9 counterexample: a background step after the person's step is what undo takes back first", () =>
  Effect.gen(function* () {
    yield* life(
      Store.makeDisk(),
      Effect.gen(function* () {
        const process = yield* Process.make(BgLive, "bg-1");
        yield* process.call("word", { word: "tea" }, { id: "m1" });
        yield* process.run(beats.update((n) => n + 1)); // what a timer library does between two inputs
        expect(yield* process.call("undo", {})).toEqual([
          { name: "undone", payload: { step: null, states: ["bg/beats"] } },
        ]);
        expect(yield* process.read(Effect.all([word, beats]))).toEqual(["tea", 0]); // the word is still there
      }),
    );
  }),
);
