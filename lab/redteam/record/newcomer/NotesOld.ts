import { Effect, Schema } from "effect";
import * as Sequence from "../../../candidates/record/lib/Sequence.ts";
import * as Undo from "../../../candidates/record/lib/Undo.ts";
import { Program } from "../../../candidates/record/program/index.ts";
import { State } from "../../../candidates/record/state/index.ts";

export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
}) {}

export class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
export class Found extends Schema.TaggedClass<Found>()("found", { text: Schema.String, notes: Schema.Array(Note) }) {}
export class Archived extends Schema.TaggedClass<Archived>()("archived", { note: Note }) {}
export class Missing extends Schema.TaggedClass<Missing>()("missing", { id: Schema.Int }) {}

/** Keeps short notes. This is all a sender, a page or a connection needs to import. */
export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.NonEmptyString },
    find: { text: Schema.String },
    archive: { id: Schema.Int },
  },
  events: [Saved, Found, Archived, Missing],
}).pipe(Program.include(Undo.Protocol));

export const notes = State.family("notes", { key: Schema.Int, schema: Note });
const ids = Sequence.make("note-ids");
const undo = Undo.make("notes");

const active = Effect.map(State.entries(notes), (all) => all.map(([, note]) => note).filter((note) => !note.archived));

export const NotesImpl = Program.implement(Notes, {
  uses: [notes, ids, undo],
  handlers: {
    save: Effect.fnUntraced(function* ({ text }) {
      const note = new Note({ id: yield* Sequence.next(ids), text, archived: false });
      yield* State.set(notes(note.id), note);
      return new Saved({ note });
    }),
    find: Effect.fnUntraced(function* ({ text }) {
      const held = (yield* active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()));
      return new Found({ text, notes: held });
    }),
    archive: Effect.fnUntraced(function* ({ id }) {
      const note = yield* State.get(notes(id));
      if (note === undefined || note.archived) return new Missing({ id });
      const archived = new Note({ ...note, archived: true });
      yield* State.set(notes(id), archived);
      return new Archived({ note: archived });
    }),
    ...undo.handlers,
  },
});
