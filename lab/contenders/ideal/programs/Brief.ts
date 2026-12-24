import { Schema } from "effect";
import { Program, State } from "../kalfa/index.ts";
import { Found, Note } from "./Notes.ts";
import { Changed } from "./Watch.ts";

const Path = Schema.NonEmptyString;
export class Matched extends Schema.TaggedClass<Matched>()("matched", { path: Path, notes: Schema.Array(Note) }) {}
export class Unmatched extends Schema.TaggedClass<Unmatched>()("unmatched", { path: Path }) {}
export class Repeated extends Schema.TaggedClass<Repeated>()("repeated", { path: Path }) {}

/** Every active note, as of the last full list. */
const notes = State.make("brief/notes", { schema: Schema.Array(Note), initial: [] });
/** The last change told of each path, and its notes then. */
const told = State.make("brief/told", {
  schema: Schema.Record(Schema.String, Schema.Struct({ change: Schema.String, notes: Schema.Array(Schema.Int) })),
  initial: {},
});

/** Puts a changed path beside the notes about it. Both arrive through connections. */
export const Brief = Program.make("brief", {
  heard: Program.input(
    { payload: Found, says: [], description: "Take the full list of active notes. A search for some text is left out." },
    function* (found) {
      if (found.text === "") yield* State.set(notes, found.notes);
    },
  ),
  changed: Program.input(
    { payload: Changed, says: [Matched, Unmatched, Repeated], description: "Say that a path changed, and in which change." },
    function* ({ path, change }) {
      const about = (yield* State.get(notes)).filter((note) => note.text.includes(path));
      const ids = about.map((note) => note.id);
      const last = (yield* State.get(told))[path];
      yield* State.update(told, (all) => ({ ...all, [path]: { change, notes: ids } }));
      if (last?.change === change && last.notes.join() === ids.join()) return new Repeated({ path });
      return about.length === 0 ? new Unmatched({ path }) : new Matched({ path, notes: about });
    },
  ),
});
