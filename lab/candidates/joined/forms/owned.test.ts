/** Two ways to write a state, one kernel and one check behind them. */
import { Effect, Schema } from "effect"
import { describe, expect, it } from "vitest"
import { all, folder, looking, one, opening, P, rows, State, Texts, undo, Undo, undoable, Zero } from "../breaks/kit.ts"
import * as Owned from "./Owned.ts"

/** The program of the breaks in the owner's form: `texts` is declared outside, Undo is made in construction. */
const owned = (name = "texts", options: object = {}, more: (state: ReturnType<typeof Owned.of<typeof P>>["state"]) => unknown = () => undefined, before: Effect.Effect<unknown, never, any> = Effect.void) => {
  const { state, toLayer } = Owned.of(P)
  const texts = state(name, { ...Texts, ...options })
  more(state)
  return toLayer(Effect.gen(function*() {
    yield* before
    yield* P.view("all", State.get(texts))
    return P.of({ save: ({ text }) => State.update(texts, (list) => [...list, text]), ...(yield* Undo.make()) })
  }) as any) as any
}

describe("the owner's form", () => {
  it("each form goes on where the other stopped, undo included, and they write the same records", async () => {
    const [mixed, plain] = [folder(), folder()]
    for (const [dir, layers] of [[mixed, [owned(), undoable(), owned()]], [plain, [undoable(), undoable(), undoable()]]] as const) {
      for (const [i, layer] of layers.entries()) {
        const copy = await one(dir, P, layer)
        await copy.tell("save", { text: String(i) }, `m${i}`)
        if (i === 2) { await undo(dir, copy); await undo(dir, copy); expect(await all(copy)).toEqual(["0"]) }
        await copy.kill()
      }
    }
    const steps = (dir: string) => rows(dir, "steps/p").filter(({ type }) => type === "step").map(({ body }) => body)
    expect(steps(mixed)).toEqual(steps(plain))
  })
  it("the same check stands behind both: the same words for the same fault, in a look and in an open", async () => {
    const dir = folder()
    const a = await one(dir, P, owned())
    await a.tell("save", { text: "milk" })
    await a.kill()
    const faults = [
      [owned("cards"), undoable(Effect.void, "cards")],
      [owned("texts", { schema: Schema.Array(Schema.Int) }), undoable(Effect.void, "texts", { schema: Schema.Array(Schema.Int) })],
      [owned("texts", {}, undefined, State.make("texts", Zero)), undoable(State.make("texts", Zero))]
    ]
    for (const [mine, theirs] of faults) {
      const said = await opening(dir, mine)
      expect(said).not.toBe("opened")
      expect([await opening(dir, theirs), (await looking(dir, mine)).problems, (await looking(dir, theirs)).problems]).toEqual([said, said, said])
    }
    expect(await all(await one(dir, P, owned("cards", { renamedFrom: ["texts"] })))).toEqual(["milk"])
  })
  it("a name twice, and a file that is loaded too late, throw where they are written", () => {
    expect(() => owned("texts", {}, (state) => state("texts", Zero))).toThrow(/two states of "p"/)
    const { state, toLayer } = Owned.of(P)
    void toLayer
    ;(toLayer as any)({})
    expect(() => state("late", Zero)).toThrow(/loaded too late/)
  })
  it("one handle serves two processes at once, and each has its own value", async () => {
    const dir = folder()
    const layer = owned()
    const [a, b] = [await one(dir, P, layer, { id: "a" }), await one(dir, P, layer, { id: "b" })]
    await a.tell("save", { text: "of a" })
    await b.tell("save", { text: "of b" })
    expect([await all(a), await all(b)]).toEqual([["of a"], ["of b"]])
  })
})
