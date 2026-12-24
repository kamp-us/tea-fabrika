import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Path = Schema.NonEmptyString;
const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
});
const Told = Schema.Struct({
  path: Path,
  change: Schema.NonEmptyString,
  notes: Schema.Array(Schema.Int),
});
/** Every active note, as of the last full list. */
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
/** The last change told of each path, and its notes then. */
const told = State.make("told", { schema: Schema.Array(Told), defaultValue: () => [] });

const say = (text: string) => ({ _tag: "notice" as const, text });
const events = {
  matched: Program.say(Schema.Struct({ path: Path, notes: Schema.Array(Note) }), (match) =>
    say(
      `${match.path} changed, and you noted: ${match.notes.map((note) => note.text).join(" · ")}`,
    ),
  ),
  unmatched: Program.say(Schema.Struct({ path: Path }), ({ path }) =>
    say(`${path} changed, and no note is about it`),
  ),
  repeated: Program.say(Schema.Struct({ path: Path }), ({ path }) =>
    say(`${path}: nothing new since last time`),
  ),
};
/** Puts a changed path beside the notes about it. The notes come from the job that keeps them, through a connection. */
export const declaration = Program.make("brief", {
  args: {},
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    heard: Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }).annotate({
      actions: ["heard"],
      description: "Take the full list of active notes. A search for some text is left out.",
    }),
    changed: Schema.Struct({ path: Path, change: Schema.NonEmptyString }).annotate({
      actions: ["changed"],
      description: "Say that a path changed, and in which change, such as a commit.",
    }),
  },
  needs: [],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    heard: (found) => (found.text === "" ? notes.set(found.notes) : Program.gen(function* () {})),
    changed: ({ path, change }) =>
      Program.gen(function* () {
        const about = (yield* notes).filter((note) => note.text.includes(path));
        const ids = about.map((note) => note.id);
        const before = yield* told;
        const last = before.find((each) => each.path === path);
        yield* told.set([
          ...before.filter((each) => each.path !== path),
          { path, change, notes: ids },
        ]);
        if (last?.change === change && last.notes.join() === ids.join())
          return yield* Program.emit(declaration, "repeated", { path });
        if (about.length === 0) return yield* Program.emit(declaration, "unmatched", { path });
        yield* Program.emit(declaration, "matched", { path, notes: about });
      }),
  },
});
