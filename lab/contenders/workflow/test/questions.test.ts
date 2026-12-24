// T1, T3, T4, T6, T8, T9, T11 in one process. The crash questions are in crash.test.ts, time in time.test.ts.
import { it } from "@effect/vitest"
import { Effect, Fiber, Layer, Schema } from "effect"
import { SqlClient } from "effect/sql"
import { expect } from "vitest"
import { connect, engine, program, state, step, Store, view } from "../kernel.ts"
import * as Sequence from "../lib/sequence.ts"
import * as UndoLib from "../lib/undo.ts"
import { Brief, BriefLive } from "../programs/brief.ts"
import { Notes, NotesLive } from "../programs/notes.ts"
import { Host, Watch, WatchLive } from "../programs/watch.ts"
import { tmp } from "./harness.ts"

const rows = Effect.gen(function*() {
  const sql = yield* SqlClient.SqlClient
  const all = yield* sql<{ process: string; name: string; value: string }>`SELECT process, name, value FROM kalfa_state`
  return Object.fromEntries(all.map((r) => [`${r.process}/${r.name}`, JSON.parse(r.value)]))
}).pipe(Effect.orDie)

// ------------------------------------------------------------------------------------------------ T1

class Boom extends Schema.TaggedError<Boom>()("Boom", {}) {}
const a = state("a", Schema.Number, () => 0)
const b = state("b", Schema.Number, () => 0)
const Pair = program("pair", {
  inputs: {
    fails: Schema.Struct({}),
    dies: Schema.Struct({}),
    slow: Schema.Struct({ millis: Schema.Number }),
    slowFails: Schema.Struct({ millis: Schema.Number }),
    loop: Schema.Struct({ names: Schema.Array(Schema.String) })
  },
  events: { wrote: Schema.Struct({}), gave: Schema.Struct({ what: Schema.String }) }
})
const writeBoth = Effect.gen(function*() {
  yield* a.set(1)
  yield* b.set(2)
  yield* Pair.say("wrote", {})
})
const PairLive = Pair.toLayer({
  fails: () =>
    step("both", Effect.andThen(writeBoth, Effect.fail(new Boom())), { error: Boom }).pipe(
      Effect.catchTag("Boom", () => view("told", Pair.say("gave", { what: "up" })))
    ),
  dies: () => step("both", Effect.andThen(writeBoth, Effect.die("a bug"))),
  slow: ({ millis }) =>
    step("slow", Effect.gen(function*() {
      yield* a.set(1)
      yield* Effect.sleep(millis)
      yield* b.set(2)
      yield* Pair.say("wrote", {})
    })),
  slowFails: ({ millis }) =>
    step("slow", Effect.andThen(a.set(1), Effect.andThen(Effect.sleep(millis), Effect.fail(new Boom()))), { error: Boom })
      .pipe(Effect.catchTag("Boom", () => Effect.void)),
  // T8: the SAME step name used in a loop.
  loop: ({ names }) =>
    Effect.gen(function*() {
      for (const name of names) yield* step("tell", Pair.say("gave", { what: name }))
      for (const name of names) yield* step(`tell/${name}`, Pair.say("gave", { what: name }))
    })
})
const pairApp = () =>
  Layer.mergeAll(PairLive, BriefLive, connect({ program: Pair, process: "p1", event: "wrote" }, { program: Brief, process: "b1", input: "heard" as never }))
    .pipe(Layer.provideMerge(engine(tmp())))

it.live("T1 a step writes two states, says an event, then fails with a typed error: nothing of it is visible", () =>
  Effect.gen(function*() {
    const said = yield* Pair.send("p1", "m1", "fails", {})
    expect(said).toEqual([{ event: "gave", payload: { what: "up" } }]) // `wrote` was never said
    expect(yield* rows).toEqual({})
  }).pipe(Effect.provide(pairApp())))

it.live("T1 the same with a defect: nothing is visible, and the sender gets the defect", () =>
  Effect.gen(function*() {
    const exit = yield* Effect.exit(Pair.send("p1", "m1", "dies", {}))
    expect(exit._tag).toBe("Failure")
    expect(yield* rows).toEqual({})
  }).pipe(Effect.provide(pairApp())))

