import { Effect, Layer } from "effect"
import { Process } from "../kalfa/index.ts"
import * as Disk from "../test/disk.ts"
import { Calendar, Todo, TodoLayer } from "./Todo.ts"

const calendar = Layer.succeed(Calendar, { find: () => Effect.delay(Effect.succeed("Friday"), "20 millis") })

await Effect.gen(function*() {
  const todo = yield* Process.make(Todo, { id: "mine" })
  const id = yield* todo.send("add", { text: "buy tea" }, { id: "message-1" }) // the same id again gives the same reply
  yield* Effect.sleep("100 millis")
  console.log(id, yield* todo.view("all"))
  yield* todo.send("undo", {})
  console.log(yield* todo.view("all"))
}).pipe(Effect.scoped, Effect.provide(Layer.provide(TodoLayer, calendar)), Effect.provide(Disk.open(process.argv[2] ?? "todo.db").layer), Effect.runPromise)
