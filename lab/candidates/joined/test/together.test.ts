/** Two processes that work together: a question that gets its own answer, and a listener that comes late. */
import { Effect, Layer, Scope } from "effect"
import { expect, it } from "vitest"
import { Desk, DeskLayer, Search } from "../examples/Desk.ts"
import { Follower, FollowerLayer, Shelf, ShelfLayer, Whole } from "../examples/Shelf.ts"
import { Connection } from "../kalfa/index.ts"
import { Notes, NotesLayer } from "../programs/Notes.ts"
import { folder, gate, one, rows, said, until } from "./support.ts"

it("a program asks another and gets the answer to its own question, also when it stops between the two", async () => {
  const dir = folder()
  const notes = await one(dir, Notes, NotesLayer, { id: "notes" })
  await notes.tell("save", { text: "buy tea" })
  let asked = 0
  const find = (hold: Effect.Effect<void>) =>
    DeskLayer.pipe(Layer.provide(Layer.succeed(Search, (text, id) =>
      Effect.promise(() => (asked++, notes.run(notes.p.send("find", { text }, { id })))).pipe(Effect.tap(() => hold)) as Effect.Effect<any>)))
  const first = await one(dir, Desk, find(Effect.never), { id: "desk" })
  await first.tell("ask", { about: "tea" })
  await until(() => rows(dir, "inbox/notes").length === 2)
  await first.kill()
  await notes.tell("save", { text: "more tea" }) // After the question was answered, so it is not in the answer.
  await one(dir, Desk, find(Effect.void), { id: "desk" })
  await until(() => said(dir, "desk").length === 1)
  expect(said(dir, "desk")[0].answered.notes.map((note: any) => note.text)).toEqual(["buy tea"])
  expect([asked, rows(dir, "inbox/notes").length]).toEqual([2, 3]) // Asked twice under one id, and handled once.
})

it("a listener that comes late asks for the whole once, and from then on hears only what changes, an undo too", async () => {
  const dir = folder()
  const shelf = await one(dir, Shelf, ShelfLayer, { id: "shelf" })
  for (const id of ["a", "b", "c/d"]) await shelf.tell("put", { id, title: `book ${id}` })
  const door = gate()
  const layer = FollowerLayer.pipe(Layer.provide(Layer.succeed(Whole, (id) =>
    Effect.promise(() => shelf.run(shelf.p.send("all", {}, { id })) as Promise<any>).pipe(Effect.tap(() => door.wait)))))
  const follower = await one(dir, Follower, layer, { id: "follower" })
  await shelf.run(Effect.provideService(Connection.make("feed", { from: shelf.p, event: "now", to: follower.p, input: "heard" }), Scope.Scope, shelf.scope))
  await until(() => rows(dir, "inbox/shelf").length === 4)
  // These are newer than the answer that is on its way.
  await shelf.tell("put", { id: "a", title: "another" })
  await shelf.tell("undo")
  await shelf.tell("undo") // takes back c/d
  await until(() => rows(dir, "inbox/follower").length === 4)
  door.open()
  const all = () => follower.run(follower.p.view("all"))
  await until(async () => Object.keys(await all()).length === 2)
  expect(await all()).toEqual({ a: "book a", b: "book b" })
  await shelf.tell("redo")
  await until(async () => Object.keys(await all()).length === 3)
  expect(await all()).toEqual({ a: "book a", b: "book b", "c/d": "book c/d" })
})
