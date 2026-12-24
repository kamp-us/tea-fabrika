// T9 past the builder's cases.
import { Effect, Layer, Schema } from "effect"
import { expect, it } from "vitest"
import { program, state, step, Store } from "../../contenders/workflow/kernel.ts"
import { NotesU, NotesULive } from "../../contenders/workflow/programs/notes-undo.ts"
import { life, rows, tmpFile } from "./kit.ts"
import { UndoLib } from "./libs.ts"

const none = Schema.Struct({})
const undo = () => step("undo", Effect.asVoid(Effect.flatMap(UndoLib.Undo, (u) => u.undo)))
const said = (x: any) => x.map((e: any) => e.event)
const list = (name: string) => state(name, Schema.Array(Schema.String), () => [])

it("undo after a state was renamed says `undone`, changes nothing a person sees, and brings the old row back", async () => {
  const P = program("p", { inputs: { add: none, undo: none }, events: { undone: none } })
  const version = (name: string) =>
    P.toLayer({
      add: () => step("add", Effect.asVoid(list(name).update((all) => [...all, "x"]))),
      undo: () => step("undo", Effect.flatMap(UndoLib.Undo, (u) => Effect.flatMap(u.undo, (ok) => ok ? P.say("undone", {}) : Effect.void)))
    }).pipe(Layer.provide(UndoLib.layer()))
  const file = tmpFile()
  await life(file, version("old"), async (l) => {
    await l.run(P.send("p", "m1", "add", {}))
    await l.run(P.send("p", "m2", "add", {}))
  })
  const { sql } = await import("./kit.ts")
  sql(file, "UPDATE kalfa_state SET name = 'new' WHERE name = 'old'") // the builder's own rename (T7b)
  const heard = await life(file, version("new"), (l) => l.run(P.send("p", "m3", "undo", {})))
  expect(said(heard)).toEqual(["undone"])
  expect(rows(file)["p/new"]).toEqual(["x", "x"])
  expect(rows(file)["p/old"]).toEqual(["x"])
})

it("undo overwrites a newer write it did not see: one made by a library's own fiber, outside any step", async () => {
  const P = program("p", { inputs: { add: none, undo: none }, events: {} })
  const Live = P.toLayer({ add: () => step("add", Effect.asVoid(list("s").update((all) => [...all, "step"]))), undo })
    .pipe(Layer.provide(UndoLib.layer()))
  const file = tmpFile()
  await life(file, Live, async (l) => {
    await l.run(P.send("p", "m1", "add", {}))
    await l.run(P.send("p", "m2", "add", {}))
    await l.run(Effect.flatMap(Store, (s) => s.set("p", "s", JSON.stringify(["step", "step", "background"]))))
    await l.run(P.send("p", "m3", "undo", {}))
  })
  expect(rows(file)["p/s"]).toEqual(["step"]) // the background line is gone and no journal holds it
})

it("a row a library REMOVES is not undone: the wrapper records `set` only", async () => {
  const P = program("p", { inputs: { add: none, clear: none, undo: none }, events: {} })
  const Live = P.toLayer({
    add: () => step("add", list("s").set(["kept"])),
    clear: () => step("clear", Effect.flatMap(Store, (s) => s.remove("p", "s"))),
    undo
  }).pipe(Layer.provide(UndoLib.layer()))
  const file = tmpFile()
  await life(file, Live, async (l) => {
    await l.run(P.send("p", "m1", "add", {}))
    await l.run(P.send("p", "m2", "clear", {}))
    await l.run(P.send("p", "m3", "undo", {})) // finds `add` instead, and takes back "nothing was there"
  })
  expect(rows(file)["p/s"]).toBeUndefined()
})

it("an input of two steps is half undone: undo takes back a step, and a person sends inputs", async () => {
  const P = program("p", { inputs: { move: none, undo: none }, events: {} })
  const Live = P.toLayer({
    move: () => Effect.andThen(step("take", list("from").set([])), step("give", list("to").set(["coin"]))),
    undo
  }).pipe(Layer.provide(UndoLib.layer()))
  const file = tmpFile()
  await life(file, Live, async (l) => {
    await l.run(P.send("p", "m1", "move", {}))
    await l.run(P.send("p", "m2", "undo", {}))
  })
  expect(rows(file)["p/from"]).toEqual([]) // the coin is in neither place
  expect(rows(file)["p/to"]).toBeUndefined()
})

it("the undo journal grows with the square of the notes: 4 times the saves, more than 12 times the bytes", async () => {
  const size = async (n: number) => {
    const file = tmpFile()
    await life(file, NotesULive, async (l) => {
      for (let i = 0; i < n; i++) await l.run(NotesU.send("n", `m${i}`, "save", { text: `note number ${i}` }))
    })
    return JSON.stringify(rows(file)["n/undo/journal"]).length
  }
  const [small, large] = [await size(25), await size(100)]
  console.log(`undo journal: ${small} bytes after 25 saves, ${large} after 100`)
  expect(large / small).toBeGreaterThan(12)
}, 30_000)
