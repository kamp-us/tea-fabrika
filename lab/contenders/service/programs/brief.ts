import { Effect, Schema } from "effect";

import { Program, State } from "../kernel/index.ts";

const Path = Schema.NonEmptyString;
const Note = Schema.Struct({ id: Schema.Int, text: Schema.NonEmptyString, archived: Schema.Boolean });
const Told = Schema.Struct({ change: Schema.NonEmptyString, notes: Schema.Array(Schema.Int) });

/** Every active note, as of the last full list. */
const notes = State.make("brief/notes", { schema: Schema.Array(Note), defaultValue: () => [] });
/** The last change told of each path, and its notes then. */
const told = State.family("brief/told", { schema: Schema.NullOr(Told), defaultValue: () => null });

export const Brief = Program.make("brief", {
  inputs: {
    heard: Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }),
    changed: Schema.Struct({ path: Path, change: Schema.NonEmptyString }),
  },
  events: {
    matched: Schema.Struct({ path: Path, notes: Schema.Array(Note) }),
    unmatched: Schema.Struct({ path: Path }),
    repeated: Schema.Struct({ path: Path }),
  },
});

export const BriefLive = Program.implement(Brief, {
  inputs: {
    // A search for some text is left out: only the full list replaces what Brief knows.
    heard: (found) => (found.text === "" ? notes.set(found.notes) : Effect.void),
    changed: Effect.fnUntraced(function* ({ path, change }) {
      const about = (yield* notes).filter((note) => note.text.includes(path));
      const ids = about.map((note) => note.id);
      const last = yield* told(path);
      yield* told(path).set({ change, notes: ids });
      if (last?.change === change && last.notes.join() === ids.join())
        return yield* Brief.say("repeated", { path });
      if (about.length === 0) return yield* Brief.say("unmatched", { path });
      yield* Brief.say("matched", { path, notes: about });
    }),
  },
});
