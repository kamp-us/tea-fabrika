/**
 * Notes once more, beside `Notes.ts`. There, a search says `found` to whoever listens. Here the three things are apart:
 * a call has one answer for its caller, an event is news, and the active notes are an output anyone can read.
 */
import { Array, Effect, Schema } from "effect"
import { Rpc, RpcGroup } from "effect/rpc"
import { Program, State } from "../kalfa/index.ts"
import * as Call from "../lib/Call.ts"
import * as Output from "../lib/Output.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import { Note } from "./Notes.ts"

export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

/** Upstream's page, whole: what is asked, what is answered, how it fails. */
export const Save = Rpc.make("save", { payload: { text: Schema.NonEmptyString }, success: Note })
export const Search = Rpc.make("search", { payload: { text: Schema.String }, success: Schema.Array(Note) })
export const Archive = Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing })
export const Calls = RpcGroup.make(Save, Search, Archive)

/** What upstream's page has no word for. */
export const Active = Output.make("active", Schema.Array(Note))
export const Notes = Program.make("notes", {
  inputs: { ...Call.inputs(Calls), ...Undo.inputs },
  events: { archived: { note: Note }, ...Undo.events },
  error: Missing
})

export const NotesLayer = Notes.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Schema.Array(Note).pipe(Schema.withConstructorDefault(Effect.succeed([]))))
  const ids = yield* Sequence.make("note-ids")
  const undo = yield* Undo.make()

  const active = Effect.map(State.get(notes), Array.filter((note) => !note.archived))
  yield* Active.from(active)

  return undo.around(Call.handlers(Calls, {
    save: Effect.fnUntraced(function*({ text }) {
      const note = new Note({ id: yield* ids.next, text, archived: false })
      yield* State.update(notes, Array.append(note))
      return note
    }),
    search: ({ text }) => Effect.map(active, Array.filter((note) => note.text.toLowerCase().includes(text.toLowerCase()))),
    archive: Effect.fnUntraced(function*({ id }) {
      const note = (yield* active).find((note) => note.id === id)
      if (note === undefined) return yield* new Missing({ id })
      const archived = new Note({ ...note, archived: true })
      yield* State.update(notes, Array.map((note) => (note.id === id ? archived : note)))
      yield* Notes.emit("archived", { note: archived })
      return archived
    })
  }))
}))
