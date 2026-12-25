import { Context, Effect, Schema } from "effect"
import { Command, Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

const Task = Schema.Struct({ id: Schema.Int, text: Schema.String, due: Schema.NullOr(Schema.String) })

/** What the program asks its host: when is it due? */
export class Calendar extends Context.Service<Calendar, {
  readonly find: (text: string, id: string) => Effect.Effect<string>
}>()("todo/Calendar") {}

// The page others read: what goes in, what comes back, what is said, what can be looked at.
export const Todo = Program.make("todo", {
  inputs: { add: { text: Schema.NonEmptyString }, ...Undo.inputs },
  replies: { add: Schema.Int },
  events: { added: { task: Task }, ...Undo.events },
  views: { all: Schema.Array(Task) }
})

export const TodoLayer = Todo.toLayer(Effect.gen(function*() {
  // Construction: name everything the program has.
  const tasks = yield* State.make("tasks", { schema: Schema.Array(Task), defaultValue: () => [] })
  const ids = yield* Sequence.make("task-ids")
  const undo = yield* Undo.make()
  yield* Todo.view("all", State.get(tasks))

  const findDate = yield* Command.make("find-date", {
    payload: { task: Schema.Int, text: Schema.String },
    success: Schema.String,
    run: ({ text }, { id }) => Calendar.use((calendar) => calendar.find(text, id)), // may wait
    onSuccess: (due, { task }) => State.update(tasks, (all) => all.map((one) => (one.id === task ? { ...one, due } : one)))
  })

  // One handler for each input. Each is one step: all of it is kept, or nothing.
  return Todo.of({
    add: Effect.fnUntraced(function*({ text }) {
      const task = { id: yield* ids.next, text, due: null }
      yield* State.update(tasks, (all) => [...all, task])
      yield* Command.request(findDate, { task: task.id, text })
      yield* Todo.emit("added", { task })
      return task.id
    }),
    ...undo
  })
}))
