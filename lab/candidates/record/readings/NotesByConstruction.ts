/** `programs/Notes.ts` with no list of what it uses. */
import { Effect, Schema } from "effect";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Archived, Found, Missing, Note, Notes, Saved } from "../programs/Notes.ts";
import { State } from "../state/index.ts";
import * as Construction from "./Construction.ts";

export const NotesByConstruction = Construction.implement(Notes, Effect.gen(function* () {
  const notes = yield* Construction.has(State.family("notes", { key: Schema.Int, schema: Note }));
  const ids = yield* Construction.has(Sequence.make("note-ids"));
  const undo = yield* Construction.has(Undo.make("notes"));

  return {
    save: Effect.fnUntraced(function* ({ text }) {
      const note = new Note({ id: yield* Sequence.next(ids), text, archived: false });
      yield* State.set(notes(note.id), note);
      return new Saved({ note });
    }),
    find: Effect.fnUntraced(function* ({ text }) {
      const all = (yield* State.entries(notes)).map(([, note]) => note).filter((note) => !note.archived);
      return new Found({ text, notes: all.filter((note) => note.text.toLowerCase().includes(text.toLowerCase())) });
    }),
    archive: Effect.fnUntraced(function* ({ id }) {
      const note = yield* State.get(notes(id));
      if (note === undefined || note.archived) return new Missing({ id });
      const archived = new Note({ ...note, archived: true });
      yield* State.set(notes(id), archived);
      return new Archived({ note: archived });
    }),
    ...undo.handlers,
  };
}));
