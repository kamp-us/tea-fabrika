/** "Can I try a change and decline it?" On the study's kernel as it is, with `Look.ts` beside it. What needs the patch is in `mends/`. */
import { copyFileSync } from "node:fs"
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Effect, Layer, ManagedRuntime, Schema } from "effect"
import { describe, expect, it } from "vitest"
import * as Disk from "../../../candidates/ledger/test/disk.ts"
import { all, Every, folder, handlers, none, one, opening, P, plain, Program, rows, sleep, State, Texts, Undo, undoable, until, Zero } from "../kit.ts"
import { look } from "./Look.ts"

const examine = async (dir: string, layer: any, program: any = P) => {
  const disk = Disk.open(join(dir, "ledger.db"))
  const runtime = ManagedRuntime.make(Layer.provideMerge(layer, disk.layer) as Layer.Layer<any>)
  try {
    return await runtime.runPromise(look(program, "p"))
  } finally {
    disk.kill()
  }
}
/** Every row of every table, and SQLite's own count of what other connections committed. */
const watch = (dir: string) => {
  const db = new DatabaseSync(join(dir, "ledger.db"), { readOnly: true })
  const read = () => {
    const tables = (db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as any[]).map(({ name }) => name)
    return JSON.stringify([db.prepare("PRAGMA data_version").get(), tables.map((name) => [name, db.prepare(`SELECT * FROM "${name}"`).all()])], (_, value) => (typeof value === "bigint" ? String(value) : value))
  }
  return { read, close: () => db.close() }
}
const adding = undoable(State.make("tags", Texts))
const renaming: any = P.toLayer(Effect.gen(function*() {
  const cards = yield* State.make("cards", Texts, { renamedFrom: ["texts"] })
  return (yield* Undo.make()).around(handlers(cards))
}) as any)
const clashing = undoable(State.make("texts", Zero))
/** A process that saved "milk" and accepted "bread", and whose copy died before the step of "bread". */
const seeded = async () => {
  const dir = folder()
  const a = await one(dir, P, undoable())
  await a.tell("save", { text: "milk" })
  a.disk.killAt(2)
  void a.exit("save", { text: "bread" }, "waiting").catch(() => undefined)
  await a.disk.died
  await a.kill()
  expect(rows(dir, "inbox/p").length).toBe(2)
  return dir
}

describe("1. a look", () => {
  it.each<[string, any, object]>([
    ["adds a state", adding, { fits: true, adds: ["tags"], renames: {}, unreadable: [] }],
    ["renames a state", renaming, { fits: true, adds: [], renames: { texts: "cards" }, unreadable: [] }],
    ["is refused", clashing, { fits: false, problems: expect.arrayContaining([`two states are named "texts"`]) }]
  ])("at code that %s says what accepting would do. No row and no commit is different after it", async (_, next, seen) => {
    const dir = await seeded()
    const store = watch(dir)
    const before = store.read()
    expect(await examine(dir, next)).toEqual(seen)
    expect(store.read()).toBe(before)
    store.close()
  })
  it("the watch above does see a change: accepting is one", async () => {
    const dir = await seeded()
    const store = watch(dir)
    const before = store.read()
    expect(await opening(dir, adding)).toBe("opened")
    expect(store.read()).not.toBe(before)
    store.close()
  })
  it("tells of an accepted message that the new code cannot read (`U10`), which accepting would use up", async () => {
    const dir = await seeded()
    const Next = Program.make("p", { inputs: { save: { text: Schema.String, list: Schema.String }, all: {}, ...Undo.inputs }, events: P.events })
    const next = Next.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      return (yield* Undo.make()).around(handlers(texts))
    }) as any) as any
    expect(await examine(dir, next, Next)).toMatchObject({ fits: true, unreadable: ["waiting"] })
  })
  it("LIMIT of construction: a look runs the program's construction, so a timer forked there can do its outside work, for a change nobody accepted", async () => {
    let calls = 0
    const dir = folder()
    await (await one(dir, P, plain())).kill()
    await examine(dir, plain(Effect.andThen(Every.make("scan", "1 hour", Effect.sync(() => void calls++)), Effect.sleep("5 millis"))))
    expect(calls).toBe(1)
  })
})

describe("2. after declining", () => {
  it.each([["adds a state", adding], ["renames a state", renaming], ["is refused", clashing]])(
    "code that %s: the old version finishes the message that was already accepted, and undo goes on, as if nobody had looked", async (_, next) => {
      const [looked, plainly] = [await seeded(), await seeded()]
      await examine(looked, next)
      const states = []
      for (const dir of [looked, plainly]) {
        const old = await one(dir, P, undoable())
        await until(() => rows(dir, "steps/p").some(({ type, body }) => type === "step" && body.cursor === 2))
        const seen = [await all(old)]
        await old.tell("undo")
        seen.push(await all(old))
        states.push([seen, rows(dir, "steps/p").map(({ body, type }) => [type, body])])
      }
      expect(states[0]).toEqual(states[1])
      expect((states[0] as any)[0]).toEqual([["milk", "bread"], ["milk"]])
    })
  it("a look beside an old copy that is running does not end it", async () => {
    const dir = folder()
    const old = await one(dir, P, undoable())
    await old.tell("save", { text: "milk" })
    await examine(dir, adding)
    await old.tell("save", { text: "bread" })
    expect(await all(old)).toEqual(["milk", "bread"])
    expect(rows(dir, "steps/p").filter(({ type }) => type === "opened")).toHaveLength(1)
  })
  it("CONTROL, `U6`: an open is an acceptance. The same code opened, with no message, and the old version is locked out", async () => {
    const dir = await seeded()
    expect(await opening(dir, adding)).toBe("opened")
    expect(await opening(dir, undoable())).toEqual([`no state is named "tags", and one is saved`])
  })
})
void [none, sleep, copyFileSync]
