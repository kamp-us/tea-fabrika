/** Rows of the report's table that no other test here holds. Each is a promise of the product's, asked of the bridge. */
import * as MemoryLedger from "@kalfa/ledger/memory"
import { Cause, Effect, Exit, Schedule, Schema } from "effect"
import { describe, expect, it } from "vitest"

import { Process, Program, State, Tool } from "../kalfa/index.ts"
import * as Later from "../lib/Later.ts"
import { folder, one, said, sleep, until } from "./support.ts"

const n = State.make("n", { schema: Schema.Int, defaultValue: () => 0 })
const P = Program.make("p", { inputs: { go: {}, die: {} }, events: { did: { n: Schema.Int } } })
const bump = Effect.gen(function*() {
  yield* P.emit("did", { n: yield* State.updateAndGet(n, (x) => x + 1) })
})
const layer = (go: Effect.Effect<void, never, any> = bump, die: Effect.Effect<void, never, any> = Effect.die("a bug")) =>
  P.toLayer({ go: () => go, die: () => die }) as any

/** Asks for a wake-up at a time, and says so when it comes. */
const Clock = Program.make("clock", { inputs: { at: { time: Schema.Int, name: Schema.String }, ping: {} }, events: { due: { name: Schema.String }, pong: {} } })
const clock = (die = "") =>
  Clock.toLayer(Effect.gen(function*() {
    const timer = yield* Later.make("timer", {
      parameters: Schema.Struct({ time: Schema.Int, name: Schema.String }),
      execute: ({ time }) => Effect.suspend(() => Effect.sleep(Math.max(0, time - Date.now()))),
      answered: (_, { name }) => name === die ? Effect.die("a bug in the timeout's step") : Clock.emit("due", { name })
    })
    return Clock.of({ at: (asked) => timer.ask(asked), ping: () => Clock.emit("pong", {}) })
  })) as any

describe("a step", () => {
  it("a read inside a step sees that step's own writes", async () => {
    const twice = Effect.gen(function*() {
      yield* State.set(n, 5)
      yield* State.update(n, (x) => x * 2)
      yield* P.emit("did", { n: yield* State.get(n) })
    })
    const p = await one(folder(), P, layer(twice))
    expect(await p.tell("go")).toEqual([{ _tag: "did", n: 10 }])
  })
  it("a step costs the store the same number of calls at the 10th message and at the 400th", async () => {
    const p = await one(folder(), P, layer(), { grain: "statement", settings: { recheck: "1 minute" } })
    const cost = async (upTo: number, from: number) => {
      for (let i = from; i < upTo; i++) await p.tell("go")
      const before = p.disk.calls()
      for (let i = 0; i < 10; i++) await p.tell("go")
      return (p.disk.calls() - before) / 10
    }
    const early = await cost(10, 0)
    expect(await cost(400, 20)).toBeLessThanOrEqual(early + 1)
  })
  it("the same program on the memory ledger says the same", async () => {
    const got = await Effect.runPromise(
      Effect.gen(function*() {
        const p = yield* Process.make(P, { id: "p" })
        const first = yield* p.send("go", {} as never, { id: "a" })
        return [first, yield* p.send("go", {} as never), yield* p.send("go", {} as never, { id: "a" })]
      }).pipe(Effect.provide(layer()), Effect.provide(MemoryLedger.layer()), Effect.scoped) as Effect.Effect<unknown>
    )
    expect(got).toEqual([[{ _tag: "did", n: 1 }], [{ _tag: "did", n: 2 }], [{ _tag: "did", n: 1 }]])
  })
})

describe("restarts and names", () => {
  it("a life starts no sooner than the schedule says, and one process's restarts are not another's", async () => {
    const dir = folder()
    const times: Array<number> = []
    const restart = Schedule.max([Schedule.spaced("80 millis"), Schedule.recurs(2)])
    const die = Effect.suspend(() => (times.push(performance.now()), Effect.die("a bug")))
    const [a, b] = [await one(dir, P, layer(bump, die), { restart }), await one(dir, P, layer(), { restart, id: "p/a", busy: 1000 })]
    const [end, other] = await Promise.all([a.exit("die"), b.tell("go")])
    expect(Exit.isFailure(end) && Cause.squash(end.cause)).toMatchObject({ _tag: "Stopped" })
    expect(times.length).toBe(3)
    for (const i of [1, 2]) expect(times[i]! - times[i - 1]!).toBeGreaterThan(75)
    expect(other).toEqual([{ _tag: "did", n: 1 }])
    expect(await b.tell("go")).toEqual([{ _tag: "did", n: 2 }])
  })
})

describe("timers and tools", () => {
  it("many timers come in the order of their times, each once, also two with one time after a restart", async () => {
    const dir = folder()
    const at = Date.now() + 300
    const a = await one(dir, Clock, clock())
    for (const [name, more] of [["c", 200], ["a", 0], ["b", 100], ["b2", 100]] as const) await a.tell("at", { time: at + more, name })
    await a.kill()
    await one(dir, Clock, clock())
    await until(() => said(dir).length === 4)
    await sleep(50)
    const names = said(dir).map(({ due }) => due.name)
    expect([names[0], names.slice(1, 3).sort(), names[3]]).toEqual(["a", ["b", "b2"], "c"])
  })
  it("a timeout's step that dies loses no message, and comes again at the next start", async () => {
    const dir = folder()
    const a = await one(dir, Clock, clock("x"))
    await a.tell("at", { time: Date.now(), name: "x" })
    await sleep(40)
    for (let i = 0; i < 3; i++) expect(await a.tell("ping")).toEqual([{ _tag: "pong" }])
    expect(said(dir)).toEqual([{ pong: {} }, { pong: {} }, { pong: {} }])
    await a.kill()
    await one(dir, Clock, clock())
    await until(() => said(dir).length === 4)
    expect(said(dir)[3]).toEqual({ due: { name: "x" } })
  })
  it("a timer moves with the process: with two live copies it comes once, from the newer one", async () => {
    const dir = folder()
    const a = await one(dir, Clock, clock(), { busy: 1000 })
    await a.tell("at", { time: Date.now() + 200, name: "x" })
    await one(dir, Clock, clock(), { busy: 1000 })
    await sleep(400)
    expect(said(dir)).toEqual([{ due: { name: "x" } }])
  })
  it("what a tool is asked must fit before any outside work, and a kept answer is for its own step alone", async () => {
    const dir = folder()
    let calls = 0
    const ask = Tool.make("ask", { parameters: Schema.Struct({ n: Schema.Int }), success: Schema.Int, execute: () => Effect.sync(() => ++calls) })
    const p = await one(dir, P, layer(
      Effect.flatMap(ask({ n: 1 }), (answer) => P.emit("did", { n: answer })),
      Effect.asVoid(ask({ n: "no" } as never))
    ))
    expect([await p.tell("go"), await p.tell("go")]).toEqual([[{ _tag: "did", n: 1 }], [{ _tag: "did", n: 2 }]])
    expect(Exit.isFailure(await p.exit("die"))).toBe(true)
    expect(calls).toBe(2)
  })
})
