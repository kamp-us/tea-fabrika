/** Small programs that the tests start, watch and break. */
import { Effect, Option, Schema } from "effect"
import { Program, State, Step } from "../kalfa/index.ts"
import * as Every from "../lib/Every.ts"
import * as Life from "../lib/Life.ts"
import * as Link from "../lib/Link.ts"
import * as Monitor from "../lib/Monitor.ts"
import * as Supervisor from "../lib/Supervisor.ts"

export class Bug extends Error {}

/** Counts. `boom` is a bug in the first `faults.boom` lives of a process. */
export const Worker = Program.make("worker", {
  inputs: { add: { n: Schema.Int }, boom: {}, done: {}, say: { to: Schema.String, words: Schema.Array(Schema.String) } },
  events: { added: { total: Schema.Int } }
}).pipe(Life.acting)
const total = State.make("total", { schema: Schema.Int, defaultValue: () => 0 })
export const faults = { boom: Number.POSITIVE_INFINITY }

export const heard = State.make("heard", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
const hear = (what: string) => State.update(heard, (all) => [...all, what])

/** Hears of ends, and does what it is told with other processes. */
export const Watcher = Program.make("watcher", {
  inputs: {
    hire: { name: Schema.String, link: Schema.Boolean },
    watch: { name: Schema.String },
    unwatch: { ref: Schema.String },
    tie: { name: Schema.String },
    dismiss: { name: Schema.String },
    word: { text: Schema.String },
    done: {},
    boom: {},
    down: Monitor.Down
  }
}).pipe(Life.acting)
export const refs = State.make("refs", { schema: Schema.Array(Schema.String), defaultValue: () => [] })

export const WorkerLayer = Worker.toLayer({
  add: Effect.fnUntraced(function*({ n }) {
    yield* Worker.emit("added", { total: yield* State.updateAndGet(total, (now) => now + n) })
  }),
  boom: Effect.fnUntraced(function*() {
    yield* State.update(total, (n) => n + 1000)
    const me = yield* Life.Directory.use((directory) =>
      Effect.flatMap(State.CurrentProcess, ({ id }) => directory.find({ key: id })))
    if (Number(Option.getOrThrow(me).pid.split(".").at(-1)) <= faults.boom) return yield* Effect.die(new Bug("a secret"))
  }),
  done: () => Life.finish,
  say: ({ to, words }) =>
    Effect.orDie(Effect.forEach(words, (text) => Life.send(Watcher, to, "word", { text }), { discard: true }))
})

export const WatcherLayer = Watcher.toLayer({
  hire: ({ link, name }) => Life.start(Worker, { name, link }),
  watch: Effect.fnUntraced(function*({ name }) {
    const ref = yield* Monitor.monitor(Watcher, "down", name)
    yield* State.update(refs, (all) => [...all, ref])
  }),
  unwatch: ({ ref }) => Monitor.demonitor(ref),
  tie: ({ name }) => Effect.asVoid(Link.link(name)),
  dismiss: ({ name }) => Life.stop(name),
  word: ({ text }) => hear(text),
  done: () => Life.finish,
  boom: () => Effect.die(new Bug("watcher")),
  down: ({ pid, process, reason }) =>
    hear(`down ${process} ${pid ?? "-"} ${reason._tag}${reason._tag === "defect" ? `:${reason.class}` : ""}`)
})

/** A watcher that lists `exit`, and so outlives what it is linked to. */
export const Keeper = Program.make("keeper", {
  inputs: { tie: { name: Schema.String }, exit: Link.Exit }
}).pipe(Life.acting)
export const KeeperLayer = Keeper.toLayer({
  tie: ({ name }) => Effect.asVoid(Link.link(name)),
  exit: ({ pid, reason }) => hear(`exit ${pid ?? "app"} ${reason._tag}`)
})

/** Works by itself beside its handlers. */
export const Ticker = Program.make("ticker", { inputs: { done: {}, hang: {} }, events: { ticked: {} } }).pipe(Life.acting)
export const TickerLayer = Ticker.toLayer(Effect.gen(function*() {
  yield* Every.make("tick", "1 second", Step.run(Ticker.emit("ticked", {})))
  return Ticker.of({ done: () => Life.finish, hang: () => Effect.never })
}))

export const Boss = Supervisor.make("boss")
