// Probe: the smallest durable workflow, a simulated process death, and replay.
// Run: node contenders/workflow/probes/01-death.ts   (from lab/)
import { NodeCrypto } from "@effect/platform-node"
import { SqliteClient } from "@effect/sql-sqlite-node"
import { Effect, Layer, ManagedRuntime, Schema } from "effect"
import { ClusterWorkflowEngine, SingleRunner } from "effect/cluster"
import { Activity, Workflow } from "effect/workflow"
import * as fs from "node:fs"

const file = "/tmp/claude-0/s/229552362800/scratchpad/wf-probe-01.db"
for (const f of [file, file + "-wal", file + "-shm"]) fs.rmSync(f, { force: true })

let hostCalls = 0
let die = true

const Greet = Workflow.make("Greet", {
  payload: { name: Schema.String },
  success: Schema.String,
  idempotencyKey: (p) => p.name
})

const GreetLive = Greet.toLayer(Effect.fnUntraced(function*(payload) {
  const a = yield* Activity.make({
    name: "host",
    success: Schema.Number,
    execute: Effect.sync(() => ++hostCalls)
  })
  console.log("  body: after activity host, result", a)
  if (die) return yield* Effect.never // "the process hangs here, then we kill it"
  const b = yield* Activity.make({
    name: "second",
    success: Schema.String,
    execute: Effect.sync(() => `hello ${payload.name} (host call #${a})`)
  })
  return b
}))

const engine = (filename: string) =>
  ClusterWorkflowEngine.layer.pipe(
    Layer.provideMerge(SingleRunner.layer({ runnerStorage: "memory" })),
    Layer.provide(NodeCrypto.layerDigest),
    Layer.provideMerge(SqliteClient.layer({ filename }))
  )

const boot = () => ManagedRuntime.make(GreetLive.pipe(Layer.provideMerge(engine(file))))

console.log("life 1")
const rt1 = boot()
const id = await rt1.runPromise(Greet.execute({ name: "ada" }, { discard: true }))
await new Promise((r) => setTimeout(r, 500))
console.log("  poll:", await rt1.runPromise(Greet.poll(id)))
await rt1.dispose()
console.log("died. host calls so far:", hostCalls)

die = false
console.log("life 2")
const rt2 = boot()
const out = await rt2.runPromise(Greet.execute({ name: "ada" }))
console.log("  result:", out, "| host calls total:", hostCalls)
await rt2.dispose()
