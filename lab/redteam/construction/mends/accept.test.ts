/** Row 3 of "Can I try a change and decline it?": accepted, and only undo's history holds what the new code cannot read. On the patched kernel. */
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Array, Cause, Effect, Exit, Schema } from "effect"
import { expect, it } from "vitest"
import { all, folder, fresh, handlers, one, opening, P, rows, State, Texts, Undo, undoable } from "../kit.ts"

const list = (item: Schema.Codec<any, any>, make: (text: string) => object): any =>
  P.toLayer(Effect.gen(function*() {
    const items = yield* State.make("items", fresh(Schema.Array(item), []))
    return (yield* Undo.make()).around({
      save: ({ text }: { readonly text: string }) => State.update(items, (all) => (text === "clear" ? [] : [...all, make(text)])),
      all: () => Effect.flatMap(State.get(items), (all) => P.emit("all", { texts: all.map((item: any) => item.text) }))
    })
  }) as any)
const colored = list(Schema.Struct({ text: Schema.String, color: Schema.String }), (text) => ({ text, color: "red" }))
const uncolored = list(Schema.Struct({ text: Schema.String }), (text) => ({ text }))
const seeded = async () => {
  const dir = folder()
  const a = await one(dir, P, colored)
  await a.tell("save", { text: "milk" })
  await a.tell("save", { text: "clear" })
  await a.kill()
  return dir
}
const why = (exit: any) => (Exit.isFailure(exit) ? (Cause.squash(exit.cause) as any).reason : "done")

it("the undo is refused before the first bad write: the state keeps its bytes, the process goes on and opens again, and the old code can still undo it", async () => {
  const dir = await seeded()
  const b = await one(dir, P, uncolored)
  expect(why(await b.exit("undo"))).toBe("misfit:items")
  expect(rows(dir, "steps/p").at(-1)).toMatchObject({ type: "refused", body: { reason: "misfit:items" } })
  expect(rows(dir, "steps/p").at(-1)!.body.changes).toBeUndefined()
  expect(await all(b)).toEqual([])
  await b.tell("save", { text: "bread" }) // new work goes on, and can be undone
  expect(why(await b.exit("undo"))).toBe("done")
  expect(why(await b.exit("undo"))).toBe("misfit:items") // and there undo stops, each time
  await b.kill()
  expect(await opening(dir, uncolored)).toBe("opened")
  const old = await one(dir, P, colored)
  await old.tell("undo")
  expect(await all(old)).toEqual(["milk"])
})

it("before accepting, a rehearsal on a copy of the file says how far undo goes, and the file itself is not touched", async () => {
  const dir = await seeded()
  const before = rows(dir, "")
  const copy = folder()
  const db = new DatabaseSync(join(dir, "ledger.db"), { readOnly: true })
  db.exec(`VACUUM INTO '${join(copy, "ledger.db")}'`)
  db.close()
  const rehearsal = await one(copy, P, uncolored)
  const steps: Array<string> = []
  while (steps.length < 100) {
    const exit: any = await rehearsal.exit("undo")
    steps.push(why(exit) === "done" ? exit.value[0]._tag : why(exit))
    if (steps.at(-1) !== "undone") break
  }
  expect(steps).toEqual(["misfit:items"])
  expect(rows(dir, "")).toEqual(before)
})

it("an accepted change that only adds a state can still be taken back. One that renames cannot", async () => {
  const renaming: any = P.toLayer(Effect.gen(function*() {
    const cards = yield* State.make("cards", Texts, { renamedFrom: ["texts"] })
    return (yield* Undo.make()).around(handlers(cards))
  }) as any)
  for (const [next, back] of [[undoable(State.make("tags", Texts)), "opened"], [renaming, expect.arrayContaining([expect.stringContaining(`"texts" is an old name of "cards"`)])]] as const) {
    const dir = folder()
    await (await one(dir, P, undoable())).kill()
    expect(await opening(dir, next)).toBe("opened")
    expect(await opening(dir, undoable())).toEqual(back)
  }
})
void Array
