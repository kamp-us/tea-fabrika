/**
 * The notebook: notes are saved and searched, and each note has its words. It knows nothing of Brief.
 * Storage: the notes are kept by id in `byId`, each with its words. The old layout, one list in `notes`, is still
 * read: while `byId` is missing, the notes come from the old list. The first save writes `byId`.
 */
import { Schema } from "effect";

import { fail, make, model } from "../../../../rival/Machine.ts";

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String });
const Kept = Schema.Struct({ text: Schema.String, words: Schema.Array(Schema.String) });
const m = model({
  /** The old layout. Read only, never written again. It stays in a record that had it. */
  notes: Schema.optionalKey(Schema.Array(Note)),
  byId: Schema.optionalKey(Schema.Record(Schema.String, Kept)),
});
type Kept = { readonly text: string; readonly words: ReadonlyArray<string> };
type Saved = {
  readonly notes?: ReadonlyArray<{ readonly id: number; readonly text: string }>;
  readonly byId?: Readonly<Record<string, Kept>>;
};

const wordsOf = (text: string): ReadonlyArray<string> =>
  text
    .toLowerCase()
    .split(" ")
    .filter((part) => part !== "");

/** The notes by id. Before the first save of this version, they are built from the old list. */
const load = (saved: Saved): Readonly<Record<string, Kept>> =>
  saved.byId ??
  Object.fromEntries(
    (saved.notes ?? []).map(({ id, text }) => [String(id), { text, words: wordsOf(text) }]),
  );
const list = (saved: Saved) => {
  const kept = load(saved);
  return Object.keys(kept)
    .map(Number)
    .sort((a, b) => a - b)
    .map((id) => ({ id, text: kept[String(id)]!.text }));
};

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
        const kept = load(model);
        const note = { id: Object.keys(kept).length + 1, text };
        return {
          model: { byId: { ...kept, [String(note.id)]: { text, words: wordsOf(text) } } },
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
      (model, { id }: { id: number }) => load(model)[String(id)]?.words ?? null,
    ),
  },
});
