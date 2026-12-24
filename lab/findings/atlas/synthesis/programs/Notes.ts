import { Array, Schema } from "effect";
import { Program, State } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

const Text = Schema.NonEmptyString;
export class Note extends Schema.Class<Note>("Note")({ id: Schema.Int, text: Text, archived: Schema.Boolean }) {}

export class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
export class Found extends Schema.TaggedClass<Found>()("found", { text: Schema.String, notes: Schema.Array(Note) }) {}
export class Archived extends Schema.TaggedClass<Archived>()("archived", { note: Note }) {}
export class Missing extends Schema.TaggedClass<Missing>()("missing", { id: Schema.Int }) {}

export const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
export const noteIds = Sequence.make("note-ids"); // a library's state, named by its caller

/** Keeps short notes. It says only what a person asks for. */
export const Notes = Program.make("notes", {
  states: [notes, noteIds],
  with: [Undo.library],
  inputs: {
    save: Program.input({ payload: { text: Text }, says: [Saved], description: "Save a note." }, function* ({ text }) {
      const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false });
      yield* State.update(notes, Array.append(note));
      yield* Program.say(new Saved({ note }));
    }),
    find: Program.input({ payload: { text: Schema.String }, says: [Found], description: "Find active notes that hold some text." }, function* ({ text }) {
      const active = (yield* State.get(notes)).filter((note) => !note.archived && note.text.includes(text));
      yield* Program.say(new Found({ text, notes: active }));
    }),
    archive: Program.input({ payload: { id: Schema.Int }, says: [Archived, Missing], description: "Put a note away." }, function* ({ id }) {
      const before = yield* State.get(notes);
      const note = before.find((each) => each.id === id && !each.archived);
      if (note === undefined) return yield* Program.say(new Missing({ id }));
      const archived = new Note({ ...note, archived: true });
      yield* State.set(notes, before.map((each) => (each.id === id ? archived : each)));
      yield* Program.say(new Archived({ note: archived }));
    }),
  },
});
