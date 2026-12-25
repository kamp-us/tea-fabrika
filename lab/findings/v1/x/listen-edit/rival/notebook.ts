/** The notebook: notes are saved and searched. It knows nothing of Brief. */
import { Schema } from "effect";

import { fail, make, model } from "../../../rival/Machine.ts";

export const Note = Schema.Struct({ id: Schema.Number, text: Schema.String });
const m = model({ notes: Schema.Array(Note) });

export const notebook = make("notebook", {
  model: m.fields,
  init: () => ({ notes: [] }),
  // `saved` and `edited` are the spec's announcements. `wrote` is the feed for a listener: a note as it now reads.
  events: {
    saved: Schema.Struct({ id: Schema.Number }),
    edited: Schema.Struct({ id: Schema.Number }),
    wrote: Note,
  },
  inputs: {
    save: m.input({
      payload: { text: Schema.String },
      success: Note,
      error: Schema.Struct({ _tag: Schema.Literal("Empty") }),
      run: (model, { text }) => {
        if (text.trim() === "") return fail({ _tag: "Empty" as const });
        const note = { id: model.notes.length + 1, text };
        return {
          model: { notes: [...model.notes, note] },
          answer: note,
          events: [
            ["saved", { id: note.id }],
            ["wrote", note],
          ],
        };
      },
    }),
    edit: m.input({
      payload: { id: Schema.Number, text: Schema.String },
      success: Note,
      error: Schema.Struct({ _tag: Schema.Literals(["Empty", "NoNote"]) }),
      run: (model, { id, text }) => {
        if (!model.notes.some((note) => note.id === id)) return fail({ _tag: "NoNote" as const });
        if (text.trim() === "") return fail({ _tag: "Empty" as const });
        const note = { id, text };
        return {
          model: { notes: model.notes.map((old) => (old.id === id ? note : old)) },
          answer: note,
          events: [
            ["edited", { id }],
            ["wrote", note],
          ],
        };
      },
    }),
    /** Says `wrote` for every note, for a record from before a listener. The host sends it once, under one fixed id. */
    retell: m.input({
      payload: {},
      success: Schema.Struct({}),
      run: (model) => ({ answer: {}, events: model.notes.map((note) => ["wrote", note] as const) }),
    }),
  },
  outputs: {
    /** A pure read: it writes nothing, so it leaves no trace. */
    search: m.output(Schema.Array(Schema.Number), (model, { word }: { word: string }) =>
      model.notes.filter(({ text }) => text.includes(word)).map(({ id }) => id),
    ),
    notes: m.output(Schema.Array(Note), (model) => model.notes),
  },
});
