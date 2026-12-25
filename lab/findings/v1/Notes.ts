/**
 * One complete Notes program: the author API of `../author/` with the checked Undo of `../edits/`. This is the author's
 * page. It has no cast. What it had to give up is in `REPORT.md`.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../candidates/joined/lib/Sequence.ts";
import { Program, State } from "../author/kalfa.ts";
import * as Undo from "../edits/lib/Scoped.ts";

export const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
  pinned: Schema.Boolean,
});
const List = Schema.Array(Note);

export class EmptyNote extends Schema.TaggedError<EmptyNote>()("EmptyNote", {}) {}
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

export const Notes = Program.make("notes", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Note, error: EmptyNote }),
    Rpc.make("find", { payload: { text: Schema.String }, success: List }),
    Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing }),
    Rpc.make("pin", {
      payload: { id: Schema.Int, pinned: Schema.Boolean },
      success: Note,
      error: Missing,
    }),
    Rpc.make("undo", { payload: Undo.Edit, success: Undo.Undone }),
    Rpc.make("redo", { payload: Undo.Edit, success: Undo.Redone }),
  ),
  events: { saved: Schema.Struct({ id: Schema.Int }), archived: Schema.Struct({ id: Schema.Int }) },
  outputs: { active: List, nextUndo: Undo.Choice, nextRedo: Undo.Choice },
});

/** The Layer. `undo` is for the tests that compare ways to name an edit. An author writes `Undo.make("edits")`. */
export const notesLayer = (undo: Undo.Options = {}) =>
  Notes.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const ids = yield* Sequence.make("note-ids");
      const edits = (yield* Undo.make("edits", undo)).over([notes], { restores: [] });

      const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
      const change = Effect.fnUntraced(function* (id: number, to: Partial<typeof Note.Type>) {
        const note = (yield* active).find((note) => note.id === id);
        if (note === undefined) return yield* new Missing({ id });
        const next = { ...note, ...to };
        yield* State.update(notes, (all) => all.map((each) => (each.id === id ? next : each)));
        return next;
      });

      return {
        outputs: { active, nextUndo: edits.choice, nextRedo: edits.redoChoice },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            if (text.trim() === "") return yield* new EmptyNote();
            const note = { id: yield* ids.next, text, archived: false, pinned: false };
            yield* State.update(notes, (all) => [...all, note]);
            yield* Notes.emit("saved", { id: note.id });
            return note;
          }),
          find: ({ text }) =>
            Effect.map(active, (all) =>
              all.filter((note) => note.text.toLowerCase().includes(text.toLowerCase())),
            ),
          archive: Effect.fnUntraced(function* ({ id }) {
            const note = yield* change(id, { archived: true });
            yield* Notes.emit("archived", { id });
            return note;
          }),
          pin: ({ id, pinned }) => change(id, { pinned }),
          undo: ({ edit }) => edits.undoThe(edit),
          redo: ({ edit }) => edits.redoThe(edit),
        },
      };
    }),
  );
export const NotesLive = notesLayer();
