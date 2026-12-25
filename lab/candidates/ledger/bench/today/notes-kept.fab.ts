/** The walkthrough's Notes, as commit 58ce017 has it in `.kalfa/packs/first/notes.fab.ts`. Only this line was added. */
import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Text = Schema.NonEmptyString;
const Note = Schema.Struct({ id: Schema.Int, text: Text, archived: Schema.Boolean });
type Note = typeof Note.Type;
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });

const say = (lines: readonly string[]) => ({ _tag: "notice" as const, text: lines.join(" · ") });
const events = {
  saved: Program.say(Note, ({ id, text }) => say([`saved note ${id}`, text])),
  found: Program.say(Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }), (found) =>
    say(
      found.notes.length === 0
        ? [`no active note has "${found.text}"`]
        : found.notes.map(({ id, text }) => `${id}: ${text}`),
    ),
  ),
  archived: Program.say(Note, ({ id, text }) => say([`archived note ${id}`, text])),
  /** Every active note, after each line that this program took. It leaves no line in the room: it is for other programs. */
  kept: Program.say(Schema.Struct({ notes: Schema.Array(Note) }), () => "quiet"),
  missing: Program.say(Schema.Struct({ id: Schema.Int }), ({ id }) =>
    say([`no active note ${id}`]),
  ),
};
/** Keeps short notes. It says only what a person asks for. */
export const declaration = Program.make("notes", {
  args: {},
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    save: Schema.Struct({ text: Text }).annotate({
      actions: ["save"],
      description: "Save a note.",
    }),
    find: Schema.Struct({ text: Schema.String }).annotate({
      actions: ["find"],
      description: "Find active notes that hold some text.",
    }),
    archive: Schema.Struct({ id: Schema.Int }).annotate({
      actions: ["archive"],
      description: "Put a note away.",
    }),
  },
  needs: [],
});
/** Tells whoever listens which notes are active now. */
const tell = Program.gen(function* () {
  yield* Program.emit(declaration, "kept", {
    notes: (yield* notes).filter((note) => !note.archived),
  });
});
export const implementation = Program.implement(declaration, {
  inputs: {
    save: ({ text }) =>
      Program.gen(function* () {
        const before = yield* notes;
        const note: Note = { id: before.length + 1, text, archived: false };
        yield* notes.set([...before, note]);
        yield* Program.emit(declaration, "saved", note);
        yield* tell;
      }),
    find: ({ text }) =>
      Program.gen(function* () {
        const held = (yield* notes).filter(
          (note) => !note.archived && note.text.toLowerCase().includes(text.toLowerCase()),
        );
        yield* Program.emit(declaration, "found", { text, notes: held });
        yield* tell;
      }),
    archive: ({ id }) =>
      Program.gen(function* () {
        const before = yield* notes;
        const note = before.find((each) => each.id === id && !each.archived);
        if (note === undefined) return yield* Program.emit(declaration, "missing", { id });
        const archived = { ...note, archived: true };
        yield* notes.set(before.map((each) => (each.id === id ? archived : each)));
        yield* Program.emit(declaration, "archived", archived);
        yield* tell;
      }),
  },
});
