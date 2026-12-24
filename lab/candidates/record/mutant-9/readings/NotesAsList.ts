/** Notes with one state that holds the whole list, as the lab's SPEC words it. The rest is the same. */
import { Effect, Schema } from "effect";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Program } from "../program/index.ts";
import { Archived, Found, Missing, Note, Notes, Saved } from "../programs/Notes.ts";
import { State } from "../state/index.ts";

const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const ids = Sequence.make("note-ids");
const undo = Undo.make("notes");

export const NotesAsList = Program.implement(Notes, {
  uses: [notes, ids, undo],
  handlers: {
    save: Effect.fnUntraced(function* ({ text }) {
      const note = new Note({ id: yield* Sequence.next(ids), text, archived: false });
      yield* State.update(notes, (all) => [...all, note]);
      return new Saved({ note });
    }),
    find: Effect.fnUntraced(function* ({ text }) {
      const held = (yield* State.get(notes)).filter((note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase()));
      return new Found({ text, notes: held });
    }),
    archive: Effect.fnUntraced(function* ({ id }) {
      const note = (yield* State.get(notes)).find((note) => note.id === id);
      if (note === undefined || note.archived) return new Missing({ id });
      const archived = new Note({ ...note, archived: true });
      yield* State.update(notes, (all) => all.map((each) => (each.id === id ? archived : each)));
      return new Archived({ note: archived });
    }),
    ...undo.handlers,
  },
});
