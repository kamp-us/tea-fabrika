/**
 * The notebook: notes are saved and searched. It knows nothing of Brief.
 * The changed layout: notes are kept by id, each with its words. The old list `notes` is still read, so a record
 * saved by the old version opens. The first save on an old record moves the list into `byId`.
 */
import { Schema } from "effect";

import { fail, make, model } from "../../../../rival/Machine.ts";

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String });
const Kept = Schema.Struct({
  id: Schema.Number,
  text: Schema.String,
  words: Schema.Array(Schema.String),
});
const m = model({
  /** The old layout. Empty once a save has moved it into `byId`. Missing in a record that was never old. */
  notes: Schema.optionalKey(Schema.Array(Note)),
  /** The new layout. Missing in a record that only the old version wrote. */
  byId: Schema.optionalKey(Schema.Record(Schema.String, Kept)),
});
type M = Schema.Struct<typeof m.fields>["Type"];

const wordsOf = (text: string) =>
  text
    .toLowerCase()
    .split(" ")
    .filter((word) => word !== "");
/** Every note in the new layout, whichever version saved it. */
const kept = (model: M): Record<string, typeof Kept.Type> => ({
  ...Object.fromEntries(
    (model.notes ?? []).map(({ id, text }) => [String(id), { id, text, words: wordsOf(text) }]),
  ),
  ...model.byId,
});
/** Oldest first. */
const listed = (model: M) => Object.values(kept(model)).toSorted((a, b) => a.id - b.id);

export const notebook = make("notebook", {
  model: m.fields,
  init: () => ({ byId: {} }),
  events: { saved: Schema.Struct({ id: Schema.Number }) },
  inputs: {
    save: m.input({
      payload: { text: Schema.String },
      success: Note,
      error: Schema.Struct({ _tag: Schema.Literal("Empty") }),
      run: (model, { text }) => {
        if (text.trim() === "") return fail({ _tag: "Empty" as const });
        const all = kept(model);
        const note = { id: Object.keys(all).length + 1, text };
        return {
          model: {
            notes: [],
            byId: { ...all, [String(note.id)]: { ...note, words: wordsOf(text) } },
          },
          answer: note,
          events: [["saved", { id: note.id }]],
        };
      },
    }),
  },
  outputs: {
    /** A pure read: it writes nothing, so it leaves no trace. */
    search: m.output(Schema.Array(Schema.Number), (model, { word }: { word: string }) =>
      listed(model)
        .filter(({ text }) => text.includes(word))
        .map(({ id }) => id),
    ),
    notes: m.output(Schema.Array(Note), (model) =>
      listed(model).map(({ id, text }) => ({ id, text })),
    ),
    /** `null` when there is no such note. An output cannot fail, so `open.ts` turns `null` into `NoNote`. */
    words: m.output(
      Schema.NullOr(Schema.Array(Schema.String)),
      (model, { id }: { id: number }) => kept(model)[String(id)]?.words ?? null,
    ),
  },
});
