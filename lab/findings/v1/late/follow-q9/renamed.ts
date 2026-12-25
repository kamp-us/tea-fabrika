/** The renamed layer, copied from `../q9-counter/rename.test.ts` so this folder stands alone. */
import { Effect, Schema } from "effect";
import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../../edits/lib/Scoped.ts";
import { State } from "../../candidate2/kalfa.ts";
import { Missing, Notes } from "../../candidate2/pages.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);

/** The new code. `name` is the state's name: "notes" changes nothing, "book" is a rename with no layout change. */
export const renamed = (name: "notes" | "book") =>
  Notes.toLayer(
    Effect.gen(function* () {
      const book = yield* State.make(name, {
        schema: List,
        defaultValue: () => [],
        ...(name === "book" ? { renamedFrom: ["notes"] } : {}),
      });
      const ids = yield* Sequence.make("note-ids");
      yield* State.retire("audit");
      yield* State.retire("search");
      const edits = (yield* Undo.make("edits")).over([book], { restores: [] });
      return {
        outputs: {
          active: Effect.map(State.get(book), (all) => all.filter((note) => !note.archived)),
          trail: Effect.succeed({ full: false, lines: [] }),
          behind: Effect.succeed([]),
          ...edits.outputs,
        },
        reads: { find: () => Effect.succeed([]) },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const note = { id: yield* ids.next, text, archived: false };
            yield* State.update(book, (all) => [...all, note]);
            yield* Notes.emit("saved", { id: note.id });
            return note;
          }),
          archive: Effect.fnUntraced(function* ({ id }) {
            const all = yield* State.get(book);
            const note = all.find((each) => each.id === id);
            if (note === undefined) return yield* new Missing({ id });
            const gone = { ...note, archived: true };
            yield* State.update(book, (each) => each.map((n) => (n.id === id ? gone : n)));
            return gone;
          }),
          ...edits.inputs,
        },
      } as any;
    }),
  );
