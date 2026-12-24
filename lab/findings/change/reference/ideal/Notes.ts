import { Array, Schema } from "effect";

import { Program, State } from "../kalfa/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

const Text = Schema.NonEmptyString;
export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Text,
  archived: Schema.Boolean,
}) {}

export class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
export class Found extends Schema.TaggedClass<Found>()("found", {
  text: Schema.String,
  notes: Schema.Array(Note),
}) {}
export class Archived extends Schema.TaggedClass<Archived>()("archived", { note: Note }) {}
export class Missing extends Schema.TaggedClass<Missing>()("missing", { id: Schema.Int }) {}

export const notes = State.make("cards", {
  schema: Schema.Array(Note),
  initial: [],
  renamedFrom: ["notes"],
});
export const noteIds = Sequence.make("note-ids");

/** Keeps short notes. It says only what a person asks for. */
export const Notes = Program.make("notes", {
  save: Program.input(
    { payload: Schema.Struct({ text: Text }), says: [Saved], description: "Save a note." },
    function* ({ text }) {
      const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false });
      yield* State.update(notes, Array.append(note));
      return new Saved({ note });
    },
  ),
  find: Program.input(
    {
      payload: Schema.Struct({ text: Schema.String }),
      says: [Found],
      description: "Find active notes that hold some text.",
    },
    function* ({ text }) {
      const held = (yield* State.get(notes)).filter(
        (note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase()),
      );
      return new Found({ text, notes: held });
    },
  ),
  archive: Program.input(
    {
      payload: Schema.Struct({ id: Schema.Int }),
      says: [Archived, Missing],
      description: "Put a note away.",
    },
    function* ({ id }) {
      const before = yield* State.get(notes);
      const note = before.find((each) => each.id === id && !each.archived);
      if (note === undefined) return new Missing({ id });
      const archived = new Note({ ...note, archived: true });
      yield* State.set(
        notes,
        before.map((each) => (each.id === id ? archived : each)),
      );
      return new Archived({ note: archived });
    },
  ),
  // Opt in to undo and redo. Ids are never reused, so the sequence is kept out of undo on purpose.
  ...Undo.inputs({ keep: [Sequence.state(noteIds)] }),
});
