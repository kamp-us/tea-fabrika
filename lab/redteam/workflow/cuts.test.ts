// C4 goes only to storage call 4. One `save` here is 36 to 39 statements in 6 transactions, a `poll` that Brief hears is 83 in 15
// (statements.ts prints them). This cuts before EVERY statement, until a cut no longer lands inside the operation.
import { Effect, Layer, Schema } from "effect"
import { Activity, DurableClock } from "effect/workflow"
import { expect, it, vi } from "vitest"
import type { Op } from "../../conformance/model.ts"
import { run } from "../../conformance/run.ts"
import { connect, program, state, step } from "../../contenders/workflow/kernel.ts"
import { make, ported } from "./adapter.ts"
import { life, outcome, rows, sleep, start, tmpFile, until } from "./kit.ts"

vi.setConfig({ testTimeout: 300_000 })
const driver = make("workflow-cuts", ported, { undo: true, watch: true, brief: true, killAtStorageCall: true })
const before: Array<Op> = [
  { on: "notes-a", tag: "save", text: "fix src/a.ts" },
  { on: "notes-a", tag: "save", text: "read readme.md" }
]
const ops: Record<string, Op> = {
  save: { on: "notes-a", tag: "save", text: "split src/b.ts" },
  find: { on: "notes-a", tag: "find", text: "" },
  archive: { on: "notes-a", tag: "archive", note: 0 },
  undo: { on: "notes-a", tag: "undo" },
  scan: { on: "watch", tag: "scan", host: [{ path: "src/a.ts", change: "c1" }] },
  poll: { on: "watch", tag: "poll", host: [{ path: "src/a.ts", change: "c1" }] }
}
const last: Op = { on: "notes-a", tag: "find", text: "" }

for (const [name, op] of Object.entries(ops)) {
  it.concurrent(`${name}: a cut before each of its first 90 statements, then the same input again, is the same run`, async () => {
    const parted: Array<string> = []
    for (let n = 1; n <= 90; n++) {
      const out = await run(driver, [...before, op, last], { killInside: new Map([[2, n]]) })
      if (!out.ok) parted.push(`cut ${n}: ${out.parted}`)
    }
    expect(parted).toEqual([])
  })
}

// The heart of a replay engine: one input that asks the host, steps, sleeps, steps again and tells another process.
const count = state("count", Schema.Number, () => 0)
const add = (name: string, n: number) => step(name, Effect.asVoid(count.update((x) => x + n)))
const Long = program("long", { inputs: { go: Schema.Struct({}) }, events: { out: Schema.Struct({}) } })
const Ear = program("ear", { inputs: { hear: Schema.Struct({}) }, events: {} })
for (const [from, to] of [[1, 50], [51, 100], [101, 150]] as const) {
  it.concurrent(`host call, step, sleep, step, delivery: cut before statement ${from} to ${to}, then only a restart`, async () => {
    const wrong: Array<string> = []
    let landed = 0
    for (let n = from; n <= to; n++) {
      let asked = 0
      const live = Layer.mergeAll(
        Long.toLayer({
          go: () =>
            Effect.gen(function*() {
              yield* Activity.make({ name: "host", execute: Effect.sync(() => void asked++) })
              yield* add("one", 1)
              yield* DurableClock.sleep({ name: "nap", duration: 40, inMemoryThreshold: 0 })
              yield* step("two", Effect.andThen(count.update((x) => x + 10), Long.say("out", {})))
            })
        }),
        Ear.toLayer({ hear: () => add("hear", 1) }),
        connect({ program: Long, process: "l", event: "out" }, { program: Ear, process: "e", input: "hear" })
      )
      const file = tmpFile()
      const one = await start(file, live)
      one.tap.armed = n
      await outcome(one.run(Long.send("l", "m1", "go", {})), 1500)
      await sleep(60)
      if (one.tap.dead) landed++
      one.cut()
      // The sender sends again under the same id, since a cut before the first COMMIT means nothing was taken.
      const end = await life(file, live, async (l) => {
        const said = await outcome(l.run(Long.send("l", "m1", "go", {})), 5000)
        await until(() => rows(file)["e/count"] !== undefined, 2000)
        await sleep(20)
        return said
      })
      const state = rows(file)
      if (state["l/count"] !== 11 || state["e/count"] !== 1 || asked > 2 || !end.startsWith("ok")) wrong.push(`${n}: ${JSON.stringify(state)} asked ${asked} ${end}`)
    }
    console.log(`cuts that landed, ${from} to ${to}: ${landed}`)
    expect(wrong).toEqual([])
  })
}
