/** Way 5 on the study's kernel: what it keeps of today's page, what it costs, and which breaks it does not have. */
import { Array, Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { Program, State, folder, one, opening, all, none } from "../kit.ts"
import * as Owned from "./Owned.ts"

const make = () => Program.make("p", { inputs: { save: { text: Schema.String }, all: {}, undo: {}, redo: {} }, events: { all: { texts: Schema.Array(Schema.String) } } })
const Texts = { schema: Schema.Array(Schema.String), defaultValue: (): ReadonlyArray<string> => [] }
/** A library: it is told its owner, once, where it is declared. */
const Sequence = { make: (owner: Program.Any, name: string) => {
  const next = Owned.state(owner, `${name}/next`, { schema: Schema.Int, defaultValue: () => 1, reversible: false })
  return { next: State.modify(next, (n) => [n, n + 1] as const) }
} }
const page = (name = "notes", options: object = {}, twice = false) => {
  const Notes = make()
  const notes = Owned.state(Notes, name, { ...Texts, ...options })
  const ids = Sequence.make(Notes, "ids")
  if (twice) Sequence.make(Notes, "ids")
  const layer = Owned.implement(Notes, {
    ...none,
    save: Effect.fnUntraced(function*({ text }: { text: string }) {
      const id = yield* ids.next
      yield* State.update(notes, Array.append(`${id} ${text}`))
    }),
    all: () => Effect.flatMap(State.get(notes), (texts) => Notes.emit("all", { texts }))
  })
  return { Notes, notes, layer }
}

describe("a state made through its owner", () => {
  it("gets all three checks, the library's private state included, with each name written once and no list", async () => {
    const dir = folder()
    const { Notes, layer, notes } = page()
    const a = await one(dir, Notes, layer)
    await a.tell("save", { text: "milk" })
    // The handle is a plain key: a test or a page reads the state with it. In construction it cannot.
    expect(await a.run(a.p.query(State.get(notes)) as any)).toEqual(["1 milk"])
    await a.kill()
    const [renamed, said, clash, dropped] = [page("cards"), page("cards", { renamedFrom: ["notes"] }), page("notes", {}, true), page("notes", { schema: Schema.Array(Schema.Int) })]
    expect(await opening(dir, renamed.layer, renamed.Notes)).toEqual([`no state is named "notes", and one is saved`])
    expect(await opening(dir, clash.layer, clash.Notes)).toEqual([`two states are named "ids/next"`])
    expect(await opening(dir, dropped.layer, dropped.Notes)).toEqual([expect.stringMatching(/does not fit/)])
    const b = await one(dir, said.Notes, said.layer)
    expect(await all(b)).toEqual(["1 milk"])
  })
  it("COST: a file that is loaded after the program was implemented cannot add a state. It throws when it is loaded, so before any process", () => {
    const { Notes } = page()
    expect(() => Owned.state(Notes, "late", Texts)).toThrow(/loaded too late/)
  })
  it("COST: a state made through the wrong owner compiles, and is a defect at its first use. Construction cannot make this mistake", async () => {
    const [Mine, Other] = [make(), make()]
    const wrong = Owned.state(Other, "texts", Texts)
    const layer = Owned.implement(Mine, { ...none, all: () => Effect.void, save: () => State.set(wrong, ["x"]) })
    const copy = await one(folder(), Mine, layer)
    expect(String(await copy.exit("save", { text: "" }))).toMatch(/was not made while this process was constructed/)
  })
  it("that cost can go: when a state asks for its owner as `emit` does, a handler of another program does not compile where it is started", () => {
    const [Mine, Other] = [Program.make("mine", { inputs: { go: {} } }), Program.make("other", { inputs: { go: {} } })]
    const [right, wrong] = [Owned.owner(Mine).state("n", { schema: Schema.Int, defaultValue: () => 0 }), Owned.owner(Other).state("n", { schema: Schema.Int, defaultValue: () => 0 })]
    const starts = () => one(folder(), Mine, Mine.toLayer({ go: () => right.set(1) }))
    // @ts-expect-error: `Running<"other">` is not provided by `mine`
    const not = () => one(folder(), Mine, Mine.toLayer({ go: () => wrong.set(1) }))
    expect([starts, not]).toHaveLength(2)
  })
})
