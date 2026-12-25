/**
 * Shows: one program makes two searches at once of another by mail. Each answer comes back to its search by `ref`, once, with a stop
 * at any write on the way and a reopen after it.
 */
import { Effect, Scope } from "effect"
import { expect, it } from "vitest"

import { Process } from "../kalfa/index.ts"
import * as Call from "../lib/Call.ts"
import { Desk, DeskLayer } from "../programs/Desk.ts"
import { Notes, NotesLayer, Save, Search } from "../programs/NotesWithReplies.ts"
import { folder, one, rows, said, until } from "../test/support.ts"

/** Notes and the desk on one ledger, joined by calls. */
const open = async (dir: string, kill?: number) => {
  const settings = { recheck: "20 millis" } as const
  const desk = await one(dir, Desk, DeskLayer, { id: "desk" })
  const notes = await desk.run(Process.make(Notes, { id: "notes", settings }).pipe(Scope.provide(desk.scope), Effect.provide(NotesLayer)))
  if (kill !== undefined) desk.disk.killAt(kill)
  await desk.run(Call.connect({ from: desk.p, event: "asked", to: notes, rpc: Search, answer: "answered" }).pipe(Scope.provide(desk.scope)))
  return { desk, notes }
}
const shown = (dir: string) => said(dir, "desk").flatMap(({ shown }) => (shown ? [shown] : [])).sort((a, b) => (a.ref < b.ref ? -1 : 1))
const both = [
  { ref: "r1", asked: "milk", texts: ["oat milk"] },
  { ref: "r2", asked: "bread", texts: ["rye bread"] }
]
const seeded = async () => {
  const dir = folder()
  const { desk, notes } = await open(dir)
  for (const text of ["oat milk", "rye bread"]) await desk.run(Call.ask(notes, Save, { text }, { ref: text.replace(" ", "-") }))
  return { dir, desk, notes }
}

it("two searches at once: each answer goes to its own search, and one search asked twice at once is two refs with two answers", async () => {
  const { desk, dir } = await seeded()
  await Promise.all([desk.tell("look", { ref: "r1", text: "milk" }), desk.tell("look", { ref: "r2", text: "bread" })])
  await until(() => shown(dir).length === 2)
  expect(shown(dir)).toEqual(both)
  await Promise.all([desk.tell("look", { ref: "r3", text: "milk" }), desk.tell("look", { ref: "r4", text: "milk" })])
  await until(() => shown(dir).length === 4)
  expect(shown(dir).slice(2).map(({ ref }) => ref)).toEqual(["r3", "r4"])
})

it("a stop at each write between the question and the answer: after the reopen both answers are there, once, each at its search", async () => {
  let killed = 0
  for (let write = 1; write <= 12; write++) {
    const { desk, dir } = await seeded()
    await desk.kill()
    const cut = await open(dir, write)
    const looks = Promise.allSettled([cut.desk.tell("look", { ref: "r1", text: "milk" }, "l1"), cut.desk.tell("look", { ref: "r2", text: "bread" }, "l2")])
    await Promise.race([cut.desk.disk.died, until(() => cut.desk.disk.dead() || shown(dir).length === 2)])
    if (cut.desk.disk.dead()) killed += 1
    await cut.desk.kill()
    await Promise.race([looks, new Promise((resolve) => setTimeout(resolve, 50))])
    const { desk: again } = await open(dir)
    await Promise.all([again.tell("look", { ref: "r1", text: "milk" }, "l1"), again.tell("look", { ref: "r2", text: "bread" }, "l2")])
    await until(() => shown(dir).length === 2)
    await again.kill()
    expect([write, shown(dir)]).toEqual([write, both])
    expect(rows(dir, "inbox/notes").filter(({ type }) => type === "search").length).toBe(2)
  }
  expect(killed).toBeGreaterThanOrEqual(10)
})
