/**
 * One notebook, one list in one state, three ways: `plain` (no library), `original` (the Undo library as it is) and
 * `keyed` (the copy that keeps one small state for each edit). `seed` writes many notes in one step, and `flip`
 * changes one note, so that the size of the notebook and the depth of the history can be set apart.
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Original from "../../edits/lib/Scoped.ts";
import { Program, State } from "../candidate2/kalfa.ts";
import * as Keyed from "./lib/Keyed.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, pinned: Schema.Boolean });
const List = Schema.Array(Note);
export const Book = Program.make("book", {
  inputs: RpcGroup.make(
    Rpc.make("seed", { payload: { count: Schema.Int }, success: Schema.Int }),
    Rpc.make("save", { payload: { text: Schema.String }, success: Schema.Int }),
    Rpc.make("flip", { payload: { id: Schema.Int }, success: Schema.Boolean }),
    Rpc.make("undo", { payload: Original.Edit, success: Original.Undone }),
    Rpc.make("redo", { payload: Original.Edit, success: Original.Redone }),
  ),
  outputs: { count: Schema.Int, nextUndo: Original.Choice, nextRedo: Original.Choice },
});
/** `keyed-no-marks` is only to see what the marks cost. It changes the meaning: a change made without the library is not seen. */
export type Way = "plain" | "original" | "keyed" | "keyed-no-marks";

export const bookLayer = (way: Way) =>
  Book.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const library = way === "original" ? Original : Keyed;
      const edits =
        way === "plain"
          ? undefined
          : (yield* library.make("edits", way === "keyed-no-marks" ? { marks: false } : {})).over(
              [notes],
              { restores: [] },
            );
      const empty = Effect.succeed({ _tag: "Empty" as const });
      return {
        outputs: {
          count: Effect.map(State.get(notes), (all) => all.length),
          nextUndo: edits?.choice ?? empty,
          nextRedo: edits?.redoChoice ?? empty,
        },
        reads: {},
        inputs: {
          seed: Effect.fnUntraced(function* ({ count }) {
            yield* State.update(notes, (all) => [
              ...all,
              ...Array.from({ length: count }, (_, i) => ({
                id: all.length + i + 1,
                text: `note number ${all.length + i}`,
                pinned: false,
              })),
            ]);
            return count;
          }),
          save: Effect.fnUntraced(function* ({ text }) {
            const id = (yield* State.get(notes)).length + 1;
            yield* State.update(notes, (all) => [...all, { id, text, pinned: false }]);
            return id;
          }),
          flip: Effect.fnUntraced(function* ({ id }) {
            yield* State.update(notes, (all) =>
              all.map((note) => (note.id === id ? { ...note, pinned: !note.pinned } : note)),
            );
            return true;
          }),
          undo: ({ edit }) => edits?.undoThe(edit) ?? Effect.succeed("changed" as const),
          redo: ({ edit }) => edits?.redoThe(edit) ?? Effect.succeed("changed" as const),
        },
      };
    }),
  );
