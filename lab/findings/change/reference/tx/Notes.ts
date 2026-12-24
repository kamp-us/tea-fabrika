import { Effect, Schema } from "effect";

import { Cell, Process, Program } from "../kernel/index.ts"; // the only Kalfa import
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

export const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.String,
  archived: Schema.Boolean,
});
export const Saved = Schema.TaggedStruct("saved", { note: Note });
export const Found = Schema.TaggedStruct("found", {
  text: Schema.String,
  notes: Schema.Array(Note),
});
export const Archived = Schema.TaggedStruct("archived", { note: Note });
export const Missing = Schema.TaggedStruct("missing", { id: Schema.Int });

// A durable state: a name, a schema, a first value. Its identity is the name and nothing else.
const old = Cell.make("notes", { schema: Schema.Array(Note), initial: [] });
export const notes = Cell.make("cards", {
  schema: Schema.Array(Note),
  initial: [],
  from: [Cell.source(old, (all) => all)],
});
export const ids = Sequence.make("notes/ids"); // a library's state, named by the caller
const undo = Undo.make("notes/undo", { except: [ids.cell] }); // an id handed out stays handed out

const active = Effect.map(Cell.get(notes), (all) => all.filter((note) => !note.archived));

export const Notes = Program.make("notes", {
  inputs: {
    save: Program.input(Schema.Struct({ text: Schema.String }), ({ text }) =>
      Effect.gen(function* () {
        const note = { id: yield* ids.next, text, archived: false };
        yield* Cell.update(notes, (all) => [...all, note]);
        yield* Process.say(Saved, { note });
      }).pipe(undo.tracked),
    ),
    find: Program.input(Schema.Struct({ text: Schema.String }), ({ text }) =>
      Effect.gen(function* () {
        const held = (yield* active).filter((note) => note.text.includes(text));
        yield* Process.say(Found, { text, notes: held });
      }),
    ),
    archive: Program.input(Schema.Struct({ id: Schema.Int }), ({ id }) =>
      Effect.gen(function* () {
        const note = (yield* active).find((each) => each.id === id);
        if (note === undefined) return yield* Process.say(Missing, { id });
        const archived = { ...note, archived: true };
        yield* Cell.update(notes, (all) => all.map((each) => (each.id === id ? archived : each)));
        yield* Process.say(Archived, { note: archived });
      }).pipe(undo.tracked),
    ),
    undo: Program.input(Schema.Struct({}), () => Effect.asVoid(undo.undo)),
    redo: Program.input(Schema.Struct({}), () => Effect.asVoid(undo.redo)),
  },
});
