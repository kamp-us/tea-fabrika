/** Notes as `notes.fab.ts` has it, with ids from Sequence and with Undo. */
import { Program, State } from "@kalfa/program";

import * as Sequence from "../libs/sequence.ts";
import * as Undo from "../libs/undo.ts";

const { Schema } = Program;
const Text = Schema.NonEmptyString;
const Note = Schema.Struct({ id: Schema.Int, text: Text, archived: Schema.Boolean });
type Note = typeof Note.Type;
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
const ids = Sequence.make(State.make("notes/ids", Sequence.last));
// The sequence is left out on purpose: an undone note's id is never given to another note.
const past = Undo.make(State.make("notes/undo", Undo.history), { states: [notes], keep: 20 });

const events = {
  saved: Note,
  found: Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }),
  archived: Note,
  missing: Schema.Struct({ id: Schema.Int }),
};
export const declaration = Program.make("notes", {
  args: {},
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    save: Schema.Struct({ text: Text }).annotate({ actions: ["save"], description: "Save a note." }),
    find: Schema.Struct({ text: Schema.String }).annotate({
      actions: ["find"],
      description: "Find active notes that hold some text.",
    }),
    archive: Schema.Struct({ id: Schema.Int }).annotate({ actions: ["archive"], description: "Put a note away." }),
    undo: Schema.Struct({}).annotate({ actions: ["undo"], description: "Take back the last change." }),
    redo: Schema.Struct({}).annotate({ actions: ["redo"], description: "Put back what was undone." }),
  },
  needs: [],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    save: ({ text }) =>
      past.step(
        Program.gen(function* () {
          const note: Note = { id: yield* ids.next, text, archived: false };
          yield* notes.update((all) => [...all, note]);
          yield* Program.emit(declaration, "saved", note);
        }),
      ),
    find: ({ text }) =>
      Program.gen(function* () {
        const held = (yield* notes).filter(
          (note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase()),
        );
        yield* Program.emit(declaration, "found", { text, notes: held });
      }),
    archive: ({ id }) =>
      past.step(
        Program.gen(function* () {
          const note = (yield* notes).find((each) => each.id === id && !each.archived);
          if (note === undefined) return yield* Program.emit(declaration, "missing", { id });
          const archived = { ...note, archived: true };
          yield* notes.update((all) => all.map((each) => (each.id === id ? archived : each)));
          yield* Program.emit(declaration, "archived", archived);
        }),
      ),
    undo: () => past.undo,
    redo: () => past.redo,
  },
});
