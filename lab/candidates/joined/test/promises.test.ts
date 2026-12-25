/** Promises of the kernel that the suite, the kill sweeps and the breaks do not reach. */
import { join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { Process, Program, State } from "../kalfa/index.ts"
import { all, folder, one, P, plain, rows, undo, undoable } from "../breaks/kit.ts"

const edit = (dir: string, sql: string) => {
  const db = new DatabaseSync(join(dir, "ledger.db"))
  db.exec(sql)
  db.close()
}

it("a damaged snapshot, half a snapshot and none at all: the steps are read, and nothing is lost", async () => {
  for (const sql of [
    `UPDATE ledger_entries SET body = json_set(body, '$.text', replace(json_extract(body, '$.text'), 'tea', 'pee')) WHERE stream = 'snapshots/p'`,
    `UPDATE ledger_entries SET body = json_set(body, '$.text', substr(json_extract(body, '$.text'), 1, 40)) WHERE stream = 'snapshots/p'`,
    `DELETE FROM ledger_entries WHERE stream = 'snapshots/p'`
  ]) {
    const dir = folder()
    const settings = { snapshot: 200 }
    const a = await one(dir, P, undoable(), { settings })
    for (let i = 0; i < 20; i++) await a.tell("save", { text: `tea ${i}` })
    await a.kill()
    expect(rows(dir, "snapshots/p").length).toBeGreaterThan(1)
    edit(dir, sql)
    const b = await one(dir, P, undoable(), { settings })
    expect((await all(b)).length).toBe(20)
    await undo(dir, b)
    expect((await all(b)).at(-1)).toBe("tea 18")
  }
})

it("a step that is more than one entry may hold is refused whole, and the process goes on", async () => {
  const Big = Program.make("p", { inputs: { grow: { by: Schema.Int } }, views: { size: Schema.Int } })
  const layer = Big.toLayer(Effect.gen(function*() {
    const text = yield* State.make("text", { schema: Schema.String, defaultValue: () => "" })
    yield* Big.view("size", Effect.map(State.get(text), (text) => text.length))
    return Big.of({ grow: ({ by }) => State.update(text, (text) => text + "x".repeat(by)) })
  }))
  const p = await one(folder(), Big, layer)
  await p.tell("grow", { by: 1000 })
  expect(String(await p.exit("grow", { by: 5_000_000 }))).toContain("too big")
  await p.tell("grow", { by: 1 })
  expect(await p.run(p.p.view("size"))).toBe(1001)
})

it("a message that is too big is refused before it is taken in", async () => {
  const dir = folder()
  const p = await one(dir, P, plain())
  expect(String(await p.exit("save", { text: "x".repeat(5_000_000) }))).toContain("too big")
  expect(rows(dir, "inbox/p").length).toBe(0)
})

it("a process that stopped tells the author's own error, also when a test runner reads it from a bare copy", () => {
  const bare = Object.assign(Object.create(null), { message: "my real bug" })
  for (const cause of [new Error("my real bug"), bare]) expect(new Process.Stopped({ process: "p", cause }).message).toBe("p stopped: my real bug")
  expect(new Process.Stopped({ process: "p", cause: Object.create(null) }).message).toBe("p stopped: {}")
})
