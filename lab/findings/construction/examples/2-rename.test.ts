/**
 * Shows: renaming a variable changes nothing that is saved. Renaming the saved name either keeps the history or is
 * refused before the first write, and then the old code goes on as if nothing had happened.
 */
import { Array, Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"

import { Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import { folder, one, rows } from "../test/support.ts"

const Notes = Program.make("notes", {
  inputs: { save: { text: Schema.String }, all: {}, ...Undo.inputs },
  events: { all: { texts: Schema.Array(Schema.String) }, ...Undo.events }
})
const Texts = Schema.Array(Schema.String).pipe(Schema.withConstructorDefault(Effect.succeed([])))

const original = Notes.toLayer(Effect.gen(function*() {
  const notes = yield* State.make("notes", Texts)
  const undo = yield* Undo.make()
  return undo.around({
    save: ({ text }: { readonly text: string }) => State.update(notes, Array.append(text)),
    all: () => Effect.flatMap(State.get(notes), (texts) => Notes.emit("all", { texts }))
  })
}))
/** The same code after `const notes` became `const cards`. What it is saved under is an argument here. */
const cardsSavedAs = (name: string, options?: State.Options) =>
  Notes.toLayer(Effect.gen(function*() {
    const cards = yield* State.make(name, Texts, options)
    const undo = yield* Undo.make()
    return undo.around({
      save: ({ text }: { readonly text: string }) => State.update(cards, Array.append(text)),
      all: () => Effect.flatMap(State.get(cards), (texts) => Notes.emit("all", { texts }))
    })
  }))

type Copy = Awaited<ReturnType<typeof one<typeof Notes>>>
const all = async (p: Copy) => ((await p.tell("all"))[0] as any).texts
const then = async (p: Copy, tag: string) => (await p.tell(tag), await all(p))
/** All that is on file, but for the random name of each open. */
const file = (dir: string) => rows(dir, "").map(({ body, id, stream, type }) => ({ stream, type, body, id: type === "opened" ? "" : id }))
const seeded = async () => {
  const dir = folder()
  const p = await one(dir, Notes, original)
  await p.tell("save", { text: "milk" }, "1")
  await p.tell("save", { text: "bread" }, "2")
  return { dir, p }
}

describe("renaming the variable", () => {
  it("saves the same bytes, and each version opens what the other saved", async () => {
    const files = []
    for (const [first, second] of [[original, cardsSavedAs("notes")], [cardsSavedAs("notes"), original]] as const) {
      const dir = folder()
      const a = await one(dir, Notes, first)
      await a.tell("save", { text: "milk" }, "1")
      await a.kill()
      const b = await one(dir, Notes, second)
      await b.tell("save", { text: "bread" }, "2")
      await b.tell("undo", {}, "3")
      files.push(file(dir))
    }
    expect(files[0]).toEqual(files[1])
  })
})

describe("renaming what it is saved under", () => {
  it("with nothing said, is refused before the first write. The copy that runs goes on, and the old code opens it again", async () => {
    const { dir, p } = await seeded()
    const before = file(dir)
    await expect(one(dir, Notes, cardsSavedAs("cards"))).rejects.toMatchObject({
      _tag: "NotOpened",
      problems: [`no state is named "notes", and one is saved`]
    })
    expect(file(dir)).toEqual(before)
    await p.tell("save", { text: "eggs" }) // The refused copy did not take the process from it.
    await p.kill()
    const old = await one(dir, Notes, original)
    expect(await then(old, "undo")).toEqual(["milk", "bread"])
    expect(await then(old, "undo")).toEqual(["milk"])
  })

  it("with its old name given, keeps the notes and the history: undo and redo go across the change of name", async () => {
    const { dir, p } = await seeded()
    await p.kill()
    const renamed = cardsSavedAs("cards", { renamedFrom: ["notes"] })
    const next = await one(dir, Notes, renamed)
    await next.tell("save", { text: "eggs" })
    // The case that lost every note in the agent experiment: open old notes, save one, press undo.
    expect(await then(next, "undo")).toEqual(["milk", "bread"])
    expect(await then(next, "undo")).toEqual(["milk"])
    await next.kill()
    const again = await one(dir, Notes, renamed)
    expect(await then(again, "redo")).toEqual(["milk", "bread"])
    expect(await then(again, "redo")).toEqual(["milk", "bread", "eggs"])
  })

  it("is on record: the option can go once a process was opened with it, and the old code is refused and told why", async () => {
    const { dir, p } = await seeded()
    await p.kill()
    await (await one(dir, Notes, cardsSavedAs("cards", { renamedFrom: ["notes"] }))).kill()
    await expect(one(dir, Notes, original)).rejects.toMatchObject({
      problems: [expect.stringContaining(`"notes" is an old name of "cards"`), `no state is named "cards", and one is saved (its old names: notes)`]
    })
    expect(await then(await one(dir, Notes, cardsSavedAs("cards")), "undo")).toEqual(["milk"])
  })

  it("twice, with only the last old name given, still reads the oldest history", async () => {
    const { dir, p } = await seeded()
    await p.kill()
    await (await one(dir, Notes, cardsSavedAs("cards", { renamedFrom: ["notes"] }))).kill()
    const third = await one(dir, Notes, cardsSavedAs("slips", { renamedFrom: ["cards"] }))
    expect([await then(third, "undo"), await then(third, "undo"), await then(third, "redo")]).toEqual([["milk"], [], ["milk"]])
  })

  it("reaches a library's private name only through the library: refused until Sequence is told its old name", async () => {
    const Ids = Program.make("ids", { inputs: { next: {} }, events: { is: { n: Schema.Int } } })
    const named = (...ids: Parameters<typeof Sequence.make>) =>
      Ids.toLayer(Effect.map(Sequence.make(...ids), (ids) => ({ next: () => Effect.flatMap(ids.next, (n) => Ids.emit("is", { n })) })))
    const dir = folder()
    const p = await one(dir, Ids, named("note-ids"))
    await p.tell("next")
    await p.kill()
    await expect(one(dir, Ids, named("card-ids"))).rejects.toMatchObject({ problems: [`no state is named "note-ids/next", and one is saved`] })
    expect(await (await one(dir, Ids, named("card-ids", { renamedFrom: ["note-ids"] }))).tell("next")).toMatchObject([{ n: 2 }])
  })
})
