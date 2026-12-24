// Saved data and stored runs that meet code of another version.
import { Effect, Layer, Schema } from "effect"
import { DurableClock } from "effect/workflow"
import { expect, it } from "vitest"
import { connect, program, state, step } from "../../contenders/workflow/kernel.ts"
import { life, outcome, rows, sleep, sql, start, tmpFile, until } from "./kit.ts"

const none = Schema.Struct({})
const nap = (ms: number, name = "nap") => DurableClock.sleep({ name, duration: ms, inMemoryThreshold: 0 })
const count = state("count", Schema.Number, () => 0)
const add = (name: string, n: number) => step(name, Effect.asVoid(count.update((x) => x + n)))

it("T7e old code meets a new FIELD (the builder tested a new container): it reads without complaint and drops the field", async () => {
  const V1 = Schema.Struct({ id: Schema.Number, text: Schema.String })
  const V2 = Schema.Struct({ id: Schema.Number, text: Schema.String, tag: Schema.optional(Schema.String) })
  const P = program("p", { inputs: { go: none }, events: {} })
  const version = (note: any, value: any) =>
    P.toLayer({ go: () => step("go", Effect.asVoid(state("notes", Schema.Array(note) as any, (): any => []).update((all: any) => [...all, value]))) })
  const file = tmpFile()
  await life(file, version(V2, { id: 1, text: "new", tag: "keep me" }), (l) => l.run(P.send("p", "m1", "go", {})))
  await life(file, version(V1, { id: 2, text: "old" }), (l) => l.run(P.send("p", "m2", "go", {})))
  expect(rows(file)["p/notes"]).toEqual([{ id: 1, text: "new" }, { id: 2, text: "old" }]) // `tag` is gone for good
})

/** Life 1 runs `before` until its nap, life 2 finishes the run with `after`. */
const upgrade = async (before: any, after: any, wait = 1500) => {
  const file = tmpFile()
  const P = program("p", { inputs: { go: none }, events: {} })
  await life(file, P.toLayer({ go: before }), async (l) => {
    await l.run(P.post("p", "m1", "go", {}))
    await until(() => rows(file)["p/count"] !== undefined)
    await sleep(100)
  })
  const end = await life(file, P.toLayer({ go: after }), (l) => outcome(l.run(P.send("p", "m1", "go", {})), wait))
  return { count: rows(file)["p/count"], end, file, P }
}

it("a step REMOVED while a run is half done: its write stays, the run ends well, nothing says so", async () => {
  const out = await upgrade(
    () => Effect.andThen(add("reserve", 1), nap(300)),
    () => Effect.andThen(nap(300), add("after", 10))
  )
  expect(out).toMatchObject({ count: 11, end: "ok: []" })
})

it("a step whose stored RESULT gets a new shape: the half-done run dies, and the failure is that input's answer for good", async () => {
  const first = (schema: any, value: any) => step("first", Effect.as(count.update((x) => x + 1), value), { success: schema })
  const v1 = () => Effect.andThen(first(Schema.Number, 7), Effect.andThen(nap(300), add("second", 10)))
  const v2 = () => Effect.andThen(first(Schema.Struct({ n: Schema.Number }), { n: 7 }), Effect.andThen(nap(300), add("second", 10)))
  const out = await upgrade(v1, v2)
  expect(out.end).toMatch(/^failed/)
  expect(out.count).toBe(1) // half done
  // Going BACK to the old code does not help: the decode failure is stored as the run's result.
  const again = await life(out.file, out.P.toLayer({ go: v1 }), (l) => outcome(l.run(out.P.send("p", "m1", "go", {}))))
  expect(again).toMatch(/^failed/)
  expect(rows(out.file)["p/count"]).toBe(1)
})

it("two steps that SWAP names: each gets the other's stored result", async () => {
  const say = (name: string, value: string) => step(name, Effect.as(count.update((x) => x + 1), value), { success: Schema.String })
  const got = state("got", Schema.Array(Schema.String), () => [])
  const body = (first: string, second: string) => () =>
    Effect.gen(function*() {
      const price = yield* say(first, "price")
      const owner = yield* say(second, "owner")
      yield* nap(300)
      yield* step("keep", got.set([price, owner]))
    })
  const out = await upgrade(body("a", "b"), body("b", "a"))
  expect(rows(out.file)["p/got"]).toEqual(["owner", "price"])
})

it("a durable sleep that is renamed is slept again, and one made shorter keeps its old length", async () => {
  const renamed = await upgrade(() => Effect.andThen(add("a", 1), nap(100, "wait")), () => Effect.andThen(add("a", 1), nap(60_000, "pause")))
  expect(renamed.end).toBe("hangs")
  const shorter = await upgrade(() => Effect.andThen(add("a", 1), nap(60_000)), () => Effect.andThen(add("a", 1), nap(1)))
  expect(shorter.end).toBe("hangs")
})

