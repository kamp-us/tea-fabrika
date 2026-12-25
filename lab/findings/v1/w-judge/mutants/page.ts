/**
 * The code of Notes from `candidate2/pages.ts`, copied, with the Undo library as a parameter so a broken copy of the
 * library can be put in. Mistakes of the page itself sit behind flags.
 */
import { Effect, Schema } from "effect";

import * as Sequence from "../../../../candidates/joined/lib/Sequence.ts";
import type * as Scoped from "../../../edits/lib/Scoped.ts";
import * as Fold from "../../candidate2/Fold.ts";
import { State } from "../../candidate2/kalfa.ts";
import { Missing, Notes } from "../../candidate2/pages.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const List = Schema.Array(Note);
const Line = Schema.Struct({
  name: Schema.String,
  states: Schema.Array(Schema.String),
  away: Schema.optionalKey(Schema.Literal(true)),
});
const Trail = Schema.Struct({ full: Schema.Boolean, lines: Schema.Array(Line) });
const wordsOf = (text: string) => [
  ...new Set(
    text
      .toLowerCase()
      .split(/\W+/)
      .filter((word) => word !== ""),
  ),
];
const Index = Schema.Record(Schema.String, Schema.Array(Schema.Number));
const index = (all: ReadonlyArray<typeof Note.Type>) => {
  const words: Record<string, Array<number>> = {};
  for (const note of all)
    if (!note.archived) for (const word of wordsOf(note.text)) (words[word] ??= []).push(note.id);
  return words;
};
export interface Planted {
  /** PLANTED: `saved` is said twice for every third note. */
  readonly doubleEvent?: boolean;
  /** PLANTED: the read trusts the search index even when it is behind, and the index skips a step that only archives. */
  readonly staleFind?: boolean;
  /** PLANTED: archive answers the note as it was, not archived. */
  readonly archiveReply?: boolean;
}
export const notesLayerWith = (
  Undo: Pick<typeof Scoped, "make">,
  { archiveReply = false, doubleEvent = false, staleFind = false }: Planted = {},
) =>
  Notes.toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const ids = yield* Sequence.make("note-ids");
      const edits = (yield* Undo.make("edits")).over([notes], { restores: [] });
      const audit = yield* Fold.make("audit", {
        schema: Trail,
        init: () => ({ full: false, lines: [] }),
        over: [notes],
        fold: (trail, step) => {
          if (step.changed.length === 0) return trail;
          return {
            full: false,
            lines: [
              ...trail.lines,
              {
                name: step.name,
                states: step.changed.toSorted(),
                ...(step.away ? { away: true as const } : {}),
              },
            ],
          };
        },
      });
      const search = yield* Fold.make("search", {
        schema: Index,
        init: () => ({}),
        over: [notes],
        fold: (old, step) =>
          staleFind && step.name === "undo"
            ? old
            : index(step.after.notes as ReadonlyArray<typeof Note.Type>),
      });
      const active = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
      return {
        outputs: {
          active,
          trail: audit.value,
          behind: Effect.map(audit.behind, (behind) => (behind ? ["audit"] : [])),
          ...edits.outputs,
        },
        reads: {
          find: ({ word }) =>
            Effect.gen(function* () {
              const words = (yield* search.fresh)
                ? yield* search.value
                : index(yield* State.get(notes));
              return words[word.toLowerCase()] ?? [];
            }),
        },
        inputs: {
          save: Effect.fnUntraced(function* ({ text }) {
            const note = { id: yield* ids.next, text, archived: false };
            yield* State.update(notes, (all) => [...all, note]);
            yield* Notes.emit("saved", { id: note.id });
            if (doubleEvent && note.id % 3 === 0) yield* Notes.emit("saved", { id: note.id });
            return note;
          }),
          archive: Effect.fnUntraced(function* ({ id }) {
            const note = (yield* active).find((note) => note.id === id);
            if (note === undefined) return yield* new Missing({ id });
            yield* State.update(notes, (all) =>
              all.map((each) => (each.id === id ? { ...each, archived: true } : each)),
            );
            return { ...note, archived: !archiveReply };
          }),
          ...edits.inputs,
        },
      };
    }),
  );
