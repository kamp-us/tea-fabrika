/** The handlers that need only the items. The program makes the state and hands it over. */
import { Array, Effect } from "effect"
import { State } from "../../../findings/construction/kalfa/index.ts"
import { Item, Todo } from "./Todo.ts"

type Items = State.State<ReadonlyArray<Item>>

export const done = (items: Items) =>
  Effect.fnUntraced(function*({ id }: { readonly id: number }) {
    const item = (yield* State.get(items)).find((item) => item.id === id)
    if (item === undefined) return yield* Todo.emit("missing", { id })
    const finished = new Item({ ...item, done: true })
    yield* State.update(items, Array.map((item) => (item.id === id ? finished : item)))
    yield* Todo.emit("finished", { item: finished })
  })

export const list = (items: Items) =>
  Effect.fnUntraced(function*() {
    yield* Todo.emit("listed", { items: yield* State.get(items) })
  })
