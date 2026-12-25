/**
 * Shows: `yield* State.make(...)` looks like a hook and has none of a hook's rules. A state is known by its name, so order, loops,
 * helpers and conditions change nothing about whose value it is. One rule remains, and it is not of order: what was saved must
 * be made again at every start. Breaking it is refused at the start, with nothing written.
 */
import { Effect, Schema } from "effect"
import { describe, expect, expectTypeOf, it } from "vitest"

import { Program, State, type Step } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import { folder, one, rows } from "../test/support.ts"

const Zero = Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0)))
type Counts = Readonly<Record<string, State.State<number>>>

const P = Program.make("p", { inputs: { add: { to: Schema.String, by: Schema.Int }, look: {} }, events: { are: { all: Schema.Json } } })
/** A program that adds to the states it made, by name, and shows them all. */
const program = <R>(made: Effect.Effect<Counts, never, R>) =>
  P.toLayer(Effect.map(made, (counts) => ({
    add: ({ by, to }: { readonly by: number; readonly to: string }) => State.update(counts[to]!, (n) => n + by),
    look: () => Effect.flatMap(Effect.all(Object.fromEntries(Object.keys(counts).sort().map((name) => [name, State.get(counts[name]!)]))), (all) => P.emit("are", { all }))
  }))) as any
const start = (dir: string, made: Effect.Effect<Counts, never, any>) => one(dir, P, program(made))
type Copy = Awaited<ReturnType<typeof start>>
const look = async (p: Copy) => ((await p.tell("look"))[0] as any).all

const [a, b, c] = [State.make("a", Zero), State.make("b", Zero), State.make("c", Zero)]
const abc = Effect.gen(function*() {
  return { a: yield* a, b: yield* b, c: yield* c }
})
/** A process that holds a = 1, b = 20 and c = 300. */
const seeded = async () => {
  const dir = folder()
  const p = await start(dir, abc)
  for (const [to, by] of [["a", 1], ["b", 20], ["c", 300]] as const) await p.tell("add", { to, by })
  await p.kill()
  return dir
}
const refused = async (dir: string, made: Effect.Effect<Counts, never, any>) => {
  const before = rows(dir, "")
  const error = await start(dir, made).then(() => { throw new Error("it was opened") }, (error) => error)
  expect(rows(dir, "")).toEqual(before)
  return error.problems
}
const all = { a: 1, b: 20, c: 300 }

describe("the same values, whatever the order", () => {
  it.each<[string, Effect.Effect<Counts, never, any>]>([
    ["the lines in another order", Effect.gen(function*() {
      const three = yield* c
      const one = yield* a
      return { b: yield* b, a: one, c: three }
    })],
    ["a new state put before them all", Effect.gen(function*() {
      yield* State.make("new", Zero)
      return yield* abc
    })],
    ["in a loop, turned round", Effect.gen(function*() {
      const counts: Record<string, State.State<number>> = {}
      for (const name of ["c", "b", "a"]) counts[name] = yield* State.make(name, Zero)
      return counts
    })],
    ["in helper functions", Effect.gen(function*() {
      const pair = () => Effect.all({ c, a })
      return { ...(yield* pair()), b: yield* b }
    })],
    ["all at once, done in the order c, b, a", Effect.all({
      a: Effect.andThen(Effect.sleep("9 millis"), a),
      b: Effect.andThen(Effect.sleep("5 millis"), b),
      c
    }, { concurrency: "unbounded" })],
    ["under a condition that holds", Effect.gen(function*() {
      const [first, second] = [yield* a, yield* b]
      return { a: first, b: second, ...(Date.now() > 0 ? { c: yield* c } : {}) }
    })]
  ])("%s", async (_, made) => {
    expect(await look(await start(await seeded(), made))).toEqual(all)
  })
})

describe("under a condition that is false in this life", () => {
  const without = Effect.gen(function*() {
    return { a: yield* a, b: yield* b }
  })

  it("THE PRICE: once it was made, the start is refused without it. It does not read as retired, and its data is not touched", async () => {
    const dir = await seeded()
    expect(await refused(dir, without)).toEqual([`no state is named "c", and one is saved`])
    expect(await look(await start(dir, abc))).toEqual(all)
  })

  it("THE PRICE, even when nothing was ever written to it: its fresh value was saved when it was made", async () => {
    const dir = folder()
    await (await start(dir, abc)).kill()
    expect(await refused(dir, without)).toHaveLength(1)
  })

  it("the first start may leave it out, and a later one make it", async () => {
    const dir = folder()
    await (await start(dir, without)).kill()
    expect(await look(await start(dir, abc))).toEqual({ a: 0, b: 0, c: 0 })
  })

  it("the way to write it: make it always, and put the condition where it is used", async () => {
    const guarded = (on: boolean) => Effect.map(abc, ({ c, ...rest }): Counts => (on ? { ...rest, c } : rest))
    const dir = await seeded()
    const off = await start(dir, guarded(false))
    expect(await look(off)).toEqual({ a: 1, b: 20 })
    await off.kill()
    expect(await look(await start(dir, guarded(true)))).toEqual(all)
  })
})

