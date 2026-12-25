/** `U9` once more, on a list: undo is taken out for a while and put back. */
import { Effect, Schema } from "effect"
import { expect, it } from "vitest"
import { folder, one, Program, State, undo, Undo } from "../kit.ts"

it("U9b: undo finds a place that looks right and takes back another note's change, and says it went well", async () => {
  const Note = Schema.Struct({ id: Schema.Int, archived: Schema.Boolean })
  const Notes = Program.make("p", { inputs: { add: { id: Schema.Int }, archive: { id: Schema.Int }, drop: { id: Schema.Int }, ...Undo.inputs }, events: Undo.events, views: { all: Schema.Array(Note) } })
  const code = (undoing: boolean): any => Notes.toLayer(Effect.gen(function*() {
    const notes = yield* State.make("notes", { schema: Schema.Array(Note), defaultValue: () => [] })
    yield* Notes.view("all", State.get(notes))
    const own = {
      add: ({ id }: any) => State.update(notes, (all) => [...all, { id, archived: false }]),
      archive: ({ id }: any) => State.update(notes, (all) => all.map((note) => (note.id === id ? { ...note, archived: true } : note))),
      drop: ({ id }: any) => State.update(notes, (all) => all.filter((note) => note.id !== id))
    }
    if (undoing) return { ...own, ...(yield* Undo.make()) }
    yield* State.retire("undo")
    return { ...own, undo: () => Effect.void, redo: () => Effect.void }
  }) as any)
  const dir = folder()
  const a = await one(dir, Notes, code(true))
  for (const id of [1, 2, 3]) await a.tell("add", { id })
  await a.tell("archive", { id: 2 }) // undo remembers: the second one was archived
  await a.kill()
  const b = await one(dir, Notes, code(false))
  await b.tell("drop", { id: 1 })
  await b.tell("archive", { id: 3 }) // now the second one is note 3, and it is archived
  await b.kill()
  const c = await one(dir, Notes, code(true))
  expect(await undo(dir, c)).toEqual({ undone: { of: "archive" } })
  expect(await c.run(c.p.view("all"))).toEqual([{ id: 2, archived: true }, { id: 3, archived: false }])
})
