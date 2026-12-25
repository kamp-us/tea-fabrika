import { Context, Effect, Schema } from "effect"
import { Command, Program, State, Step } from "../kalfa/index.ts"
import * as Undo from "../lib/Undo.ts"

/** What is on one place of the shelf now. An empty title: nothing. */
export const Place = Schema.Struct({ id: Schema.String, title: Schema.String })
const All = Schema.Record(Schema.String, Schema.String)

/** Keeps books. It says what changed and never the whole, and gives the whole to whoever asks. */
export const Shelf = Program.make("shelf", {
  inputs: { put: Place, all: {}, ...Undo.inputs },
  replies: { all: All },
  events: { now: Place, ...Undo.events }
})
export const ShelfLayer = Shelf.toLayer(Effect.gen(function*() {
  const books = yield* State.make("books", { schema: All, defaultValue: () => ({}) })
  const undo = yield* Undo.make()
  /** Said from what changed and not by the handlers, so that an undo says it too. */
  yield* Step.after("feed", Effect.fnUntraced(function*({ changes }) {
    const all = yield* State.get(books)
    const change = changes.find(({ state }) => state === "books")
    if (change === undefined) return
    const ids = "ops" in change.redo ? change.redo.ops.map(({ path }) => path.slice(1).replaceAll("~1", "/").replaceAll("~0", "~")) : Object.keys(all)
    yield* Effect.forEach(ids, (id) => Shelf.emit("now", { id, title: all[id] ?? "" }), { discard: true })
  }))
  return Shelf.of({
    put: ({ id, title }) => State.update(books, (all) => ({ ...all, [id]: title })),
    all: () => State.get(books),
    ...undo
  })
}))

/** Asks a shelf for all it has. The host gives it. */
export class Whole extends Context.Service<Whole, (id: string) => Effect.Effect<typeof All.Type>>()("@kalfa/index/Whole") {}

/** Follows a shelf that was there long before it: the whole once, and then what changes. */
export const Follower = Program.make("follower", { inputs: { heard: Place }, views: { all: All } })
export const FollowerLayer = Follower.toLayer(Effect.gen(function*() {
  const books = yield* State.make("books", { schema: All, defaultValue: () => ({}) })
  const early = yield* State.make("early", { schema: Schema.NullOr(Schema.Array(Place)), defaultValue: () => [] })
  yield* Follower.view("all", State.get(books))
  const put = (all: typeof All.Type, { id, title }: typeof Place.Type): typeof All.Type => {
    const { [id]: _, ...rest } = all
    return title === "" ? rest : { ...rest, [id]: title }
  }
  yield* Command.make("whole", {
    payload: {},
    start: {},
    success: All,
    run: (_, { id }) => Whole.use((whole) => whole(id)),
    onSuccess: Effect.fnUntraced(function*(all) {
      const heard = yield* State.get(early)
      if (heard === null) return
      // What was heard while the question was on its way may be newer than the answer. It is put on top, in order.
      yield* State.set(books, heard.reduce(put, all))
      yield* State.set(early, null)
    })
  })
  return Follower.of({
    heard: Effect.fnUntraced(function*(place) {
      const heard = yield* State.get(early)
      if (heard !== null) return yield* State.set(early, [...heard, place])
      yield* State.update(books, (all) => put(all, place))
    })
  })
}))
