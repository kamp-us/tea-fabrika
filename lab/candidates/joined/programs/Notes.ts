import { Array, Effect, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean
}) {}

/** Short notes that can be found, put away, and undone. */
export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.NonEmptyString },
    find: { text: Schema.String },
    archive: { id: Schema.Int },
    ...Undo.inputs
  },
  replies: {
    find: Schema.Array(Note)
  },
  events: {
    saved: { note: Note },
    found: { text: Schema.String, notes: Schema.Array(Note) },
    archived: { note: Note },
    missing: { id: Schema.Int },
    ...Undo.events
  },
  views: {
    active: Schema.Array(Note)
  }
})

export const NotesLayer = Notes.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
  const ids = yield* Sequence.make("note-ids")
  const undo = yield* Undo.make()

  const active = Effect.map(State.get(notes), Array.filter((note) => !note.archived))
  yield* Notes.view("active", active)

  return Notes.of({
    save: Effect.fnUntraced(function*({ text }) {
      const note = new Note({ id: yield* ids.next, text, archived: false })
      yield* State.update(notes, Array.append(note))
      yield* Notes.emit("saved", { note })
    }),
    find: Effect.fnUntraced(function*({ text }) {
      const found = (yield* active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()))
      yield* Notes.emit("found", { text, notes: found })
      return found
    }),
    archive: Effect.fnUntraced(function*({ id }) {
      const note = (yield* active).find((note) => note.id === id)
      if (note === undefined) return yield* Notes.emit("missing", { id })
      const archived = new Note({ ...note, archived: true })
      yield* State.update(notes, Array.map((note) => (note.id === id ? archived : note)))
      yield* Notes.emit("archived", { note: archived })
    }),
    ...undo
  })
}))
