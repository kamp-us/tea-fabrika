import { expect, it } from "vitest"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { folder, one, rows, said } from "./support.ts"

it("Notes: saves, finds, replies, undoes, and goes on after a kill", async () => {
  const dir = folder()
  const a = await one(dir, Notes, NotesLayer)
  await a.tell("save", { text: "buy milk" })
  await a.tell("save", { text: "read a book" })
  expect(await a.tell("find", { text: "milk" })).toMatchObject([{ id: 1, text: "buy milk" }])
  await a.tell("archive", { id: 1 })
  await a.kill()
  const b = await one(dir, Notes, NotesLayer)
  expect(await b.run(b.p.view("active"))).toMatchObject([{ id: 2 }])
  await b.tell("undo")
  expect(await b.run(b.p.view("active"))).toMatchObject([{ id: 1 }, { id: 2 }])
  await b.tell("undo")
  await b.tell("redo")
  await b.tell("save", { text: "third" })
  expect(said(dir).map((event) => Object.keys(event)[0])).toEqual(["saved", "saved", "found", "archived", "undone", "undone", "redone", "saved"])
  expect(said(dir).at(-1)).toMatchObject({ saved: { note: { id: 3 } } })
  if (process.env["SHOW"]) for (const row of rows(dir, "")) console.log(row.stream, row.type, JSON.stringify(row.body))
})
