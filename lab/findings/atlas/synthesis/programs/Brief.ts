import { Effect, Schema } from "effect";
import { Program, State } from "../kalfa/index.ts";
import { Found, Note } from "./Notes.ts";
import { Changed } from "./Watch.ts";

const Path = Schema.NonEmptyString;
export class Matched extends Schema.TaggedClass<Matched>()("matched", { path: Path, notes: Schema.Array(Note) }) {}
export class Unmatched extends Schema.TaggedClass<Unmatched>()("unmatched", { path: Path }) {}
export class Repeated extends Schema.TaggedClass<Repeated>()("repeated", { path: Path }) {}

/** Every active note, as of the last full list. */
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
/** The last change told of each path, and its notes then. */
const told = State.family("told", { schema: Schema.Struct({ change: Schema.String, notes: Schema.Array(Schema.Int) }), defaultValue: () => ({ change: "", notes: [] }) });

/** Puts a changed path beside the notes about it. Both arrive through connections. */
export const Brief = Program.make("brief", {
  states: [notes, told],
  inputs: {
    // An answer to a search is left out: only the full list replaces what Brief knows.
    heard: Program.input({ payload: Found, says: [] }, function* (found) {
      yield* found.text === "" ? State.set(notes, found.notes) : Effect.void;
    }),
    changed: Program.input({ payload: Changed, says: [Matched, Unmatched, Repeated] }, function* ({ path, change }) {
      const about = (yield* State.get(notes)).filter((note) => note.text.includes(path));
      const ids = about.map((note) => note.id);
      const last = yield* State.get(told(path));
      yield* State.set(told(path), { change, notes: ids });
      if (last.change === change && last.notes.join() === ids.join()) return yield* Program.say(new Repeated({ path }));
      yield* Program.say(about.length === 0 ? new Unmatched({ path }) : new Matched({ path, notes: about }));
    }),
  },
});
