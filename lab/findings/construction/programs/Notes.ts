/**
 * Notes, with ids from Sequence and undo from Undo. Three states, each made on one line, and no list of them.
 * The declaration is the ledger candidate's, but for how undo's messages join it.
 */
import { Array, Effect, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

export class Note extends Schema.Class<Note>("Note")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  archived: Schema.Boolean
}) {}

export const Notes = Program.make("notes", {
  inputs: {
    save: { text: Schema.NonEmptyString },
    find: { text: Schema.String },
    archive: { id: Schema.Int },
    ...Undo.inputs
  },
  events: {
    saved: { note: Note },
    found: { text: Schema.String, notes: Schema.Array(Note) },
    archived: { note: Note },
    missing: { id: Schema.Int },
    ...Undo.events
  }
})

export const NotesLayer = Notes.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([]))))
  const ids = yield* Sequence.make("note-ids")
  const undo = yield* Undo.make()

  const active = Effect.map(State.get(notes), Array.filter((note) => !note.archived))

  return undo.around({
    save: Effect.fnUntraced(function*({ text }: { readonly text: string }) {
      const note = new Note({ id: yield* ids.next, text, archived: false })
      yield* State.update(notes, Array.append(note))
      yield* Notes.emit("saved", { note })
    }),
    find: Effect.fnUntraced(function*({ text }: { readonly text: string }) {
      const found = (yield* active).filter((note) => note.text.toLowerCase().includes(text.toLowerCase()))
      yield* Notes.emit("found", { text, notes: found })
    }),
    archive: Effect.fnUntraced(function*({ id }: { readonly id: number }) {
      const note = (yield* active).find((note) => note.id === id)
      if (note === undefined) return yield* Notes.emit("missing", { id })
      const archived = new Note({ ...note, archived: true })
      yield* State.update(notes, Array.map((note) => (note.id === id ? archived : note)))
      yield* Notes.emit("archived", { note: archived })
    })
  })
}))
