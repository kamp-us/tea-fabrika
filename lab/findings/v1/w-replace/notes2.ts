/**
 * A second code for the SAME contract: `Notes` of `../candidate2/pages.ts`, imported and not changed. Its state layout
 * differs: one state `book` that keeps archived notes apart, where the first code keeps one list `notes`.
 */
import { Effect, Schema } from "effect";

import * as Sequence from "../../../candidates/joined/lib/Sequence.ts";
import * as Undo from "../../edits/lib/Scoped.ts";
import * as Fold from "../candidate2/Fold.ts";
import { State } from "../candidate2/kalfa.ts";
import { Missing, Notes } from "../candidate2/pages.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
const Book = Schema.Struct({ live: List, shelved: List });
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
const Index = Schema.Record(Schema.String, Schema.Array(Schema.Number));
const index = (all: ReadonlyArray<typeof Note.Type>) => {
  const words: Record<string, Array<number>> = {};
  for (const note of all)
    for (const word of new Set(note.text.toLowerCase().split(/\W+/).filter(Boolean)))
      (words[word] ??= []).push(note.id);
  return words;
};

export interface How {
  /** What the second code says of the first one's `notes`. */
  readonly notes: "silent" | "retire" | "migrate";
  /** What it does about each library's saved state. `keep` runs the same library over the new state. */
  readonly undo: "keep" | "retire" | "silent";
  readonly folds: "keep" | "retire" | "silent";
}
export const secondLayer = (how: How) =>
  Notes.toLayer(
    Effect.gen(function* () {
      const book = yield* State.make("book", {
        schema: Book,
        defaultValue: () => ({ live: [], shelved: [] }),
        ...(how.notes === "migrate"
          ? {
              renamedFrom: ["notes"],
              migrations: {
                1: State.migration(List, (old) => ({
                  live: old.filter((note) => !note.archived),
                  shelved: old.filter((note) => note.archived),
                })),
              },
            }
          : {}),
      });
      if (how.notes === "retire") yield* State.retire("notes");
      const ids = yield* Sequence.make("note-ids");
      if (how.undo === "retire") yield* State.retire("edits");
      if (how.folds === "retire") {
        yield* State.retire("audit");
        yield* State.retire("search");
      }
      const edits =
        how.undo === "keep"
          ? (yield* Undo.make("edits")).over([book], { restores: [] })
          : undefined;
      const audit =
        how.folds === "keep"
          ? yield* Fold.make("audit", {
              schema: Trail,
              init: () => ({ full: false, lines: [] }),
              over: [book],
              fold: (trail, step) =>
                step.changed.length === 0
                  ? trail
                  : {
                      full: false,
                      lines: [
                        ...trail.lines,
                        {
                          name: step.name,
                          states: step.changed.toSorted(),
                          ...(step.away ? { away: true as const } : {}),
                        },
                      ],
                    },
            })
          : undefined;
      const search =
        how.folds === "keep"
          ? yield* Fold.make("search", {
              schema: Index,
              init: () => ({}),
              over: [book],
              fold: (_, step) => index((step.after.book as typeof Book.Type).live),
            })
          : undefined;
      const none = Effect.succeed({ _tag: "Empty" as const });
      return {
        outputs: {
          active: Effect.map(State.get(book), ({ live }) => live),
          trail: audit?.value ?? Effect.succeed({ full: false, lines: [] }),
          behind: Effect.succeed([]),
          ...(edits?.outputs ?? { nextUndo: none, nextRedo: none }),
        },
        reads: {
          find: ({ word }) =>
            Effect.gen(function* () {
              const words =
                search !== undefined && (yield* search.fresh)
                  ? yield* search.value
                  : index((yield* State.get(book)).live);
              return words[word.toLowerCase()] ?? [];
            }),
        },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const note = { id: yield* ids.next, text, archived: false };
            yield* State.update(book, ({ live, shelved }) => ({ live: [...live, note], shelved }));
            yield* Notes.emit("saved", { id: note.id });
            return note;
          }),
          archive: Effect.fnUntraced(function* ({ id }) {
            const { live } = yield* State.get(book);
            const note = live.find((note) => note.id === id);
            if (note === undefined) return yield* new Missing({ id });
            const gone = { ...note, archived: true };
            yield* State.update(book, ({ live, shelved }) => ({
              live: live.filter((each) => each.id !== id),
              shelved: [...shelved, gone],
            }));
            return gone;
          }),
          ...(edits?.inputs ?? {
            undo: () => Effect.succeed("blocked" as const),
            redo: () => Effect.succeed("blocked" as const),
          }),
        },
      };
    }),
  );