describe("one name made more than once", () => {
  it.each<[string, Effect.Effect<Counts, never, any>, string]>([
    ["two lines with one name", Effect.andThen(State.make("a", Zero), abc), "a"],
    ["one declaration made twice", Effect.andThen(b, abc), "b"],
    ["one line run twice by a loop", Effect.andThen(Effect.forEach([1, 2], () => State.make("n", Zero)), abc), "n"]
  ])("%s is refused at the start", async (_, made, name) => {
    expect(await refused(await seeded(), made)).toEqual([`two states are named "${name}"`])
  })

  it("a loop that no longer reaches a saved name is refused too", async () => {
    const loop = (names: ReadonlyArray<string>) => Effect.map(Effect.forEach(names, (name) => Effect.map(State.make(name, Zero), (state) => [name, state] as const)), Object.fromEntries)
    expect(await refused(await seeded(), loop(["a", "b"]))).toEqual([`no state is named "c", and one is saved`])
  })
})

describe("the rule of place", () => {
  it("LIMIT: made in a forked fiber that comes too late, it is a defect in that fiber alone. A fresh process starts without it, and nobody is told", async () => {
    let late = "nothing yet"
    const forked = Effect.andThen(
      Effect.forkScoped(Effect.sleep("20 millis").pipe(Effect.andThen(c), Effect.catchDefect((error) => Effect.sync(() => void (late = String(error)))))),
      Effect.all({ a, b })
    )
    const p = await start(folder(), forked)
    await new Promise((resolve) => setTimeout(resolve, 60))
    expect(late).toMatch(/was made after its program was constructed/)
    expect(await look(p)).toEqual({ a: 0, b: 0 })
    // With data under that name, the start itself is refused.
    expect(await refused(await seeded(), forked)).toEqual([`no state is named "c", and one is saved`])
  })
})

describe("against a state declared beside the program (decision 1825)", () => {
  it("HAS: one declaration beside two programs, imported by both. Each process has its own value", async () => {
    const shared = State.make("shared", Zero) // It is a plain value until a construction makes it.
    const made = Effect.map(shared, (shared): Counts => ({ shared }))
    const [first, second] = [await start(folder(), made), await start(folder(), made)]
    await first.tell("add", { to: "shared", by: 5 })
    expect([await look(first), await look(second)]).toEqual([{ shared: 5 }, { shared: 0 }])
  })

  it("LOSES: a handler's requirements name no state. They say only that it reads, or that it writes", () => {
    const read = (state: State.State<number>) => State.get(state)
    const write = (state: State.State<number>) => State.set(state, 1)
    expectTypeOf<Effect.Services<ReturnType<typeof read>>>().toEqualTypeOf<State.CurrentProcess>()
    expectTypeOf<Effect.Services<ReturnType<typeof write>>>().toEqualTypeOf<Step.CurrentStep>()
  })

  it("LOSES, unless the program hands it out: a test or a page has no handle to read a state with", async () => {
    let handle: State.State<number> | undefined
    const p = await start(folder(), Effect.map(a, (a): Counts => ((handle = a), { a })))
    await p.tell("add", { to: "a", by: 3 })
    expect(await p.run(p.p.query(State.get(handle!)))).toBe(3) // Handed out by hand, the handle of this process does read.
    const [other] = [await start(folder(), Effect.all({ a }))]
    await expect(other.run(other.p.query(State.get(handle!)))).rejects.toThrow(/was not made while this process was constructed/)
  })

  it("HAS: a library's state used outside a handler, in work that construction starts (`lib/Every.ts`), and in a step that has no message", async () => {
    const { Step } = await import("../kalfa/index.ts")
    const own = Effect.gen(function*() {
      const [n, ids] = [yield* a, yield* Sequence.make("ids")]
      yield* Effect.forkScoped(Step.run(Effect.flatMap(ids.next, (id) => State.set(n, id))))
      return { a: n }
    })
    const p = await start(folder(), own as never)
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(await look(p)).toEqual({ a: 1 })
  })
})
