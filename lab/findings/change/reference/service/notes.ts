import { Effect, Schema } from "effect";

import { Program, State } from "../kernel/index.ts";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";

export const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
export type Note = typeof Note.Type;

export const notes = State.make("cards", {
  schema: Schema.Array(Note),
  defaultValue: () => [],
  formerly: ["notes"],
});
export const ids = Sequence.make("notes/ids");
const undo = Undo.make("notes/undo", { except: [ids.state] }); // an id is never reused, so undo leaves the counter

export const Notes = Program.make("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.NonEmptyString }),
    find: Schema.Struct({ text: Schema.String }),
    archive: Schema.Struct({ id: Schema.Int }),
    undo: Schema.Struct({}),
    redo: Schema.Struct({}),
  },
  events: {
    saved: Note,
    found: Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }),
    archived: Note,
    missing: Schema.Struct({ id: Schema.Int }),
    ...Undo.events,
  },
});

/** Read-only: it needs `notes` and not `State.Write`. */
export const active = Effect.map(notes, (all) => all.filter((note) => !note.archived));

export const NotesLive = Program.implement(Notes, {
  around: undo.track,
  inputs: {
    save: Effect.fnUntraced(function* ({ text }) {
      const note: Note = { id: yield* ids.next, text, archived: false };
      yield* notes.update((all) => [...all, note]);
      yield* Notes.say("saved", note);
    }),
    find: Effect.fnUntraced(function* ({ text }) {
      const held = (yield* active).filter((note) =>
        note.text.toLowerCase().includes(text.toLowerCase()),
      );
      yield* Notes.say("found", { text, notes: held });
    }),
    archive: Effect.fnUntraced(function* ({ id }) {
      const note = (yield* active).find((each) => each.id === id);
      if (note === undefined) return yield* Notes.say("missing", { id });
      const archived = { ...note, archived: true };
      yield* notes.update((all) => all.map((each) => (each.id === id ? archived : each)));
      yield* Notes.say("archived", archived);
    }),
    undo: () =>
      Effect.flatMap(undo.undo, (out) =>
        out ? Notes.say("undone", out) : Notes.say("nothing", {}),
      ),
    redo: () =>
      Effect.flatMap(undo.redo, (out) =>
        out ? Notes.say("redone", out) : Notes.say("nothing", {}),
      ),
  },
});
