/** The notebook: notes are saved and searched. It knows nothing of Brief. */
import { Schema } from "effect";

import { fail, make, model } from "../../../rival/Machine.ts";

export const Note = Schema.Struct({ id: Schema.Number, text: Schema.String });
const m = model({ notes: Schema.Array(Note) });

export const notebook = make("notebook", {
  model: m.fields,
  init: () => ({ notes: [] }),
  // `saved` is the announcement of the spec. `wrote` is the feed for a listener: a note as it now reads.
  events: { saved: Schema.Struct({ id: Schema.Number }), wrote: Note },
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
      run: (model, note) => {
        if (note.text.trim() === "") return fail({ _tag: "Empty" as const });
        if (!model.notes.some(({ id }) => id === note.id)) return fail({ _tag: "NoNote" as const });
        return {
          model: { notes: model.notes.map((old) => (old.id === note.id ? note : old)) },
          answer: note,
          events: [["wrote", note]],
        };
      },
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
