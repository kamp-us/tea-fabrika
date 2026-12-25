/** A program that searches Notes. A step never waits, so the answer is a later message, matched to its search by `ref`. */
import { Effect, Exit, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import * as Call from "../lib/Call.ts"
import { Search } from "./NotesWithReplies.ts"

export const Desk = Program.make("desk", {
  inputs: { look: { ref: Schema.String, text: Schema.String }, answered: Call.answer(Search) },
  events: { asked: Call.request(Search), shown: { ref: Schema.String, asked: Schema.String, texts: Schema.Array(Schema.String) } }
})

export const DeskLayer = Desk.toLayer(Effect.gen(function*() {
  /** What was asked under each `ref`. */
  const asked = yield* State.family("asked", Schema.String.pipe(Schema.withConstructorDefault(Effect.succeed(""))))
  return Desk.of({
    look: Effect.fnUntraced(function*({ ref, text }) {
      yield* State.set(asked(ref), text)
      yield* Desk.emit("asked", { ref, payload: { text } })
    }),
    answered: Effect.fnUntraced(function*({ exit, ref }) {
      if (Exit.isFailure(exit)) return
      yield* Desk.emit("shown", { ref, asked: yield* State.get(asked(ref)), texts: exit.value.map(({ text }) => text) })
    })
  })
}))
