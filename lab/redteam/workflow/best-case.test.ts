// T5 and T12 were meant to be this model's best case. The same questions put to `ideal` and `service`.
import { Clock, Effect, Layer, Schedule, Schema } from "effect"
import { Activity } from "effect/workflow"
import { describe, expect, it } from "vitest"
import * as W from "../../contenders/workflow/kernel.ts"
import * as I from "../../contenders/ideal/kalfa/index.ts"
import * as S from "../../contenders/service/kernel/index.ts"
import * as Every from "../../contenders/service/lib/Every.ts"
import { life, outcome, rows, tmpFile } from "./kit.ts"

const none = Schema.Struct({})

/** One run of an input that asks the host, then dies `where`, then is tried again after a restart. Returns the asks. */
type Where = "after the answer is stored" | "before the answer is stored"

const workflowRun = async (where: Where, wrap: boolean, keys: Array<string> = []) => {
  let asked = 0
  let dead = false
  const file = tmpFile()
  const P = W.program("p", { inputs: { go: none }, events: {} })
  const live = (kill: () => void) => {
    const host = Effect.flatMap(wrap ? Effect.orElseSucceed(Activity.idempotencyKey("host") as any, () => "") : Effect.succeed(""), (key) =>
      Effect.suspend(() => {
        asked++
        keys.push(String(key))
        if (!dead && where === "before the answer is stored") {
          dead = true
          kill()
        }
        return Effect.succeed(asked)
      }))
    const n = W.state("n", Schema.Number, () => 0)
    return P.toLayer({
      go: () =>
        Effect.gen(function*() {
          const got = wrap ? yield* Activity.make({ name: "host", success: Schema.Number, execute: host as Effect.Effect<number> }) : yield* host as Effect.Effect<number>
          if (!dead && where === "after the answer is stored") {
            dead = true
            kill()
          }
          yield* W.step("keep", n.set(got))
        })
    })
  }
  let end = () => {}
  await life(file, live(() => end()), async (l) => {
    end = l.cut
    await outcome(l.run(P.send("p", "m1", "go", {})), 1500)
  })
  await life(file, live(() => {}), (l) => outcome(l.run(P.send("p", "m1", "go", {})), 4000))
  return { asked, kept: rows(file)["p/n"] as number }
}

const idealRun = async (where: Where, wrap: boolean) => {
  let asked = 0
  let dead = false
  const store: any = new Map()
  const n = I.State.make("n", { schema: Schema.Number, initial: 0 })
  const real = I.Journal.makeMemory(store)
  let gone = false // a dead process stores nothing more
  const journal = Layer.succeed(I.Journal.Journal, I.Journal.Journal.of({
    read: (p) => real.read(p),
    append: (p, seq, line) => Effect.suspend(() => gone ? Effect.die("dead") : real.append(p, seq, line))
  }))
  const host = Effect.suspend(() => {
    asked++
    if (!dead && where === "before the answer is stored") dead = gone = true
    return Effect.succeed(asked)
  })
  const P = I.Program.make("p", {
    go: I.Program.input({ payload: none, says: [] }, function*() {
      const got = wrap ? yield* I.Step.once(host, "host", Schema.Number) : yield* host
      if (!dead) {
        dead = gone = true
        return yield* Effect.die("killed")
      }
      yield* I.State.set(n, got)
    })
  })
  const one = () => Effect.flatMap(I.Process.make(P, { id: "p" }), (p: any) => Effect.andThen(p.send.go({}, { id: "m1" }), p.query(I.State.get(n))))
  await Effect.runPromiseExit(one().pipe(Effect.provide(journal)) as any)
  gone = false
  const kept = await Effect.runPromise(one().pipe(Effect.provide(journal)) as any)
  return { asked, kept: kept as number }
}

