import { Effect, Schema } from "effect";
import { Cell, Process, Program } from "../kernel/index.ts";

const Note = Schema.Struct({ id: Schema.Int, text: Schema.String });
export const Matched = Schema.TaggedStruct("matched", { path: Schema.String, change: Schema.String, notes: Schema.Array(Note) });
export const Unmatched = Schema.TaggedStruct("unmatched", { path: Schema.String, change: Schema.String });
export const Repeated = Schema.TaggedStruct("repeated", { path: Schema.String, change: Schema.String });

const known = Cell.make("brief/notes", { schema: Schema.Array(Note), initial: [] });
const told = Cell.make("brief/told", { schema: Schema.String, initial: "" });

export const Brief = Program.make("brief", {
  inputs: {
    heard: Program.input(Schema.Struct({ notes: Schema.Array(Note) }), ({ notes }) => Cell.set(known, notes)),
    changed: Program.input(Schema.Struct({ path: Schema.String, change: Schema.String }), ({ path, change }) =>
      Effect.gen(function* () {
        const notes = (yield* Cell.get(known)).filter((note) => note.text.includes(path));
        if (notes.length === 0) return yield* Process.say(Unmatched, { path, change });
        const telling = JSON.stringify([change, notes]);
        const last = Cell.at(told, path);
        if ((yield* Cell.get(last)) === telling) return yield* Process.say(Repeated, { path, change });
        yield* Cell.set(last, telling);
        yield* Process.say(Matched, { path, change, notes });
      }),
    ),
  },
});
