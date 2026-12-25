/** What the mended kernel does in the places where the breaks were. Run by `mended.mjs`, against the copy with `mends.patch`. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, folder, fresh, handlers, none, one, opening, P, plain, rows, State, Texts, Zero } from "../kit.ts"

const named = (name: string, more: Effect.Effect<unknown, never, any> = Effect.void): any =>
  P.toLayer(Effect.andThen(more, Effect.map(State.make(name, Texts), (texts) => ({ ...handlers(texts), ...none }))) as any)
const seeded = async (layer: any) => {
  const dir = folder()
  const copy = await one(dir, P, layer)
  await copy.tell("save", { text: "milk" })
  await copy.kill()
  return dir
}

describe("the looser rename check: a missing name is refused only when some state made here has nothing saved", () => {
  it("a rename is still refused, also with a flag turned off in the same start", async () => {
    const dir = await seeded(named("texts", State.make("beta", Zero)))
    expect(await opening(dir, named("cards"))).toHaveLength(2)
    expect(await opening(dir, named("cards", State.make("beta", Zero)))).toEqual([`no state is named "texts", and one is saved`])
  })
  it("its price: a state renamed to the name of one that is dropped in the same release opens, and reads the dropped one's value", async () => {
    const dir = await seeded(named("texts", State.make("old", Texts)))
    const copy = await one(dir, P, named("old"))
    expect(await all(copy)).toEqual([]) // "milk" is under "texts". The strict check refuses this start.
  })
  it("a new release that only adds a state can be taken back, and the state is there when it comes again", async () => {
    const next = named("texts", State.make("tags", Texts))
    const dir = await seeded(named("texts"))
    for (const layer of [next, named("texts"), next]) expect(await opening(dir, layer)).toBe("opened")
  })
})

it("a step that lands between the look and the claim is seen, and the program is constructed once", async () => {
  const dir = await seeded(plain())
  const old = await one(dir, P, plain())
  let constructions = 0
  const next = await one(dir, P, plain(Effect.promise(async () => { if (++constructions === 1) await old.tell("save", { text: "bread" }) })))
  expect([constructions, await all(next)]).toEqual([1, ["milk", "bread"]])
})
it("when construction has read what changed meanwhile, it runs again and reads the new value", async () => {
  const dir = await seeded(plain())
  const old = await one(dir, P, plain())
  const read: Array<unknown> = []
  const layer = P.toLayer(Effect.gen(function*() {
    const texts = yield* State.make("texts", Texts)
    read.push(yield* State.get(texts))
    if (read.length === 1) yield* Effect.promise(() => old.tell("save", { text: "bread" }))
    return { ...handlers(texts), ...none }
  }) as any) as any
  await one(dir, P, layer)
  expect(read).toEqual([["milk"], ["milk", "bread"]])
})
