/** The owner form on this kernel, attacked. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, folder, one, opening, Owned, P, Program, State, Texts, why, Zero } from "../kit.ts"

const Notes = () => Program.make("notes", { inputs: { save: { text: Schema.String } } })
const save = (texts: State.State<ReadonlyArray<string>>) => ({ save: ({ text }: { readonly text: string }) => State.update(texts, (all) => [...all, text]) })

describe("mistakes that compile and stop the process", () => {
  it("W1: a state of the wrong owner. The process opens, dies at the first use, and the message kills it at every open", async () => {
    const [Mine, Other] = [Notes(), Program.make("other", { inputs: {} })]
    const wrong = Owned.of(Other).state("texts", Texts)
    const layer = Owned.of(Mine).toLayer(Mine.of(save(wrong)))
    const dir = folder()
    const a = await one(dir, Mine, layer as any)
    expect(why(await a.exit("save", { text: "a" }))).toMatch(/was not made while this process was constructed/)
    await a.kill()
    const b = await one(dir, Mine, layer as any)
    expect(await b.run(b.p.ended)).toMatchObject({ _tag: "Stopped" })
  })
  it("W2: `Owned.of(Notes)` called in two files is two owners. The state of the second file is in no list, and a clash between the two is not seen", async () => {
    const Mine = Notes()
    const [one_, two] = [Owned.of(Mine), Owned.of(Mine)] // one in notes.ts, one in handlers.ts
    const texts = one_.state("texts", Texts)
    expect(() => two.state("texts", Zero)).not.toThrow()
    const dir = folder()
    const a = await one(dir, Mine, two.toLayer(Mine.of(save(texts))) as any)
    expect(why(await a.exit("save", { text: "a" }))).toMatch(/was not made/)
  })
  it("W3: a file loaded late, with an owner of its own, does not throw: the guard counts for one call of `of`", () => {
    const Mine = Notes()
    Owned.of(Mine).toLayer(Mine.of({ save: () => Effect.void }))
    expect(() => Owned.of(Mine).state("late", Texts)).not.toThrow()
  })
})
it("W4: a name that construction refuses passes here: a state is made in the place of a family's member, and the two share one value", async () => {
  const Room = Program.make("room", { inputs: { member: {}, state: {} }, replies: { state: Schema.Array(Schema.String) } })
  const { state, toLayer } = Owned.of(Room)
  const mine = state("room//a", Texts)
  const layer = toLayer(Effect.gen(function*() {
    const room = yield* State.family("room", Texts)
    return Room.of({ member: () => State.set(room("a"), ["private"]), state: () => State.get(mine) })
  }))
  const copy = await one(folder(), Room, layer as any)
  await copy.tell("member")
  expect(await copy.tell("state")).toEqual(["private"])
  await copy.kill()
  // The same name, in construction:
  expect(await opening(folder(), Room.toLayer(Effect.as(State.make("room//a", Texts), Room.of({ member: () => Effect.void, state: () => Effect.succeed([]) }))) as any, Room)).toEqual([expect.stringContaining("cannot be a name")])
})
it("HOLDS: two programs that share a state on purpose declare it for each, and each process has its own value", async () => {
  const [A, B] = [Notes(), Program.make("b", { inputs: { save: { text: Schema.String } } })]
  const shared = { ...Texts }
  const [a, b] = [A, B].map((program) => { const { state, toLayer } = Owned.of(program as any); const texts = state("texts", shared); return { layer: toLayer(save(texts) as any), program } })
  const dir = folder()
  const [first, second] = [await one(dir, a!.program as any, a!.layer as any, { id: "a" }), await one(dir, b!.program as any, b!.layer as any, { id: "b" })]
  await first.tell("save", { text: "x" })
  expect([await first.run((first.p as any).saved("texts")), await second.run((second.p as any).saved("texts"))]).toEqual([["x"], []])
})
void [all, P]
