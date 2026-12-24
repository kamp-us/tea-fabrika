// T7: evolution. Each `life` builds the engine again on the same SQLite file, with whatever code that life has.
import { it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { DurableClock } from "effect/workflow"
import { expect } from "vitest"
import type { Process, Step, Store, Writing } from "../kernel.ts"
import { engine, program, state, step } from "../kernel.ts"
import { tmp } from "./harness.ts"

/** One version of a tiny program named `evo`: its only input runs `body` as one step and says what it returned. */
const version = (body: Effect.Effect<unknown, never, Store | Process | Writing | Step>) => {
  const Evo = program("evo", { inputs: { go: Schema.Struct({}) }, events: { out: Schema.Unknown } })
  const live = Evo.toLayer({ go: () => step("go", Effect.flatMap(body, (value) => Evo.say("out", value))) })
  return (file: string, id: string) =>
    Evo.send("e1", id, "go", {}).pipe(
      Effect.map((said) => said[0]?.payload),
      Effect.provide(live.pipe(Layer.provideMerge(engine(file))))
    )
}
const sqlIn = (file: string, f: (sql: SqlClient.SqlClient) => Effect.Effect<unknown, unknown>) =>
  Effect.gen(function*() {
    return yield* f(yield* SqlClient.SqlClient)
  }).pipe(Effect.provide(engine(file)), Effect.orDie)

const NoteV1 = Schema.Struct({ id: Schema.Number, text: Schema.String })
const NoteV2 = Schema.Struct({ id: Schema.Number, text: Schema.String, tag: Schema.optional(Schema.String) })

const v1 = version(Effect.gen(function*() {
  return yield* state("notes", Schema.Array(NoteV1), () => []).update((all) => [...all, { id: all.length + 1, text: "old" }])
}))

it.live("T7a Note gains an optional field: new code reads old rows", () =>
  Effect.gen(function*() {
    const file = tmp()
    yield* v1(file, "m1")
    const v2 = version(state("notes", Schema.Array(NoteV2), () => []).update((all) => [...all, { id: 2, text: "new", tag: "x" }]))
    expect(yield* v2(file, "m2")).toEqual([{ id: 1, text: "old" }, { id: 2, text: "new", tag: "x" }])
  }))

it.live("T7b a state gets a new name: BREAKS quietly (the new name starts empty) until one SQL UPDATE moves the row", () =>
  Effect.gen(function*() {
    const file = tmp()
    yield* v1(file, "m1")
    const renamed = version(state("entries", Schema.Array(NoteV1), () => []).get)
    expect(yield* renamed(file, "m2")).toEqual([]) // the old notes are not found, and nothing says so
    yield* sqlIn(file, (sql) => sql`UPDATE kalfa_state SET name = 'entries' WHERE name = 'notes'`)
    expect(yield* renamed(file, "m3")).toEqual([{ id: 1, text: "old" }])
  }))

it.live("T7c notes changes from a list to a map by id: the new schema reads both shapes, the next write stores the new one", () =>
  Effect.gen(function*() {
    const file = tmp()
    yield* v1(file, "m1")
    const Both = Schema.Union([Schema.Record(Schema.String, NoteV1), Schema.Array(NoteV1)])
    const byId = (value: typeof Both.Type): Record<string, typeof NoteV1.Type> =>
      Array.isArray(value) ? Object.fromEntries(value.map((n) => [String(n.id), n])) : value as Record<string, typeof NoteV1.Type>
    const v2 = version(state("notes", Both, () => ({})).update((old) => ({ ...byId(old), "2": { id: 2, text: "new" } })))
    expect(yield* v2(file, "m2")).toEqual({ "1": { id: 1, text: "old" }, "2": { id: 2, text: "new" } })
  }))

it.live("T7d a state is removed from the code: its row stays in the file and nothing reads it", () =>
  Effect.gen(function*() {
    const file = tmp()
    yield* v1(file, "m1")
    expect(yield* version(Effect.succeed("no notes any more"))(file, "m2")).toBe("no notes any more")
    const rows = yield* sqlIn(file, (sql) => sql`SELECT name FROM kalfa_state`)
    expect(rows).toEqual([{ name: "notes" }]) // an orphan. Nothing in the model lists or cleans it.
  }))

it.live("T7e old code meets new data: the step dies, the state is untouched, and that message's failure is stored for good", () =>
  Effect.gen(function*() {
    const file = tmp()
    const v2 = version(state("notes", Schema.Record(Schema.String, NoteV1), () => ({})).update((all) => ({ ...all, "1": { id: 1, text: "new" } })))
    yield* v2(file, "m1")
    const exit = yield* Effect.exit(v1(file, "m2")) // v1 expects a list
    expect(exit._tag).toBe("Failure")
    const rows = yield* sqlIn(file, (sql) => sql`SELECT value FROM kalfa_state`)
    expect(rows).toEqual([{ value: `{"1":{"id":1,"text":"new"}}` }])
    // The fixed code, asked with the SAME message id, gets the old stored failure. A new id works.
    expect((yield* Effect.exit(v2(file, "m2")))._tag).toBe("Failure")
    expect(yield* v2(file, "m3")).toMatchObject({ "1": { id: 1 } })
  }))

// T7f, the classic weakness: an execution that is in flight when the code changes is replayed by the NEW code.
const count = state("count", Schema.Number, () => 0)
const flight = (stepName: string, add: number) => {
  const Flight = program("flight", { inputs: { go: Schema.Struct({}) }, events: {} })
  const live = Flight.toLayer({
    go: () =>
      Effect.gen(function*() {
        yield* step(stepName, Effect.asVoid(count.update((n) => n + add)))
        yield* DurableClock.sleep({ name: "pause", duration: 800, inMemoryThreshold: 0 })
        yield* step("after", Effect.asVoid(count.update((n) => n + 1000)))
      })
  })
  return (file: string, waitMillis: number) =>
    Effect.gen(function*() {
      yield* Flight.post("f1", "m1", "go", {})
      yield* Effect.sleep(waitMillis)
      const sql = yield* SqlClient.SqlClient
      const rows = yield* Effect.orDie(sql<{ value: string }>`SELECT value FROM kalfa_state WHERE name = 'count'`)
      return Number(rows[0]?.value)
    }).pipe(Effect.provide(live.pipe(Layer.provideMerge(engine(file)))))
}

it.live("T7f in-flight replay, step name kept and body changed: the committed step is NOT run again (holds)", () =>
  Effect.gen(function*() {
    const file = tmp()
    expect(yield* flight("add", 1)(file, 300)).toBe(1) // life 1 ends during the pause
    expect(yield* flight("add", 50)(file, 1500)).toBe(1001) // new body for `add`: ignored, the stored result wins
  }), 30_000)

it.live("T7f in-flight replay, step RENAMED: the new code runs the step a second time (BREAKS)", () =>
  Effect.gen(function*() {
    const file = tmp()
    expect(yield* flight("add", 1)(file, 300)).toBe(1)
    expect(yield* flight("add-v2", 1)(file, 1500)).toBe(1002) // 1 + 1 again + 1000: applied twice
  }), 30_000)
