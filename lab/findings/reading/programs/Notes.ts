import { Array, Effect, Layer, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean
}) {}

/** Keeps short notes. */
export const Notes = Program.make("notes", {
  inputs: {
    save: Schema.Struct({ text: Schema.NonEmptyString }).annotate({ description: "Save a note." }),
    find: Schema.Struct({ text: Schema.String }).annotate({
      description: "Find active notes that hold some text. Empty text finds them all."
    }),
    archive: Schema.Struct({ id: Schema.Int }).annotate({ description: "Put a note away." })
  },
  events: {
    saved: { note: Note },
    found: { text: Schema.String, notes: Schema.Array(Note) },
    archived: { note: Note },
    missing: { id: Schema.Int }
  }
}).pipe(Undo.undoable)

const notes = State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
const noteIds = Sequence.make("note-ids")

const active = Effect.map(State.get(notes), Array.filter((note) => !note.archived))

export const NotesLayer = Notes.toLayer({
  save: Effect.fnUntraced(function*({ text }) {
    const note = new Note({ id: yield* Sequence.next(noteIds), text, archived: false })
    yield* State.update(notes, Array.append(note))
    yield* Notes.emit("saved", { note })
  }),
  find: Effect.fnUntraced(function*({ text }) {
    const found = (yield* active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()))
    yield* Notes.emit("found", { text, notes: found })
  }),
  archive: Effect.fnUntraced(function*({ id }) {
    const note = (yield* active).find((note) => note.id === id)
    if (note === undefined) return yield* Notes.emit("missing", { id })
    const archived = new Note({ ...note, archived: true })
    yield* State.update(notes, Array.map((note) => (note.id === id ? archived : note)))
    yield* Notes.emit("archived", { note: archived })
  })
}).pipe(Layer.provide(Undo.layer()))
