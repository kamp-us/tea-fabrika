import { Context, Effect, Schema } from "effect"
import { Activity, DurableClock } from "effect/workflow"
import { Process, program, state, step, view } from "../kernel.ts"

export const Change = Schema.Struct({ path: Schema.String, change: Schema.String })
export type Change = typeof Change.Type

/** The host capability Watch needs. The lab gives a test implementation. It is never the real Git. */
export class Host extends Context.Service<Host, {
  readonly changedFiles: (folder: string) => Effect.Effect<ReadonlyArray<Change>>
}>()("lab/Host") {}

const told = state("told", Schema.Array(Schema.String), () => [])

export const Watch = program("watch", {
  inputs: {
    scan: Schema.Struct({ folder: Schema.String }),
    tick: Schema.Struct({ folder: Schema.String, n: Schema.Number, everyMillis: Schema.Number })
  },
  events: {
    scanned: Schema.Struct({ changes: Schema.Array(Change) }),
    changed: Change
  }
})

// A call to the outside world is a plain Activity: its answer is stored once and a replay reads the stored answer.
const ask = (folder: string) =>
  Activity.make({
    name: "host.changedFiles",
    success: Schema.Array(Change),
    execute: Effect.gen(function*() {
      const host = yield* Host
      return yield* host.changedFiles(folder)
    })
  })

export const WatchLive = Watch.toLayer({
  scan: ({ folder }) =>
    Effect.gen(function*() {
      const changes = yield* ask(folder)
      yield* view("scanned", Watch.say("scanned", { changes }))
    }),

  // The complete Watch: one short workflow per tick. Each tick sleeps on a durable clock and starts the next one.
  tick: ({ everyMillis, folder, n }) =>
    Effect.gen(function*() {
      const changes = yield* ask(folder)
      yield* step("tell", Effect.gen(function*() {
        const before = yield* told.get
        const now = changes.map((c) => `${c.change} ${c.path}`)
        for (const change of changes) {
          if (!before.includes(`${change.change} ${change.path}`)) yield* Watch.say("changed", change)
        }
        yield* told.set(now)
      }))
      yield* DurableClock.sleep({ name: "wait", duration: everyMillis, inMemoryThreshold: 0 })
      const process = yield* Process
      yield* Watch.post(process.id, `tick/${n + 1}`, "tick", { folder, everyMillis, n: n + 1 })
    })
})