// ------------------------------------------------------------------------------------------------ T3

it.live("T3 interrupting the sender in the middle of a step does not stop the step: it is applied whole", () =>
  Effect.gen(function*() {
    const fiber = yield* Effect.forkChild(Pair.send("p1", "m1", "slow", { millis: 300 }))
    yield* Effect.sleep(100) // between the two writes
    yield* Fiber.interrupt(fiber)
    // A read from outside waits for the open step (one SQLite connection), so it never sees half of it.
    expect(yield* rows).toMatchObject({ "p1/a": 1, "p1/b": 2 })
  }).pipe(Effect.provide(pairApp())))

it.live("T3 interrupting the workflow in the middle of a step: the step still commits whole, then the run ends", () =>
  Effect.gen(function*() {
    const message = { process: "p1", id: "m1", input: "slow", body: { millis: 300 } }
    const id = yield* Pair.workflow.executionId(message)
    yield* Pair.post("p1", "m1", "slow", { millis: 300 })
    yield* Effect.sleep(100)
    yield* Pair.workflow.interrupt(id)
    yield* Effect.sleep(700)
    const state = yield* rows
    const result = yield* Pair.workflow.poll(id)
    console.log("T3 workflow interrupt mid-step:", JSON.stringify(state), JSON.stringify(result))
    expect([{}, { "p1/a": 1, "p1/b": 2 }]).toContainEqual({ ...state, "b1/known": undefined, "b1/heard-count": undefined })
  }).pipe(Effect.provide(pairApp())))

const slowHost = (millis: number, calls: { n: number }) =>
  Layer.succeed(Host, {
    changedFiles: (folder) =>
      Effect.gen(function*() {
        calls.n++
        if (folder === "slow") yield* Effect.sleep(millis)
        return [{ path: "a.ts", change: "modified" }]
      })
  })

it.live("T3 interrupting the workflow during the host call: no event is said, the run ends as interrupted", () => {
  const calls = { n: 0 }
  return Effect.gen(function*() {
    const id = yield* Watch.workflow.executionId({ process: "w1", id: "s1", input: "scan", body: {} })
    yield* Watch.post("w1", "s1", "scan", { folder: "slow" })
    yield* Effect.sleep(150)
    yield* Watch.workflow.interrupt(id)
    yield* Effect.sleep(1200)
    const result = yield* Watch.workflow.poll(id)
    console.log("T3 interrupt during host call:", JSON.stringify(result), "host calls", calls.n)
    expect(JSON.stringify(result)).toContain("Interrupt")
    expect(JSON.stringify(result)).not.toContain("scanned")
  }).pipe(Effect.provide(WatchLive.pipe(Layer.provide(slowHost(600, calls)), Layer.provideMerge(engine(tmp())))))
})

// ------------------------------------------------------------------------------------------------ T4

const notesApp = () => NotesLive.pipe(Layer.provideMerge(engine(tmp())))

it.live("T4 100 saves at once give 100 notes with 100 ids, and two processes do not share notes", () =>
  Effect.gen(function*() {
    const all = yield* Effect.forEach(
      Array.from({ length: 100 }, (_, i) => i),
      (i) => Notes.send("n1", `m${i}`, "save", { text: `note ${i}` }),
      { concurrency: "unbounded" }
    )
    const ids = all.flatMap((said) => Notes.heard(said, "saved")).map((s) => s.id)
    expect(new Set(ids).size).toBe(100)
    yield* Notes.send("n2", "m0", "save", { text: "other" })
    const state = yield* rows
    expect(state["n1/notes"]).toHaveLength(100)
    expect(state["n2/notes"]).toEqual([{ id: 1, text: "other", archived: false }])
  }).pipe(Effect.provide(notesApp())), 60_000)

it.live("T4 a fiber outside any step writes the store while a step is open: it waits, and is not swallowed by the step", () =>
  Effect.gen(function*() {
    const store = yield* Store
    // The step writes `a`, holds its transaction for 300 ms, then fails. A background fiber writes at 100 ms.
    const failing = yield* Effect.forkChild(Pair.send("p2", "m2", "slowFails", { millis: 300 }))
    yield* Effect.sleep(100)
    const started = Date.now()
    yield* store.set("lib", "background", "1")
    expect(Date.now() - started).toBeGreaterThan(150) // it waited for the step: SQLite has one connection
    yield* Fiber.join(failing)
    expect(yield* rows).toEqual({ "lib/background": 1 }) // the step rolled back, the background write did not
  }).pipe(Effect.provide(pairApp())))

