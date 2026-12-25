import { Program, State } from "@kalfa/program";

const { Schema } = Program;
const Text = Schema.NonEmptyString;
const Note = Schema.Struct({ id: Schema.Int, text: Text, archived: Schema.Boolean });
type Note = typeof Note.Type;
const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] });
/** The last number given, here or by the job whose notes came over. Its archived notes stay there, so their numbers are not seen here. */
const last = State.make("last", { schema: Schema.Int, defaultValue: () => 0 });
/** Whether another job's notes came over, also when it had none. */
const taken = State.make("taken", { schema: Schema.Boolean, defaultValue: () => false });

const say = (lines: readonly string[]) => ({ _tag: "notice" as const, text: lines.join(" · ") });
const events = {
  saved: Program.say(Note, ({ id, text }) => say([`saved note ${id}`, text])),
  found: Program.say(Schema.Struct({ text: Schema.String, notes: Schema.Array(Note) }), (found) =>
    say(
      found.notes.length === 0
        ? [`no active note has "${found.text}"`]
        : found.notes.map(({ id, text }) => `note ${id}: ${text}`),
    ),
  ),
  archived: Program.say(Note, ({ id, text }) => say([`archived note ${id}`, text])),
  /** Every active note and the last number given, after each line that this program took. It leaves no line in the room: it is for
   * other programs. */
  kept: Program.say(Schema.Struct({ notes: Schema.Array(Note), last: Schema.Int }), () => "quiet"),
  missing: Program.say(Schema.Struct({ id: Schema.Int }), ({ id }) =>
    say([`no active note ${id}`]),
  ),
};
/** Keeps short notes. It says only what a person asks for. */
export const declaration = Program.make("notes2", {
  args: {},
  events,
  outputs: {},
  startup: { actions: [] },
  inputs: {
    take: Schema.Struct({ notes: Schema.Array(Note), last: Schema.Int }).annotate({
      actions: ["save"],
      description: "Take over the notes of another job, once.",
    }),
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
    last: yield* last,
  });
});
export const implementation = Program.implement(declaration, {
  inputs: {
    take: (from) =>
      Program.gen(function* () {
        // The old job tells its notes after each line that it takes, so while the two are connected more of them come.
        if (yield* taken) return;
        yield* taken.set(true);
        if ((yield* notes).length === 0) yield* notes.set(from.notes);
        yield* last.set(Math.max(yield* last, from.last));
        const active = (yield* notes).filter((note) => !note.archived);
        yield* Program.emit(declaration, "found", { text: "", notes: active });
        yield* tell;
      }),
    save: ({ text }) =>
      Program.gen(function* () {
        const before = yield* notes;
        const note: Note = { id: (yield* last) + 1, text, archived: false };
        yield* notes.set([...before, note]);
        yield* last.set(note.id);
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
