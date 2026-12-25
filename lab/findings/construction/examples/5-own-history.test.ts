/** Shows: every process has its own history and its own counter, though all of them are constructed from one program value. */
import { Effect, Scope } from "effect"
import { expect, it } from "vitest"

import { Process } from "../kalfa/index.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { folder, one } from "../test/support.ts"

const saved = (events: ReadonlyArray<any>) => events[0].note.id

it("two processes side by side, on one ledger and in one runtime, share no history and no counter", async () => {
  const a = await one(folder(), Notes, NotesLayer, { id: "a" })
  const b = await a.run(Process.make(Notes, { id: "b" }).pipe(Scope.provide(a.scope), Effect.provide(NotesLayer)))
  expect(saved(await a.tell("save", { text: "milk" }))).toBe(1)
  expect(saved(await a.tell("save", { text: "bread" }))).toBe(2)
  expect(await a.run(b.send("undo", {}))).toMatchObject([{ _tag: "nothingToUndo" }])
  expect(saved(await a.run(b.send("save", { text: "eggs" })))).toBe(1)
  expect(await a.tell("undo")).toMatchObject([{ _tag: "undone", states: ["notes"] }])
  expect(await a.run(b.send("find", { text: "" }))).toMatchObject([{ notes: [{ id: 1, text: "eggs" }] }])
})

it("a process made after another has run, from the same program value, starts fresh. The first one, opened again, goes on", async () => {
  const dir = folder()
  const first = await one(dir, Notes, NotesLayer, { id: "a" })
  await first.tell("save", { text: "milk" })
  await first.tell("undo")
  await first.kill()
  const second = await one(dir, Notes, NotesLayer, { id: "b" })
  expect(await second.tell("redo")).toMatchObject([{ _tag: "nothingToRedo" }])
  expect(saved(await second.tell("save", { text: "eggs" }))).toBe(1)
  await second.kill()
  const again = await one(dir, Notes, NotesLayer, { id: "a" })
  expect(await again.tell("redo")).toMatchObject([{ _tag: "redone" }])
  expect(saved(await again.tell("save", { text: "bread" }))).toBe(2)
})
