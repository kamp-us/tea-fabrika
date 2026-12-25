/**
 * The notebook: notes are saved and searched, and each note has its words. It knows nothing of Brief.
 * Storage: the notes are kept by id in `byId`, each with its words. A record saved in the old layout, one list in
 * `notes`, is moved by the kernel's migration when it opens, passed through `../Machine.ts`.
 */
import { Schema } from "effect";

import { fail, make, model } from "../Machine.ts";

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String });
const Kept = Schema.Struct({ text: Schema.String, words: Schema.Array(Schema.String) });
const m = model({ byId: Schema.Record(Schema.String, Kept) });
type Model = { readonly byId: Readonly<Record<string, typeof Kept.Type>> };

const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .split(" ")
    .filter((part) => part !== "");
const list = ({ byId }: Model) =>
  Object.keys(byId)
    .map(Number)
    .sort((a, b) => a - b)
    .map((id) => ({ id, text: byId[String(id)]!.text }));

export const notebook = make("notebook", {
  model: m.fields,
  init: () => ({ byId: {} }),
  migrations: {
    1: {
      from: { notes: Schema.Array(Note) },
      to: ({ notes }: { notes: ReadonlyArray<typeof Note.Type> }) => ({
        byId: Object.fromEntries(
          notes.map(({ id, text }) => [String(id), { text, words: wordsOf(text) }]),
        ),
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
        const note = { id: Object.keys(model.byId).length + 1, text };
        return {
          model: { byId: { ...model.byId, [String(note.id)]: { text, words: wordsOf(text) } } },
          answer: note,
          events: [["saved", { id: note.id }]],
        };
      },
    }),
  },
  outputs: {
    /** A pure read: it writes nothing, so it leaves no trace. */
    search: m.output(Schema.Array(Schema.Number), (model, { word }: { word: string }) =>
      list(model)
        .filter(({ text }) => text.includes(word))
        .map(({ id }) => id),
    ),
    notes: m.output(Schema.Array(Note), (model) => list(model)),
    /** An output cannot fail with a declared error on this API, so `null` stands for "no such note". */
    words: m.output(
      Schema.NullOr(Schema.Array(Schema.String)),
      (model, { id }: { id: number }) => model.byId[String(id)]?.words ?? null,
    ),
  },
});
