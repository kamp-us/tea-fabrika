/** Is it hooks under another name? Identity is the name alone, in every order and place I could think of. All of these HOLD. */
import { Effect, Layer, Schema, Context } from "effect"
import { describe, expect, it } from "vitest"
import { all, folder, handlers, none, one, opening, P, plain, rows, Sequence, State, Texts, Zero } from "../kit.ts"

const N = 6
const names = Array.from({ length: N }, (_, i) => `s${i}`)
/** Makes the states in the given order, each by another route, and writes the state's own name into it. */
const routes: ReadonlyArray<(name: string) => Effect.Effect<State.State<ReadonlyArray<string>>, never, any>> = [
  (name) => State.make(name, Texts),
  (name) => Effect.suspend(() => State.make(name, Texts)), // a helper
  (name) => Effect.map(Effect.forEach([name], (n) => State.make(n, Texts)), (made) => made[0]!), // a loop
  (name) => (name.length > 0 ? State.make(name, Texts) : Effect.die("no")), // a condition
  (name) => Effect.gen(function*() { return yield* Effect.gen(function*() { return yield* Effect.gen(function*() { return yield* State.make(name, Texts) }) }) }), // three calls deep
  (name) => State.make(["s", name.slice(1)].join(""), Texts) // computed
]
const seededRandom = (seed: number) => () => (seed = (seed * 48271) % 2147483647) / 2147483647
const shuffled = <A>(items: ReadonlyArray<A>, random: () => number) => items.map((item) => [random(), item] as const).sort((a, b) => a[0] - b[0]).map(([, item]) => item)

describe("identity is the name alone", () => {
  it("40 drawn programs: any order, any route, one after another on one file, each reads what the others saved under the name", async () => {
    const random = seededRandom(7)
    const dir = folder()
    const expected = new Map(names.map((name) => [name, [] as Array<string>]))
    for (let version = 0; version < 40; version++) {
      const seen = new Map<string, unknown>()
      const concurrency = random() < 0.5 ? 1 : "unbounded"
      const order = shuffled(names, random)
      const layer = P.toLayer(Effect.gen(function*() {
        const made = yield* Effect.forEach(order, (name) => Effect.map(routes[Math.floor(random() * routes.length)]!(name), (state) => [name, state] as const), { concurrency })
        return {
          ...none,
          save: ({ text }: { readonly text: string }) => Effect.forEach(made, ([name, state]) => State.update(state, (all) => [...all, `${name}:${text}`]), { discard: true }),
          all: () => Effect.forEach(made, ([name, state]) => Effect.map(State.get(state), (value) => void seen.set(name, value)), { discard: true })
        }
      }) as any) as any
      const copy = await one(dir, P, layer)
      await copy.tell("save", { text: `v${version}` })
      for (const name of names) expected.get(name)!.push(`${name}:v${version}`)
      await copy.tell("all")
      expect(Object.fromEntries(seen)).toEqual(Object.fromEntries(expected))
      await copy.kill()
    }
  })

  it("a library as a Layer, provided inside construction, is made in the process like any other", async () => {
    class Ids extends Context.Service<Ids, { readonly next: Effect.Effect<number, never, any> }>()("test/Ids") {}
    const layer = Layer.effect(Ids, Sequence.make("ids"))
    const program = P.toLayer(Effect.gen(function*() {
      const texts = yield* State.make("texts", Texts)
      const ids = yield* Ids
      return { ...none, ...handlers(texts), save: () => Effect.flatMap(ids.next, (n) => State.update(texts, (all) => [...all, String(n)])) }
    }).pipe(Effect.provide(layer)) as any) as any
    const dir = folder()
    for (let i = 0; i < 2; i++) {
      const copy = await one(dir, P, program)
      await copy.tell("save", { text: "" })
      if (i === 1) expect(await all(copy)).toEqual(["1", "2"])
      await copy.kill()
    }
  })

  it("a name computed from what is not fixed (a clock, a random id) is refused at the second start, never read as another", async () => {
    let n = 0
    const program = plain(Effect.suspend(() => State.make(`at-${n++}`, Zero)))
    const dir = folder()
    expect([await opening(dir, program), await opening(dir, program)]).toEqual(["opened", [`no state is named "at-0", and one is saved`]])
  })

  it("a name made twice is refused in every order, with equal and with different types, and before a byte is written", async () => {
    const two = [State.make("x", Zero), State.make("x", Texts)]
    for (const pair of [two, [...two].reverse(), [two[0]!, two[0]!]]) {
      const dir = folder()
      expect(await opening(dir, plain(Effect.all(pair as any) as any))).toEqual([`two states are named "x"`])
      expect(rows(dir, "")).toEqual([])
    }
  })
})
void Schema
