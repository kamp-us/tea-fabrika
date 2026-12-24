import { it } from "@effect/vitest";
import { Cause, Effect, Exit, Schema, SchemaGetter } from "effect";
import { expect } from "vitest";

import { Process, Program, State, Store } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import { Note, NotesLive } from "../programs/notes.ts";
import { life } from "./support.ts";

/** A process of today's Notes with two notes, one archived, and one undo step on its stack. */
const old = Effect.gen(function* () {
  const disk = Store.makeDisk();
  yield* life(
    disk,
    Effect.gen(function* () {
      const process = yield* Process.make(NotesLive, "notes-1");
      yield* process.call("save", { text: "one" });
      yield* process.call("save", { text: "two" });
      yield* process.call("archive", { id: 1 });
    }),
  );
  return disk;
});

// Notes after four changes, with no copy step and no new process:
// (a) a note gains `tag`, (b) the state `notes` is now `entries`, (c) it is a map by id, (d) the undo stack is gone.
const Note2 = Schema.Struct({
  ...Note.fields,
  tag: Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("none"))), // (a) old notes read as "none"
});
type Note2 = typeof Note2.Type;
const ById = Schema.Record(Schema.String, Note2);
const entries = State.make("entries", {
  schema: ById,
  defaultValue: () => ({}),
  version: 2,
  older: {
    // (c) what version 1 saved, a list, read as today's map. Only decoding is ever asked of an older codec.
    1: Schema.Array(Note2).pipe(
      Schema.decodeTo(ById, {
        decode: SchemaGetter.transform((list) => Object.fromEntries(list.map((note) => [String(note.id), note]))),
        encode: SchemaGetter.forbidden(() => "an older shape is never written"),
      }),
    ),
  },
  formerly: ["notes"], // (b)
});
const ids = Sequence.make("notes/ids"); // the library's state keeps its name, so the ids go on
const Notes2 = Program.make("notes2", {
  formerly: ["notes"], // (f) the same process, under the program's new name
  retired: ["notes/undo/stacks"], // (d)
  inputs: { save: Schema.Struct({ text: Schema.NonEmptyString, tag: Schema.String }), list: Schema.Struct({}) },
  events: { saved: Note2, listed: Schema.Array(Note2) },
});
const Notes2Live = Program.implement(Notes2, {
  inputs: {
    save: Effect.fnUntraced(function* ({ text, tag }) {
      const note: Note2 = { id: yield* ids.next, text, tag, archived: false };
      yield* entries.update((all) => ({ ...all, [note.id]: note }));
      yield* Notes2.say("saved", note);
    }),
    list: Effect.fnUntraced(function* () {
      yield* Notes2.say("listed", Object.values(yield* entries));
    }),
  },
});

const stored = (disk: Store.Disk, log: string) => {
  const states = new Map<string, unknown>();
  for (const line of disk.get(log) ?? [])
    for (const [name, saved] of Object.entries(JSON.parse(line).writes ?? {}))
      if (saved === null) states.delete(name);
      else states.set(name, saved);
  return states;
};

it.effect("T7 a to d and f: a new field, a renamed state, a list that became a map, a removed state, a new program version", () =>
  Effect.gen(function* () {
    const disk = yield* old;
    expect([...stored(disk, "notes-1").keys()].sort()).toEqual(["notes", "notes/ids/next", "notes/undo/stacks"]);
    yield* life(
      disk,
      Effect.gen(function* () {
        const process = yield* Process.make(Notes2Live, "notes-1");
        // Reading changes nothing in the store: the old value is decoded each time until a step writes.
        expect(yield* process.call("list", {})).toEqual([
          {
            name: "listed",
            payload: [
              { id: 1, text: "one", archived: true, tag: "none" },
              { id: 2, text: "two", archived: false, tag: "none" },
            ],
          },
        ]);
        expect([...stored(disk, "notes-1").keys()].sort()).toEqual(["notes", "notes/ids/next"]); // (d) is done
        expect(yield* process.call("save", { text: "three", tag: "tea" })).toMatchObject([{ payload: { id: 3 } }]);
      }),
    );
    // The first write moved the value: new name, new version, new shape, and the old name is gone, in one record.
    const now = stored(disk, "notes-1");
    expect([...now.keys()].sort()).toEqual(["entries", "notes/ids/next"]);
    expect(now.get("entries")).toMatchObject({ version: 2, value: { "3": { tag: "tea" }, "1": { tag: "none" } } });
    const move = JSON.parse((disk.get("notes-1") ?? []).at(-1) ?? "");
    expect(Object.keys(move.writes).sort()).toEqual(["entries", "notes", "notes/ids/next"]);
    expect(move.writes.notes).toBe(null);
  }),
);