// ------------------------------------------------------------------------------------------------ T6

it.live("T6 the same message twice under one id runs once and gives the same events", () =>
  Effect.gen(function*() {
    const first = yield* Notes.send("n1", "m1", "save", { text: "once" })
    const again = yield* Notes.send("n1", "m1", "save", { text: "once" })
    expect(again).toEqual(first)
    // Even with another body: the id decides. The second body is ignored without a word.
    const other = yield* Notes.send("n1", "m1", "save", { text: "something else" })
    expect(other).toEqual(first)
    expect((yield* rows)["n1/notes"]).toEqual([{ id: 1, text: "once", archived: false }])
  }).pipe(Effect.provide(notesApp())))

// ------------------------------------------------------------------------------------------------ T8

const first = Sequence.make("first")
const second = Sequence.make("second")
// Two "libraries" that both picked the plain name `count`.
const libA = state("count", Schema.Number, () => 0)
const libB = state("count", Schema.Number, () => 100)
const Ids = program("ids", {
  inputs: { go: Schema.Struct({ paths: Schema.Array(Schema.String), branch: Schema.Boolean }) },
  events: { got: Schema.Struct({ first: Schema.Number, second: Schema.Number, a: Schema.Number, b: Schema.Number }) }
})
const IdsLive = Ids.toLayer({
  go: ({ branch, paths }) =>
    step("go", Effect.gen(function*() {
      const s2 = yield* second.next // used before `first`, declared after it
      const s1 = yield* first.next
      yield* first.next
      if (branch) yield* state("only-in-a-branch", Schema.String, () => "").set("yes")
      for (const path of paths) yield* state(`seen/${path}`, Schema.Number, () => 0).update((n) => n + 1)
      yield* libA.set(1)
      yield* Ids.say("got", { first: s1, second: s2, a: yield* libA.get, b: yield* libB.get })
    }))
})

it.live("T8 identity is the name: one library twice, a branch, a loop and any order hold. Two libraries with one name collide", () =>
  Effect.gen(function*() {
    yield* Ids.send("i1", "m1", "go", { paths: ["a.ts", "b.ts"], branch: false })
    const said = Ids.heard(yield* Ids.send("i1", "m2", "go", { paths: ["a.ts"], branch: true }), "got")
    expect(said[0]).toMatchObject({ first: 3, second: 2 }) // two sequences, two counters
    expect(said[0]!.b).toBe(1) // BREAKS: library B reads the 1 that library A wrote. They share the row `count`.
    expect(yield* rows).toMatchObject({
      "i1/sequence/first": 4,
      "i1/sequence/second": 2,
      "i1/only-in-a-branch": "yes",
      "i1/seen/a.ts": 2,
      "i1/seen/b.ts": 1
    })
  }).pipe(Effect.provide(IdsLive.pipe(Layer.provideMerge(engine(tmp()))))))

it.live("T8 a step's identity is its name inside one execution: the same name in a loop runs ONCE, silently", () =>
  Effect.gen(function*() {
    const said = Pair.heard(yield* Pair.send("p9", "m1", "loop", { names: ["x", "y", "z"] }), "gave")
    // Three calls of step("tell"): the first runs, the other two get the first one's stored result.
    // Three calls of step(`tell/${name}`): all three run.
    expect(said.map((s) => s.what)).toEqual(["x", "x", "x", "x", "y", "z"])
  }).pipe(Effect.provide(pairApp())))

// ------------------------------------------------------------------------------------------------ T9

