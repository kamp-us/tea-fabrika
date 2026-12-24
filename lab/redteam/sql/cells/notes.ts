// Notes with typed cells only: no table, no migration, no SQL.
import { Schema } from "effect";

import { Cell, Program, say } from "../../../contenders/sql/kernel.ts";
import * as Undo from "../../../contenders/sql/lib/undo.ts";
import { Archived, Found, Missing, Saved } from "../../../contenders/sql/programs/notes.ts";

const Kept = Schema.Struct({ id: Schema.Int, text: Schema.String, archived: Schema.Boolean });
const notes = Cell.make("notes/notes", Schema.Array(Kept), { initial: [] });
const last = Cell.make("notes/last", Schema.Int, { initial: 0 });
// Undo knows tables, not cells. It can take all cells or none, so here the ids go back too: see cells.test.ts.
const undo = Undo.make({ tables: [Cell.table] });

export const Notes = Program.make("notes", {
  uses: [undo],
  inputs: {
    save: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
      const id = yield* Cell.update(last, (n) => n + 1);
      yield* Cell.update(notes, (all) => [...all, { id, text, archived: false }]);
      yield* say(Saved, { note: { id, text } });
    }),
    find: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
      const all = yield* Cell.get(notes);
      yield* say(Found, {
        text,
        notes: all.filter((note) => !note.archived && note.text.includes(text)).map(({ id, text }) => ({ id, text })),
      });
    }),
    archive: Program.input(Schema.Struct({ id: Schema.Int }), function* ({ id }) {
      const all = yield* Cell.get(notes);
      const note = all.find((each) => each.id === id && !each.archived);
      if (note === undefined) return yield* say(Missing, { id });
      yield* Cell.set(notes, all.map((each) => (each === note ? { ...each, archived: true } : each)));
      yield* say(Archived, { note: { id, text: note.text } });
    }),
    ...undo.inputs,
  },
});
export { Found };
