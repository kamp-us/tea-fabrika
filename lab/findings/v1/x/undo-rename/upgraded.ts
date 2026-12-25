/**
 * The Notes program of candidate 2 after an upgrade, from `../../late/q9-counter/rename.test.ts`, with three knobs:
 * the name of the state, a migration of its layout, and the options of the Undo library (the mended copy).
 */
import { Effect, Schema } from "effect";

import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import { State } from "../../candidate2/kalfa.ts";
import { Missing, Notes } from "../../candidate2/pages.ts";
import * as Undo from "./edits/lib/Scoped.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
type Note = typeof Note.Type;
const List = Schema.Array(Note);
const Wrapped = Schema.Struct({ items: List });

export interface Upgrade {
  readonly name: "notes" | "book";
  /** `reverse`: the newest note comes first, the schema is the same. `wrap`: the list moves into `{ items }`. */
  readonly layout?: "same" | "reverse" | "wrap";
  readonly undo?: Undo.Options;
  /** A later version of the code, whose author took the `renamedFrom` line out again. */
  readonly forgets?: boolean;
}

export const upgraded = ({ forgets = false, layout = "same", name, undo }: Upgrade) =>
  Notes.toLayer(
    Effect.gen(function* () {
      const renamedFrom = name === "book" && !forgets ? { renamedFrom: ["notes"] } : {};
      const book: State.State<any> =
        layout === "wrap"
          ? yield* State.make(name, {
              schema: Wrapped,
              defaultValue: () => ({ items: [] }),
              ...renamedFrom,
              migrations: { 1: State.migration(List, (old) => ({ items: old })) },
            })
          : yield* State.make(name, {
              schema: List,
              defaultValue: () => [],
              ...renamedFrom,
              ...(layout === "reverse"
                ? { migrations: { 1: State.migration(List, (old) => old.toReversed()) } }
                : {}),
            });
      const list = (value: any): ReadonlyArray<Note> => (layout === "wrap" ? value.items : value);
      const put = (value: any, all: ReadonlyArray<Note>) =>
        layout === "wrap" ? { ...value, items: all } : all;
      const ids = yield* Sequence.make("note-ids");
      yield* State.retire("audit");
      yield* State.retire("search");
      const edits = (yield* Undo.make("edits", undo)).over([book], { restores: [] });
      return {
        outputs: {
          active: Effect.map(State.get(book), (all) => list(all).filter((note) => !note.archived)),
          trail: Effect.succeed({ full: false, lines: [] }),
          behind: Effect.succeed([]),
          ...edits.outputs,
        },
        reads: { find: () => Effect.succeed([]) },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
            const note = { id: yield* ids.next, text, archived: false };
            yield* State.update(book, (all) =>
              put(all, layout === "reverse" ? [note, ...list(all)] : [...list(all), note]),
            );
            yield* Notes.emit("saved", { id: note.id });
            return note;
          }),
          archive: Effect.fnUntraced(function* ({ id }: { readonly id: number }) {
            const all = yield* State.get(book);
            const note = list(all).find((each) => each.id === id);
            if (note === undefined) return yield* new Missing({ id });
            const gone = { ...note, archived: true };
            yield* State.update(book, (each) =>
              put(
                each,
                list(each).map((n) => (n.id === id ? gone : n)),
              ),
            );
            return gone;
          }),
          ...edits.inputs,
        },
      } as any;
    }),
  );
