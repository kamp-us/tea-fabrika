/** One real host, for `real.test.ts`: a tree on files. It starts, sends what is still to be sent, and says `done`. */
import { Effect, Layer, Schedule } from "effect"
import * as Life from "../lib/Life.ts"
import * as Supervisor from "../lib/Supervisor.ts"
import * as Tree from "../lib/Tree.ts"
import { Boss, faults, Watcher, WatcherLayer, Worker, WorkerLayer } from "../test/actors.ts"
import { files } from "./journal.ts"

faults.boom = 2
const layer = Layer.mergeAll(
  WorkerLayer, WatcherLayer,
  Supervisor.layer(Boss, {
    children: [Supervisor.child(Worker, { name: "a" })],
    restart: Schedule.max([Schedule.spaced("20 millis"), Schedule.recurs(2)])
  })
).pipe(Layer.provide(Life.layer), Layer.provideMerge(Life.Directory.layer), Layer.provideMerge(files(process.argv[2]!)))

const eventually = (tree: Tree.Tree, name: string): Effect.Effect<void> =>
  Effect.flatMap(tree.ps, (all) => all.some((entry) => entry.name === name) ? Effect.void : Effect.andThen(Effect.sleep(2), eventually(tree, name)))

const main = Effect.gen(function*() {
  const tree = yield* Tree.make({ programs: [Worker, Watcher, Boss] })
  yield* Effect.raceFirst(tree.failed, Effect.gen(function*() {
    yield* tree.start(Watcher, { name: "eye", id: "eye" })
    yield* tree.start(Boss, { name: "boss", id: "boss" })
    yield* eventually(tree, "a")
    yield* tree.send(Watcher, "eye", "hire", { name: "w", link: false }, { id: "hire" })
    yield* tree.send(Watcher, "eye", "watch", { name: "w" }, { id: "watch" })
    for (let i = 0; i < 20; i++) yield* tree.send(Worker, "a", "add", { n: 1 }, { id: `add-${i}` })
    yield* tree.send(Worker, "a", "boom", {}, { id: "boom" }) // two lives die on it, and the third does it
    yield* Effect.exit(tree.send(Worker, "w", "boom", {}, { id: "boom" })) // nobody restarts this one
    while (!(yield* tree.saved(Watcher, "eye#1")).events || (yield* tree.ps).some((entry) => entry.name === "w")) yield* Effect.sleep(5)
    yield* Effect.sleep(50)
    process.stdout.write("done\n")
    yield* Effect.never
  }))
}).pipe(Effect.scoped, Effect.provide(layer))
Effect.runPromise(main).catch((error) => {
  process.stdout.write(`${error?._tag ?? error}\n`)
  process.exit(3)
})
