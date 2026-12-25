import { Context, Effect, Schedule, Schema } from "effect";
import * as Sequence from "../../../candidates/record/lib/Sequence.ts";
import * as Undo from "../../../candidates/record/lib/Undo.ts";
import { Command, Program } from "../../../candidates/record/program/index.ts";
import { State } from "../../../candidates/record/state/index.ts";

export class TitleError extends Schema.TaggedError<TitleError>()("TitleError", { message: Schema.String }) {}

/** The outside service that suggests a title. It is slow, and it may fail. */
export class Titles extends Context.Service<Titles, {
  readonly suggest: (text: string) => Effect.Effect<string, TitleError>;
}>()("newcomer/Titles") {}

const Tags = Schema.Array(Schema.NonEmptyString);

export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean,
  /** A note from before there were tags has none. */
  tags: Tags.pipe(Schema.withDecodingDefaultKey(Effect.succeed([]))),
  /** Filled in from `titles` for whoever reads the note. The saved note never holds it. */
  title: Schema.optionalKey(Schema.String),
}) {}

export class Saved extends Schema.TaggedClass<Saved>()("saved", { note: Note }) {}
export class Found extends Schema.TaggedClass<Found>()("found", { text: Schema.String, notes: Schema.Array(Note) }) {}
export class Tagged extends Schema.TaggedClass<Tagged>()("tagged", { tag: Schema.String, notes: Schema.Array(Note) }) {}
export class Titled extends Schema.TaggedClass<Titled>()("titled", { note: Note }) {}
export class Untitled extends Schema.TaggedClass<Untitled>()("untitled", { id: Schema.Int, reason: Schema.String }) {}
export class Archived extends Schema.TaggedClass<Archived>()("archived", { note: Note }) {}
export class Missing extends Schema.TaggedClass<Missing>()("missing", { id: Schema.Int }) {}

/** Keeps short notes. This is all a sender, a page or a connection needs to import. */
export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.NonEmptyString, tags: Schema.optionalKey(Tags) },
    find: { text: Schema.String },
    findByTag: { tag: Schema.String },
    archive: { id: Schema.Int },
  },
  events: [Saved, Titled, Untitled, Found, Tagged, Archived, Missing],
}).pipe(Program.include(Undo.Protocol));

export const notes = State.family("notes", { key: Schema.Int, schema: Note });
/**
 * The title of each note, by the note's id. It has a state of its own because it arrives late: written into the note, it
 * would overtake an archive made in the meantime, and that archive could never be undone.
 */
export const titles = State.family("titles", { key: Schema.Int, schema: Schema.String });
const ids = Sequence.make("note-ids");
const undo = Undo.make("notes");

const withTitle = Effect.fnUntraced(function* (note: Note) {
  const title = yield* State.get(titles(note.id));
  return title === undefined ? note : new Note({ ...note, title });
});

const active = Effect.flatMap(State.entries(notes), (all) =>
  Effect.forEach(all.map(([, note]) => note).filter((note) => !note.archived), withTitle),
);

/** Asks for a title after the note is kept. A note without a title is still a note, so a failure only says so. */
const suggestTitle = Command.make("suggest-title", {
  payload: { id: Schema.Int, text: Schema.NonEmptyString },
  success: Schema.String,
  error: TitleError,
  mode: "concurrent",
  run: ({ text }) =>
    Titles.use((titles) => titles.suggest(text)).pipe(
      // A crash in the service would otherwise be kept nowhere, and nobody would hear of it.
      Effect.catchDefect((defect) => Effect.fail(new TitleError({ message: String(defect) }))),
      Effect.timeoutOrElse({
        duration: "10 seconds",
        orElse: () => Effect.fail(new TitleError({ message: "no answer in 10 seconds" })),
      }),
      Effect.retry({ times: 2, schedule: Schedule.exponential("1 second") }),
    ),
  onSuccess: Effect.fnUntraced(function* (title, { id }) {
    // The saving was undone in the meantime. Writing anything here would make it impossible to redo, so the title is dropped.
    const note = yield* State.get(notes(id));
    if (note === undefined) return [];
    yield* State.set(titles(id), title);
    return [new Titled({ note: yield* withTitle(note) })];
  }),
  onFailure: ({ message }, { id }) => Effect.succeed(new Untitled({ id, reason: message })),
});

export const NotesImpl = Program.implement(Notes, {
  uses: [notes, titles, ids, undo, suggestTitle],
  handlers: {
    save: Effect.fnUntraced(function* ({ text, tags = [] }) {
      const note = new Note({ id: yield* Sequence.next(ids), text, archived: false, tags });
      yield* State.set(notes(note.id), note);
      yield* Command.request(suggestTitle, { id: note.id, text });
      return new Saved({ note });
    }),
    find: Effect.fnUntraced(function* ({ text }) {
      const held = (yield* active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()));
      return new Found({ text, notes: held });
    }),
    findByTag: Effect.fnUntraced(function* ({ tag }) {
      return new Tagged({ tag, notes: (yield* active).filter((note) => note.tags.includes(tag)) });
    }),
    archive: Effect.fnUntraced(function* ({ id }) {
      const note = yield* State.get(notes(id));
      if (note === undefined || note.archived) return new Missing({ id });
      const archived = new Note({ ...note, archived: true });
      yield* State.set(notes(id), archived);
      return new Archived({ note: yield* withTitle(archived) });
    }),
    ...undo.handlers,
  },
});
