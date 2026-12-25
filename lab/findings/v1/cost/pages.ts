/**
 * Q9. The same notebook five ways, to see what one save costs as the list grows:
 * `plain` (one list, no library), `undo`, `fold` (a search index as a fold), `both`, and `keyed` (one state for each
 * note, in a family, with the ids in a list).
 */
import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import * as Fold from "../candidate2/Fold.ts";
import { Program, State } from "../candidate2/kalfa.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, pinned: Schema.Boolean });
const List = Schema.Array(Note);
export const Book = Program.make("book", {
  inputs: RpcGroup.make(
    Rpc.make("save", { payload: { text: Schema.String }, success: Schema.Int }),
    Rpc.make("pin", { payload: { id: Schema.Int }, success: Schema.Boolean }),
  ),
  reads: RpcGroup.make(
    Rpc.make("one", { payload: { id: Schema.Int }, success: Schema.UndefinedOr(Note) }),
  ),
  outputs: { count: Schema.Int },
});
export type Way =
  | "plain"
  | "undo"
  | "undo-50"
  | "fold"
  | "both"
  | "keyed"
  | "keyed-undo"
  | "keyed-undo-50";
const Index = Schema.Record(Schema.String, Schema.Array(Schema.Number));

export const bookLayer = (way: Way) =>
  Book.toLayer(
    Effect.gen(function* () {
      const ids = yield* Sequence.make("ids");
      if (way === "keyed" || way === "keyed-undo" || way === "keyed-undo-50") {
        const note = yield* State.family("note", {
          schema: Schema.UndefinedOr(Note),
          defaultValue: () => undefined,
        });
        const count = yield* State.make("count", { schema: Schema.Int, defaultValue: () => 0 });
        if (way !== "keyed")
          (yield* Undo.make("edits", way === "keyed-undo-50" ? { keep: 50 } : {})).over([count], {
            restores: [],
            family: [note],
          });
        return {
          outputs: { count: State.get(count) },
          reads: { one: ({ id }) => State.get(note(String(id))) },
          inputs: {
            save: Effect.fnUntraced(function* ({ text }) {
              const id = yield* ids.next;
              yield* State.set(note(String(id)), { id, text, pinned: false });
              yield* State.update(count, (n) => n + 1);
              return id;
            }),
            pin: Effect.fnUntraced(function* ({ id }) {
              yield* State.update(note(String(id)), (old) =>
                old === undefined ? old : { ...old, pinned: true },
              );
              return true;
            }),
          },
        };
      }
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      if (way === "undo" || way === "undo-50" || way === "both")
        (yield* Undo.make("edits", way === "undo-50" ? { keep: 50 } : {})).over([notes], {
          restores: [],
        });
      if (way === "fold" || way === "both")
        yield* Fold.make("search", {
          schema: Index,
          init: () => ({}),
          over: [notes],
          fold: (index, step) => {
            // The fold adds the words of what is new. It does not read the whole list.
            const [before, after] = [
              step.before.notes as ReadonlyArray<typeof Note.Type>,
              step.after.notes as ReadonlyArray<typeof Note.Type>,
            ];
            const next = { ...index };
            for (const note of after.slice(before.length))
              for (const word of note.text.split(" "))
                next[word] = [...(next[word] ?? []), note.id];
            return next;
          },
        });
      return {
        outputs: { count: Effect.map(State.get(notes), (all) => all.length) },
        reads: {
          one: ({ id }) =>
            Effect.map(State.get(notes), (all) => all.find((note) => note.id === id)),
        },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const id = yield* ids.next;
            yield* State.update(notes, (all) => [...all, { id, text, pinned: false }]);
            return id;
          }),
          pin: Effect.fnUntraced(function* ({ id }) {
            yield* State.update(notes, (all) =>
              all.map((note) => (note.id === id ? { ...note, pinned: true } : note)),
            );
            return true;
          }),
        },
      };
    }),
  );
