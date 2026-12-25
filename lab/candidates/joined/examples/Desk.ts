import { Context, Effect, Schema } from "effect"
import { Command, Program } from "../kalfa/index.ts"
import { Note } from "../programs/Notes.ts"

/** Whoever can search the notes. The host gives it: `(text, id) => notes.send("find", { text }, { id })`. */
export class Search extends Context.Service<Search, (text: string, id: string) => Effect.Effect<ReadonlyArray<Note>>>()("@kalfa/desk/Search") {}

/** Answers questions with notes that another process keeps. */
export const Desk = Program.make("desk", {
  inputs: { ask: { about: Schema.NonEmptyString } },
  events: { answered: { about: Schema.String, notes: Schema.Array(Note) } }
})

export const DeskLayer = Desk.toLayer(Effect.gen(function*() {
  const search = yield* Command.make("search", {
    payload: { about: Schema.String },
    success: Schema.Array(Note),
    run: ({ about }, { id }) => Search.use((find) => find(about, id)),
    onSuccess: (notes, { about }) => Desk.emit("answered", { about, notes })
  })
  return Desk.of({ ask: ({ about }) => Command.request(search, { about }) })
}))
