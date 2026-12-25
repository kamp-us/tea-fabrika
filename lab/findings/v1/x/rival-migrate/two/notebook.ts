/**
 * The notebook after a second storage change: the notes are one list again, in `notes`, each with its words.
 * The key `notes` comes back with a new shape. Two migrations stand: list to `byId`, then `byId` to the new list.
 */
import { Schema } from "effect";

import { fail, make, model } from "../Machine.ts";

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String });
const Kept = Schema.Struct({ text: Schema.String, words: Schema.Array(Schema.String) });
const Full = Schema.Struct({ ...Note.fields, words: Schema.Array(Schema.String) });
const m = model({ notes: Schema.Array(Full) });

const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .split(" ")
    .filter((part) => part !== "");

export const notebook = make("notebook", {
  model: m.fields,
  init: () => ({ notes: [] }),
  migrations: {
    1: {
      from: { notes: Schema.Array(Note) },
      to: ({ notes }: { notes: ReadonlyArray<typeof Note.Type> }) => ({
        byId: Object.fromEntries(
          notes.map(({ id, text }) => [String(id), { text, words: wordsOf(text) }]),
        ),
      }),
    },
    2: {
      from: { byId: Schema.Record(Schema.String, Kept) },
      to: ({ byId }: { byId: Readonly<Record<string, typeof Kept.Type>> }) => ({
        notes: Object.keys(byId)
          .map(Number)
          .sort((a, b) => a - b)
          .map((id) => ({ id, ...byId[String(id)]! })),
      }),
    },
  },
  events: { saved: Schema.Struct({ id: Schema.Number }) },
  inputs: {
    save: m.input({
      payload: { text: Schema.String },
      success: Note,
      error: Schema.Struct({ _tag: Schema.Literal("Empty") }),
      run: (model, { text }) => {
        if (text.trim() === "") return fail({ _tag: "Empty" as const });
        const note = { id: model.notes.length + 1, text };
        return {
          model: { notes: [...model.notes, { ...note, words: wordsOf(text) }] },
          answer: note,
          events: [["saved", { id: note.id }]],
        };
      },
    }),
  },
  outputs: {
    search: m.output(Schema.Array(Schema.Number), (model, { word }: { word: string }) =>
      model.notes.filter(({ text }) => text.includes(word)).map(({ id }) => id),
    ),
    notes: m.output(Schema.Array(Note), (model) =>
      model.notes.map(({ id, text }) => ({ id, text })),
    ),
    words: m.output(
      Schema.NullOr(Schema.Array(Schema.String)),
      (model, { id }: { id: number }) => model.notes.find((note) => note.id === id)?.words ?? null,
    ),
  },
});
