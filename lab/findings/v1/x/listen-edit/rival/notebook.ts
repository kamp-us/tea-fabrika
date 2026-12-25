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
    /**
     * Says `wrote` for the first note past `after`, and answers its id, or `null` when there is none. For a record
     * from before a listener. One note for each message: all of them in one step can be too big to keep.
     */
    retell: m.input({
      payload: { after: Schema.Number },
      success: Schema.NullOr(Schema.Number),
      run: (model, { after }) => {
        const note = model.notes.find(({ id }) => id > after);
        return { answer: note?.id ?? null, events: note === undefined ? [] : [["wrote", note]] };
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
