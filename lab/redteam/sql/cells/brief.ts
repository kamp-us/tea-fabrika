// Brief with typed cells only. It keeps the suite's two rules (see ../programs-aligned.ts).
import { Schema } from "effect";

import { Cell, Program, say } from "../../../contenders/sql/kernel.ts";
import { Matched, Repeated, Unmatched } from "../../../contenders/sql/programs/brief.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
const known = Cell.make("brief/known", Schema.Array(Note), { initial: [] });
const Told = Schema.NullOr(Schema.Struct({ change: Schema.String, notes: Schema.Array(Note) }));
const told = (path: string) => Cell.make(`brief/told/${path}`, Told, { initial: null }); // state per key: a cell per path

export const Brief = Program.make("brief", {
  inputs: {
    heard: Program.input(Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }), function* ({ text, notes }) {
      if (text === "") yield* Cell.set(known, notes);
    }),
    changed: Program.input(Schema.Struct({ path: Schema.String, change: Schema.String }), function* ({ path, change }) {
      const notes = (yield* Cell.get(known)).filter((note) => note.text.includes(path));
      const before = yield* Cell.get(told(path));
      if (before !== null && before.change === change && JSON.stringify(before.notes) === JSON.stringify(notes)) {
        return yield* say(Repeated, { path, change });
      }
      yield* Cell.set(told(path), { change, notes });
      if (notes.length === 0) return yield* say(Unmatched, { path, change });
      yield* say(Matched, { path, change, notes });
    }),
  },
});
