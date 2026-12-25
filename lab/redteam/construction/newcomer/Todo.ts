/** Todos, with ids from Sequence, undo from Undo, and `add` guarded by RateLimit. */
import { Array, type Duration, Effect, Schema } from "effect"
import { Program, State } from "../../../findings/construction/kalfa/index.ts"
import * as Sequence from "../../../findings/construction/lib/Sequence.ts"
import * as Undo from "../../../findings/construction/lib/Undo.ts"
import * as Handlers from "./handlers.ts"
import * as RateLimit from "./RateLimit.ts"

export class Item extends Schema.Class<Item>("Item")({
  id: Schema.Int,
  text: Schema.NonEmptyString,
  done: Schema.Boolean
}) {}

export const Todo = Program.make("todo", {
  inputs: {
    add: { text: Schema.NonEmptyString },
    done: { id: Schema.Int },
    list: {},
    ...Undo.inputs
  },
  events: {
    added: { item: Item },
    tooMany: { text: Schema.String },
    finished: { item: Item },
    missing: { id: Schema.Int },
    listed: { items: Schema.Array(Item) },
    ...Undo.events
  }
})

export const Items = Schema.Array(Item).pipe(Schema.withConstructorDefault(Effect.succeed([])))
const Words = Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([])))

export interface Options {
  /** Also keeps the #words that `add` saw. */
  readonly tags?: boolean
  readonly limit?: number
  readonly window?: Duration.Input
}

export const layer = ({ limit = 10, tags = false, window = "1 minute" }: Options = {}) =>
  Todo.toLayer(Effect.gen(function*() {
    const items = yield* State.make("items", Items)
    const ids = yield* Sequence.make("todo-ids")
    const adds = yield* RateLimit.make("adds", { limit, window })
    const undo = yield* Undo.make()
    // Undo leaves the words alone. If it did not, an undo of an old `add` would be refused once `tags` is off again.
    const words = tags ? yield* State.make("tags", Words, { reversible: false }) : yield* State.retire("tags")

    return undo.around({
      add: Effect.fnUntraced(function*({ text }) {
        if (!(yield* adds.take)) return yield* Todo.emit("tooMany", { text })
        const item = new Item({ id: yield* ids.next, text, done: false })
        yield* State.update(items, Array.append(item))
        if (words !== undefined) yield* State.update(words, Array.union(text.match(/#[\p{L}\p{N}_-]+/gu) ?? []))
        yield* Todo.emit("added", { item })
      }),
      done: Handlers.done(items),
      list: Handlers.list(items)
    })
  }))