it("an input kind removed or renamed while a message of it waits: the message is answered with a failure for good", async () => {
  const file = tmpFile()
  const Old = program("p", { inputs: { go: none }, events: {} })
  const New = program("p", { inputs: { start: none }, events: {} })
  // life 1: the message is stored, and the process dies before it runs (cut right after the save's COMMIT)
  const one = await start(file, Old.toLayer({ go: () => add("a", 1) }), 60_000) // no polling, so statement 5 is ours
  await sleep(300) // the engine's own reads at start are over
  one.tap.armed = 5
  await outcome(one.run(Old.post("p", "m1", "go", {})), 300)
  expect(sql(file, "SELECT processed FROM cluster_messages")).toEqual([{ processed: 0 }])
  await life(file, New.toLayer({ start: () => add("a", 1) }), () => until(() => sql(file, "SELECT processed FROM cluster_messages")[0].processed === 1))
  const back = await life(file, Old.toLayer({ go: () => add("a", 1) }), (l) => outcome(l.run(Old.send("p", "m1", "go", {}))))
  expect(back).toMatch(/^failed.*no input "go"/)
  expect(rows(file)["p/count"]).toBeUndefined()
})

it("a program that is RENAMED forgets which inputs it took, and its waiting timers never fire", async () => {
  const file = tmpFile()
  const body = { go: () => add("a", 1), later: () => Effect.andThen(nap(100), add("b", 100)) }
  const Old = program("notes", { inputs: { go: none, later: none }, events: {} })
  const New = program("notes-v2", { inputs: { go: none, later: none }, events: {} })
  await life(file, Old.toLayer(body), async (l) => {
    await l.run(Old.send("p", "m1", "go", {}))
    await l.run(Old.post("p", "m2", "later", {}))
    await sleep(50)
  })
  await life(file, New.toLayer(body), async (l) => {
    await l.run(New.send("p", "m1", "go", {})) // the same message again, as a sender that never heard back would do
    await sleep(700)
  })
  expect(rows(file)["p/count"]).toBe(2) // applied twice, and the +100 is lost
})

it("a wire made while a run sleeps gets events said BEFORE it was made", async () => {
  const heard = state("heard", Schema.Number, () => 0)
  const A = program("a", { inputs: { go: none }, events: { out: none } })
  const B = program("b", { inputs: { hear: none }, events: {} })
  const programs = Layer.mergeAll(
    A.toLayer({ go: () => Effect.andThen(step("say", Effect.andThen(count.set(1), A.say("out", {}))), nap(400)) }),
    B.toLayer({ hear: () => step("hear", Effect.asVoid(heard.update((n) => n + 1))) })
  )
  const wire = connect({ program: A, process: "a", event: "out" }, { program: B, process: "b", input: "hear" })
  const file = tmpFile()
  await life(file, programs, async (l) => {
    await l.run(A.post("a", "m1", "go", {}))
    await until(() => rows(file)["a/count"] === 1)
    await sleep(50)
  })
  await life(file, Layer.mergeAll(programs, wire), () => until(() => rows(file)["b/heard"] === 1))
  expect(rows(file)["b/heard"]).toBe(1)
})

it("an event that reaches a receiver which cannot take it yet is lost for good, and nobody is told", async () => {
  const heard = state("heard", Schema.Number, () => 0)
  const A = program("a", { inputs: { go: none }, events: { out: none } })
  const B = program("b", { inputs: { hear: none }, events: {} })
  const from = Layer.mergeAll(
    A.toLayer({ go: () => step("say", A.say("out", {})) }),
    connect({ program: A, process: "a", event: "out" }, { program: B, process: "b", input: "hear" })
  )
  const file = tmpFile()
  // life 1: the receiver has a bug
  await life(file, Layer.mergeAll(from, B.toLayer({ hear: () => step("hear", Effect.die("a bug")) })), async (l) => {
    expect(await outcome(l.run(A.send("a", "m1", "go", {})))).toMatch(/^ok/) // the sender hears nothing of it
    await until(() => sql(file, "SELECT count(*) AS n FROM cluster_messages WHERE processed = 0")[0].n === 0)
    await sleep(100)
  })
  // life 2: the bug is fixed
  await life(file, Layer.mergeAll(from, B.toLayer({ hear: () => step("hear", Effect.asVoid(heard.update((n) => n + 1))) })), async (l) => {
    await l.run(A.send("a", "m1", "go", {}))
    await sleep(500)
  })
  expect(rows(file)["b/heard"]).toBeUndefined()
})
