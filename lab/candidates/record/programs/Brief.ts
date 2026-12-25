import { Effect, Schema } from "effect";
import { Program } from "../program/index.ts";
import { State } from "../state/index.ts";
import { Note } from "./Notes.ts";

export class Matched extends Schema.TaggedClass<Matched>()("matched", { path: Schema.String, notes: Schema.Array(Note) }) {}
export class Unmatched extends Schema.TaggedClass<Unmatched>()("unmatched", { path: Schema.String }) {}
export class Repeated extends Schema.TaggedClass<Repeated>()("repeated", { path: Schema.String }) {}

/** Puts a changed path beside the notes about it. Both arrive through connections. */
export const Brief = Program.make("brief", {
  inputs: {
    heard: { text: Schema.String, notes: Schema.Array(Note) },
    changed: { path: Schema.String, change: Schema.String },
  },
  events: [Matched, Unmatched, Repeated],
});

/** Every active note, as of the last full list. */
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
/** What was told last about each path: the change, and the ids of its notes. */
const told = State.family("told", { schema: Schema.Struct({ change: Schema.String, notes: Schema.Array(Schema.Int) }) });

export const BriefImpl = Program.implement(Brief, {
  uses: [notes, told],
  handlers: {
    heard: Effect.fnUntraced(function* (found) {
      // Only an empty search finds every note.
      if (found.text === "") yield* State.set(notes, found.notes);
      return [];
    }),
    changed: Effect.fnUntraced(function* ({ change, path }) {
      const about = (yield* State.get(notes)).filter((note) => note.text.includes(path));
      const now = { change, notes: about.map((note) => note.id) };
      const last = yield* State.get(told(path));
      if (last?.change === change && last.notes.join() === now.notes.join()) return new Repeated({ path });
      yield* State.set(told(path), now);
      return about.length === 0 ? new Unmatched({ path }) : new Matched({ path, notes: about });
    }),
  },
});