const serviceRun = async (where: Where, wrap: boolean) => {
  let asked = 0
  let dead = false
  let gone = false
  const disk = S.Store.makeDisk()
  const n = S.State.make("n", { schema: Schema.Number, defaultValue: () => 0 })
  const store = Layer.effect(S.Store.Store, Effect.map(S.Store.Store, (inner) =>
    S.Store.Store.of({ ...inner, append: (log, record) => Effect.suspend(() => gone ? Effect.die("dead") : inner.append(log, record)) }))).pipe(
      Layer.provide(S.Store.layerMemory(disk)))
  const host = Effect.suspend(() => {
    asked++
    if (!dead && where === "before the answer is stored") dead = gone = true
    return Effect.succeed(asked)
  })
  const P = S.Program.make("p", { inputs: { go: none }, events: {} })
  const live = S.Program.implement(P, {
    inputs: {
      go: Effect.fnUntraced(function*() {
        const got = wrap ? yield* S.Step.once("host", Schema.Number, host) : yield* host
        if (!dead) {
          dead = gone = true
          return yield* Effect.die("killed")
        }
        yield* n.set(got)
      })
    }
  })
  const one = () => Effect.scoped(Effect.flatMap(S.Process.make(live, "p"), (p: any) => Effect.andThen(Effect.andThen(p.call("go", {}, { id: "m1" }), Effect.sleep(50)), Effect.suspend(() => p.read(n))))).pipe(Effect.provide(store))
  await Effect.runPromiseExit(one() as any)
  gone = false
  const kept = await Effect.runPromise(one() as any)
  return { asked, kept: kept as number }
}
describe("T5, how often the host is asked for one input that a death interrupts", () => {
  const models = { workflow: workflowRun, ideal: idealRun, service: serviceRun }
  for (const [name, run] of Object.entries(models)) {
    it(`${name}: 1 with its wrapper once the answer is stored, 2 in the window before, 2 when the author forgets`, async () => {
      expect(await run("after the answer is stored", true)).toEqual({ asked: 1, kept: 1 })
      expect(await run("before the answer is stored", true)).toEqual({ asked: 2, kept: 2 })
      expect(await run("after the answer is stored", false)).toEqual({ asked: 2, kept: 2 })
    }, 20_000)
  }
})

it("what only upstream has here: a stable key for the outside system. The second ask carries the same one", async () => {
  const keys: Array<string> = []
  await workflowRun("before the answer is stored", true, keys)
  expect(keys).toHaveLength(2)
  expect(keys[0]).toMatch(/.{8}/)
  expect(keys[1]).toBe(keys[0])
}, 20_000)

describe("the same name twice in one input: is the silent rule only this model's?", () => {
  it("ideal and service: `once` with one key twice hands the first answer back in silence too", async () => {
    let asked = 0
    const host = Effect.sync(() => ++asked)
    const P = I.Program.make("p", {
      go: I.Program.input({ payload: none, says: [] }, function*() {
        yield* I.Step.once(host, "host", Schema.Number)
        yield* I.Step.once(host, "host", Schema.Number)
      })
    })
    await Effect.runPromise(Effect.flatMap(I.Process.make(P, { id: "p" }), (p: any) => p.send.go({}, { id: "m1" })).pipe(
      Effect.provide(Layer.succeed(I.Journal.Journal, I.Journal.makeMemory(new Map())))) as any)
    expect(asked).toBe(1)
    const Q = S.Program.make("p", { inputs: { go: none }, events: {} })
    const live = S.Program.implement(Q, {
      inputs: { go: () => Effect.asVoid(Effect.andThen(S.Step.once("host", Schema.Number, host), S.Step.once("host", Schema.Number, host))) }
    })
    await Effect.runPromise(Effect.scoped(Effect.flatMap(S.Process.make(live, "p"), (p: any) => p.call("go", {}, { id: "m1" }))).pipe(
      Effect.provide(S.Store.layerMemory(S.Store.makeDisk()))) as any)
    expect(asked).toBe(2) // one more, not two more
  })
})

describe("T12, one bad answer from the host (a defect) on the second tick, then a restart", () => {
  // workflow: see time.test.ts. The clock is dead for good, restart or not.
  it("service: the process stops at once, and a restart brings the clock back", async () => {
    let asked = 0
    const host = Effect.suspend(() => ++asked === 2 ? Effect.die("the host was busy") : Effect.void)
    const disk = S.Store.makeDisk()
    const P = S.Program.make("p", { inputs: { go: none }, events: {} })
    const live = S.Program.implement(P, { inputs: { go: () => Effect.void }, background: Every.make("every", "100 millis", host).fiber })
    const scope = () => Effect.runPromiseExit(Effect.scoped(Effect.andThen(S.Process.make(live, "p"), Effect.sleep(500))).pipe(Effect.provide(S.Store.layerMemory(disk))) as any)
    await scope()
    const first = asked
    await scope()
    expect(first).toBe(2)
    expect(asked).toBeGreaterThan(4)
  })
  it("ideal: the poll that failed is forgotten, and the next poll asks again, with no restart", async () => {
    let asked = 0
    const due = I.State.make("due", { schema: Schema.Number, initial: 0 })
    const P = I.Program.make("p", {
      poll: I.Program.input({ payload: none, says: [] }, function*() {
        const now = yield* Clock.currentTimeMillis
        if (now < (yield* I.State.get(due))) return
        if (++asked === 2) return yield* Effect.die("the host was busy")
        yield* I.State.set(due, now + 50)
      })
    })
    await Effect.runPromise(Effect.flatMap(I.Process.make(P, { id: "p" }), (p: any) =>
      Effect.repeat(Effect.exit(p.send.poll({})), { schedule: Schedule.spaced("20 millis"), times: 25 })).pipe(
        Effect.provide(Layer.succeed(I.Journal.Journal, I.Journal.makeMemory(new Map())))) as any)
    expect(asked).toBeGreaterThan(4)
  })
})
