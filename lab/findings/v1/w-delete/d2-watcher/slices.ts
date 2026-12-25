/**
 * DELETION 2, taken to its end: Notes where every library is a slice the handlers call. No library here uses
 * `Step.after`. The contract is the one of `./pages.ts`.
 */
import { Effect, Schema } from "effect";

import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import { State } from "../../candidate2/kalfa.ts";
import { Missing, Notes } from "./pages.ts";
import * as Slice from "./Slice.ts";
import * as UndoSlice from "./UndoSlice.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const Trail = Schema.Struct({
  full: Schema.Boolean,
  lines: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      states: Schema.Array(Schema.String),
      away: Schema.optionalKey(Schema.Literal(true)),
    }),
  ),
});
export const NotesSlices = Notes.toLayer(
  Effect.gen(function* () {
    const notes = yield* State.make("notes", {
      schema: Schema.Array(Note),
      defaultValue: () => [],
    });
    const ids = yield* Sequence.make("note-ids");
    const edits = yield* UndoSlice.make("edits", [notes]);
    const audit = yield* Slice.make("audit", {
      schema: Trail,
      init: () => ({ full: false, lines: [] }),
      over: [notes],
      fold: (trail, step) =>
        step.changed.length === 0
          ? trail
          : { full: false, lines: [...trail.lines, { name: step.name, states: step.changed }] },
    });
    const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
    return {
      outputs: {
        active,
        trail: audit.value,
        behind: Effect.succeed([]),
        ...edits.outputs,
      },
      reads: {
        find: ({ word }) =>
          Effect.map(active, (all) =>
            all
              .filter((note) => note.text.toLowerCase().split(/\W+/).includes(word.toLowerCase()))
              .map((note) => note.id),
          ),
      },
      inputs: {
        // Each handler is wrapped twice, by hand, in an order the author picks.
        save: audit.around(
          "save",
          edits.around(
            "save",
            Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
              const note = { id: yield* ids.next, text, archived: false };
              yield* State.update(notes, (all) => [...all, note]);
              yield* Notes.emit("saved", { id: note.id });
              return note;
            }),
          ),
        ),
        archive: audit.around(
          "archive",
          edits.around(
            "archive",
            Effect.fnUntraced(function* ({ id }: { readonly id: number }) {
              const note = (yield* active).find((note) => note.id === id);
              if (note === undefined) return yield* new Missing({ id });
              yield* State.update(notes, (all) =>
                all.map((each) => (each.id === id ? { ...each, archived: true } : each)),
              );
              return { ...note, archived: true };
            }),
          ),
        ),
        undo: audit.around("undo", edits.inputs.undo),
        redo: audit.around("redo", edits.inputs.redo),
      },
    };
  }),
);
