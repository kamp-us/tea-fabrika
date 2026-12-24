// The state rows are one durable model, the engine's stored executions are another. Places where they part.
import { Effect, Layer, Schema } from "effect"
import { DurableClock } from "effect/workflow"
import { copyFileSync } from "node:fs"
import { expect, it } from "vitest"
import { program, state, step } from "../../contenders/workflow/kernel.ts"
import { Notes, NotesLive } from "../../contenders/workflow/programs/notes.ts"
import { UndoLib } from "./libs.ts"
import { life, rows, sleep, sql, tmpFile, until } from "./kit.ts"

const count = state("count", Schema.Number, () => 0)
const nap = (ms: number) => DurableClock.sleep({ name: "nap", duration: ms, inMemoryThreshold: 0 })

it("a replay reads a row its own step already changed: ONE input, NO crash, and the step is applied twice", async () => {
  const P = program("reads-between", { inputs: { go: Schema.Struct({}) }, events: {} })
  const Live = P.toLayer({
    go: () =>
      Effect.gen(function*() {
        const n = yield* count.get // compiles: nothing says that a state may be read only inside a step
        yield* step(`add/${n}`, Effect.asVoid(count.update((x) => x + 1)))
        yield* nap(200)
      })
  })
  const file = tmpFile()
  await life(file, Live, (l) => l.run(P.send("p", "m1", "go", {})))
  expect(rows(file)["p/count"]).toBe(2) // should be 1
})

it("a plain host call in a handler, the way Effect code is written, runs again on every wake: no crash needed", async () => {
  let asked = 0
  const P = program("plain-host", { inputs: { go: Schema.Struct({}) }, events: {} })
  const Live = P.toLayer({
    go: () =>
      Effect.gen(function*() {
        yield* Effect.sync(() => void asked++) // compiles
        yield* DurableClock.sleep({ name: "one", duration: 100, inMemoryThreshold: 0 })
        yield* DurableClock.sleep({ name: "two", duration: 100, inMemoryThreshold: 0 })
      })
  })
  await life(tmpFile(), Live, (l) => l.run(P.send("p", "m1", "go", {})))
  expect(asked).toBe(3) // one input, two sleeps, three calls to the outside world
})

const stock = state("stock", Schema.Number, () => 1)
const orders = state("orders", Schema.Array(Schema.String), () => [])
const Shop = program("shop", { inputs: { order: Schema.Struct({ name: Schema.String }), undo: Schema.Struct({}) }, events: {} })
const ShopLive = Shop.toLayer({
  order: ({ name }) =>
    Effect.gen(function*() {
      const got = yield* step("reserve", Effect.gen(function*() {
        const left = yield* stock.get
        if (left === 0) return false
        yield* stock.set(left - 1)
        return true
      }), { success: Schema.Boolean })
      yield* nap(300)
      if (got) yield* step("ship", Effect.asVoid(orders.update((all) => [...all, name])))
    }),
  undo: () => step("undo", Effect.asVoid(Effect.flatMap(UndoLib.Undo, (u) => u.undo)))
}).pipe(Layer.provide(UndoLib.layer()))

it("undo restores a row under a run that already recorded its result: the last item is sold twice", async () => {
  const file = tmpFile()
  await life(file, ShopLive, async (l) => {
    const first = l.run(Shop.send("s", "o1", "order", { name: "first" }))
    await until(() => rows(file)["s/stock"] === 0)
    await l.run(Shop.send("s", "u1", "undo", {})) // the row says 1 again, the engine still says `reserve` = true
    await l.run(Shop.send("s", "o2", "order", { name: "second" }))
    await first
  })
  expect(rows(file)["s/stock"]).toBe(0)
  expect([...rows(file)["s/orders"]].sort()).toEqual(["first", "second"]) // stock was 1
})

it("two inputs of one process interleave between their steps: a read in one step and a write in the next lose an update", async () => {
  const P = program("two-step", { inputs: { add: Schema.Struct({}) }, events: {} })
  const Live = P.toLayer({
    add: () =>
      Effect.gen(function*() {
        const n = yield* step("read", count.get, { success: Schema.Number })
        yield* nap(100)
        yield* step("write", count.set(n + 1))
      })
  })
  const file = tmpFile()
  await life(file, Live, (l) => Promise.all([1, 2, 3, 4, 5].map((i) => l.run(P.send("p", `m${i}`, "add", {})))))
  expect(rows(file)["p/count"]).toBe(1) // five inputs, each done, count is 1
})

it("the state rows alone are not the process: moved to a new file, the same input is applied again", async () => {
  const file = tmpFile()
  await life(file, NotesLive, (l) => l.run(Notes.send("n", "m1", "save", { text: "tea" })))
  const moved = tmpFile()
  copyFileSync(file, moved)
  sql(moved, "DELETE FROM cluster_replies") // keep every state row, drop the engine's side
  sql(moved, "DELETE FROM cluster_messages")
  await life(moved, NotesLive, (l) => l.run(Notes.send("n", "m1", "save", { text: "tea" })))
  expect(rows(moved)["n/notes"].map((n: any) => n.text)).toEqual(["tea", "tea"])
})

it("the engine's rows alone say `done` for work that is not there: a state row lost under a finished run is never remade", async () => {
  const file = tmpFile()
  await life(file, NotesLive, (l) => l.run(Notes.send("n", "m1", "save", { text: "tea" })))
  sql(file, "DELETE FROM kalfa_state")
  const said = await life(file, NotesLive, (l) => l.run(Notes.send("n", "m1", "save", { text: "tea" })))
  expect(said).toEqual([{ event: "saved", payload: { id: 1 } }])
  expect(rows(file)).toEqual({})
  await sleep(0)
})