const ledger = state("ledger", Schema.Array(Schema.String), () => [])
const ids = Sequence.make("entries")
const Book = program("book", {
  inputs: { add: Schema.Struct({ text: Schema.String }), undo: Schema.Struct({}), redo: Schema.Struct({}) },
  events: { added: Schema.Struct({ id: Schema.Number }), moved: Schema.Struct({ ok: Schema.Boolean }) }
})
const BookLive = Book.toLayer({
  add: ({ text }) =>
    step("add", Effect.gen(function*() {
      const id = yield* ids.next // Sequence's state
      yield* ledger.update((all) => [...all, `${id} ${text}`]) // the program's own state
      yield* Book.say("added", { id })
    })),
  undo: () => step("undo", Effect.gen(function*() {
    yield* Book.say("moved", { ok: yield* (yield* UndoLib.Undo).undo })
  })),
  redo: () => step("redo", Effect.gen(function*() {
    yield* Book.say("moved", { ok: yield* (yield* UndoLib.Undo).redo })
  }))
}).pipe(Layer.provide(UndoLib.layer())) // nothing skipped here: this test wants the sequence undone too

it.live("T9 undo takes back a step that changed two states of two libraries. Redo, undo twice, and the events stay said", () =>
  Effect.gen(function*() {
    const pick = Effect.map(rows, (r) => [r["k1/ledger"], r["k1/sequence/entries"]])
    const one = yield* Book.send("k1", "m1", "add", { text: "one" })
    yield* Book.send("k1", "m2", "add", { text: "two" })
    expect(yield* pick).toEqual([["1 one", "2 two"], 2])
    yield* Book.send("k1", "m3", "undo", {})
    expect(yield* pick).toEqual([["1 one"], 1]) // both states, one of them Sequence's
    yield* Book.send("k1", "m4", "redo", {})
    expect(yield* pick).toEqual([["1 one", "2 two"], 2])
    yield* Book.send("k1", "m5", "undo", {})
    yield* Book.send("k1", "m6", "undo", {}) // undo twice: the step before goes too
    expect(yield* pick).toEqual([undefined, undefined]) // back to "never written": the rows are gone
    expect(Book.heard(yield* Book.send("k1", "m7", "undo", {}), "moved")).toEqual([{ ok: false }])
    // The undone step's event is history: asking for the old message still answers `added 1`.
    expect(yield* Book.send("k1", "m1", "add", { text: "one" })).toEqual(one)
    // And an id is handed out again after undo, because this test did not skip the sequence.
    expect(Book.heard(yield* Book.send("k1", "m8", "add", { text: "again" }), "added")).toEqual([{ id: 1 }])
  }).pipe(Effect.provide(BookLive.pipe(Layer.provideMerge(engine(tmp()))))))

// ------------------------------------------------------------------------------------------------ T11

it.live("T11 a slow host call does not hold the process: other inputs, also to the same process, run meanwhile", () => {
  const calls = { n: 0 }
  return Effect.gen(function*() {
    const started = Date.now()
    const slow = yield* Effect.forkChild(Watch.send("w1", "s1", "scan", { folder: "slow" }))
    yield* Effect.sleep(50)
    yield* Watch.send("w1", "s2", "scan", { folder: "fast" }) // same process
    yield* Notes.send("n1", "m1", "save", { text: "meanwhile" }) // another program
    const fastDone = Date.now() - started
    yield* Fiber.join(slow)
    const slowDone = Date.now() - started
    expect(fastDone).toBeLessThan(800)
    expect(slowDone).toBeGreaterThanOrEqual(1000)
  }).pipe(Effect.provide(
    Layer.mergeAll(WatchLive, NotesLive).pipe(Layer.provide(slowHost(1000, calls)), Layer.provideMerge(engine(tmp())))
  ))
})

it.live("T11 a slow STEP holds every process: a step is one SQL transaction and SQLite has one writer", () =>
  Effect.gen(function*() {
    const started = Date.now()
    const slow = yield* Effect.forkChild(Pair.send("p1", "m1", "slow", { millis: 600 }))
    yield* Effect.sleep(100)
    yield* Notes.send("n1", "m1", "save", { text: "waits" })
    const waited = Date.now() - started
    yield* Fiber.join(slow)
    console.log("T11 a save behind a 600 ms step took", waited, "ms")
    expect(waited).toBeGreaterThanOrEqual(550)
  }).pipe(Effect.provide(Layer.mergeAll(PairLive, NotesLive).pipe(Layer.provideMerge(engine(tmp()))))))
