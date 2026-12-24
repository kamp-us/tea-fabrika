// What the public surface lets a library or a program author write that it should refuse.
import { Effect, Layer, Schema } from "effect"
import { Activity } from "effect/workflow"
import { expect, it } from "vitest"
import { Process, program, state, step, Store, view } from "../../contenders/workflow/kernel.ts"
import { Notes, NotesLive } from "../../contenders/workflow/programs/notes.ts"
import { life, outcome, rows, sleep, tmpFile } from "./kit.ts"

const none = Schema.Struct({})
const n = state("n", Schema.Number, () => 0)

it("T10 read-only code CAN write: `view` stops `state.set`, not the public `Store.set`. This compiles", async () => {
  const P = program("p", { inputs: { look: none }, events: {} })
  const Live = P.toLayer({
    look: () => view("look", Effect.flatMap(Store, (s) => Effect.flatMap(Process, (p) => s.set(p.id, "n", "42"))))
  })
  const file = tmpFile()
  await life(file, Live, (l) => l.run(P.send("p", "m1", "look", {})))
  expect(rows(file)["p/n"]).toBe(42)
})

it("a host call INSIDE a step compiles and stops the whole file: every other process waits behind it", async () => {
  const P = program("p", { inputs: { go: none }, events: {} })
  const Live = Layer.mergeAll(
    NotesLive,
    P.toLayer({
      go: () =>
        step("go", Effect.gen(function*() {
          const x = yield* Activity.make({ name: "host", success: Schema.Number, execute: Effect.succeed(1) })
          yield* n.set(x)
        }))
    })
  )
  const file = tmpFile()
  await life(file, Live, async (l) => {
    const mine = outcome(l.run(P.send("p", "m1", "go", {})), 3000)
    await sleep(100)
    const other = outcome(l.run(Notes.send("n", "m1", "save", { text: "waits" })), 2900)
    console.log("activity inside a step:", await mine, "| an unrelated save:", await other)
    expect([await mine, await other]).toEqual(["hangs", "hangs"])
  })
  // a restart meets the same step again
  await life(file, Live, async (l) => {
    await sleep(300)
    expect(await outcome(l.run(Notes.send("n", "m2", "save", { text: "after the restart" })), 2500)).toBe("hangs")
  })
}, 20_000)

it("a step inside a step (a library function that is a step, called from a step) does the same", async () => {
  const P = program("p", { inputs: { go: none }, events: {} })
  const Live = P.toLayer({ go: () => step("outer", Effect.andThen(n.set(1), step("inner", n.set(2)))) })
  await life(tmpFile(), Live, async (l) => expect(await outcome(l.run(P.send("p", "m1", "go", {})))).toBe("hangs"))
})

it("`update` calls its function twice, so a library that draws an id in it returns one id and stores another", async () => {
  let drawn = 0
  const token = state("token", Schema.Number, () => 0)
  const P = program("p", { inputs: { go: none }, events: { got: Schema.Struct({ id: Schema.Number }) } })
  const Live = P.toLayer({ go: () => step("go", Effect.flatMap(token.update(() => ++drawn), (id) => P.say("got", { id }))) })
  const file = tmpFile()
  const said = await life(file, Live, (l) => l.run(P.send("p", "m1", "go", {}))) as any
  expect(said[0].payload.id).not.toBe(rows(file)["p/token"])
})