it.effect("T7 e: old code meets new data. It refuses, saves nothing, and loses no input", () =>
  Effect.gen(function* () {
    const disk = yield* old;
    yield* life(disk, Effect.flatMap(Process.make(Notes2Live, "notes-1"), (process) => process.call("save", { text: "three", tag: "t" })));
    // The old program's code: the log now belongs to "notes2", which the old code does not name.
    const refused = yield* Effect.exit(life(disk, Process.make(NotesLive, "notes-1")));
    expect(Exit.isFailure(refused) && Cause.squash(refused.cause)).toMatchObject({ _tag: "WrongProgram", saved: "notes2" });

    // Old code that does name the program, but knows only version 1 of the state.
    const entries1 = State.make("entries", { schema: Schema.Array(Note), defaultValue: () => [] });
    const Old = Program.make("notes2", { inputs: { count: Schema.Struct({}) }, events: { counted: Schema.Int } });
    const OldLive = Program.implement(Old, {
      inputs: { count: () => Effect.flatMap(entries1, (all) => Old.say("counted", all.length)) },
    });
    const before = (disk.get("notes-1") ?? []).length;
    const exit = yield* life(
      disk,
      Effect.flatMap(Process.make(OldLive, "notes-1"), (process) => Effect.exit(process.call("count", {}, { id: "c1" }))),
    );
    const down = Exit.isFailure(exit) ? Cause.squash(exit.cause) : undefined;
    expect((down as Process.Down).cause).toBeInstanceOf(State.Newer);
    expect((down as Process.Down).cause).toMatchObject({ state: "entries", saved: 2, known: 1 });
    expect((disk.get("notes-1") ?? []).length).toBe(before + 1); // only the input itself was added
    // The input waited. Code that knows version 2 takes it.
    const entries2 = State.make("entries", { schema: ById, defaultValue: () => ({}), version: 2 });
    const NewLive = Program.implement(Old, {
      inputs: { count: () => Effect.flatMap(entries2, (all) => Old.say("counted", Object.keys(all).length)) },
    });
    const events = yield* life(
      disk,
      Effect.flatMap(Process.make(NewLive, "notes-1"), (process) => process.call("count", {}, { id: "c1" })),
    );
    expect(events).toEqual([{ name: "counted", payload: 3 }]);
  }),
);

it.effect("T7 a saved value that fits no codec stops the step with the state's name and version", () =>
  Effect.gen(function* () {
    const disk = yield* old;
    const wrong = State.make("notes", { schema: Schema.Array(Schema.String), defaultValue: () => [] });
    const Bad = Program.make("notes", { inputs: { go: Schema.Struct({}) }, events: {} });
    const BadLive = Program.implement(Bad, { inputs: { go: () => Effect.asVoid(wrong) } });
    const exit = yield* life(disk, Effect.flatMap(Process.make(BadLive, "notes-1"), (process) => Effect.exit(process.call("go", {}))));
    const down = Exit.isFailure(exit) ? (Cause.squash(exit.cause) as Process.Down) : undefined;
    expect(down?.cause).toBeInstanceOf(State.Unreadable);
    expect(down?.cause).toMatchObject({ state: "notes", saved: 1 });
  }),
);
