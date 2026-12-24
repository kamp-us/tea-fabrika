// The other shape: ONE workflow per process that never ends and loops over incoming signals. State is a local
// variable. Built to see where it breaks. It uses no kernel at all: only effect/workflow.
import { it } from "@effect/vitest"
import { Effect, Layer, Schema } from "effect"
import { DurableDeferred, Workflow } from "effect/workflow"
import { expect } from "vitest"
import { engine } from "../kernel.ts"
import { tmp } from "./harness.ts"

const Note = Schema.Struct({ id: Schema.Number, text: Schema.String })
const Input = Schema.Struct({ kind: Schema.Literals(["save", "stop"]), text: Schema.String })
const Loop = Workflow.make("notes-loop", {
  payload: { process: Schema.String },
  success: Schema.Array(Note),
  idempotencyKey: (p) => p.process
})
// A signal needs a name that the sender and the loop both know. The only name that changes per input is a counter.
const slot = (n: number) => DurableDeferred.make(`input/${n}`, { success: Input })

const counters = { iterations: 0, runs: 0 }
const loop = (firstId: number) =>
  Loop.toLayer(Effect.fnUntraced(function*() {
    counters.runs++
    const notes: Array<typeof Note.Type> = []
    let next = firstId
    for (let n = 0;; n++) {
      const input = yield* DurableDeferred.await(slot(n))
      counters.iterations++
      if (input.kind === "stop") return notes
      notes.push({ id: next++, text: input.text })
    }
  }))

const signal = (process: string, n: number, input: typeof Input.Type) =>
  Effect.gen(function*() {
    const executionId = yield* Loop.executionId({ process })
    const token = DurableDeferred.tokenFromExecutionId(slot(n), { workflow: Loop, executionId })
    yield* DurableDeferred.succeed(slot(n), { token, value: input })
  })

it.live("loop shape: every input replays the whole history, so N inputs cost N*N/2 loop turns", () =>
  Effect.gen(function*() {
    counters.iterations = 0
    counters.runs = 0
    yield* Loop.execute({ process: "L1" }, { discard: true })
    const N = 30
    for (let n = 0; n < N; n++) {
      yield* signal("L1", n, { kind: "save", text: `note ${n}` })
      yield* Effect.sleep(40)
    }
    yield* signal("L1", N, { kind: "stop", text: "" })
    const notes = yield* Loop.execute({ process: "L1" })
    expect(notes).toHaveLength(N)
    console.log(`loop: ${N} inputs, body started ${counters.runs} times, ${counters.iterations} loop turns`)
    expect(counters.runs).toBeGreaterThan(N) // the body starts again from the top for every input
    expect(counters.iterations).toBeGreaterThan(N * N / 2 - 1) // 30 inputs: 495 turns, not 31
  }).pipe(Effect.provide(loop(1).pipe(Layer.provideMerge(engine(tmp(), 50))))), 60_000)

it.live("loop shape: the sender must know the counter. A signal for the wrong slot waits, a second one for a used slot is dropped", () =>
  Effect.gen(function*() {
    yield* Loop.execute({ process: "L2" }, { discard: true })
    yield* signal("L2", 1, { kind: "save", text: "sent to slot 1 first" }) // the loop waits at slot 0
    yield* Effect.sleep(200)
    yield* signal("L2", 0, { kind: "save", text: "slot 0" })
    yield* signal("L2", 0, { kind: "save", text: "slot 0 again, from a second sender" }) // lost without a word
    yield* Effect.sleep(200)
    yield* signal("L2", 2, { kind: "stop", text: "" })
    expect((yield* Loop.execute({ process: "L2" })).map((n) => n.text)).toEqual(["slot 0", "sent to slot 1 first"])
  }).pipe(Effect.provide(loop(1).pipe(Layer.provideMerge(engine(tmp(), 50))))), 60_000)

it.live("loop shape: after a restart the NEW code rebuilds all state from history, so old notes get new ids", () =>
  Effect.gen(function*() {
    const file = tmp()
    yield* Effect.gen(function*() {
      yield* Loop.execute({ process: "L3" }, { discard: true })
      yield* signal("L3", 0, { kind: "save", text: "a" })
      yield* signal("L3", 1, { kind: "save", text: "b" })
      yield* Effect.sleep(300)
    }).pipe(Effect.provide(loop(1).pipe(Layer.provideMerge(engine(file, 50)))))
    // Life 2: the code now starts ids at 100. No note was saved in this life.
    const notes = yield* Effect.gen(function*() {
      yield* signal("L3", 2, { kind: "stop", text: "" })
      return yield* Loop.execute({ process: "L3" })
    }).pipe(Effect.provide(loop(100).pipe(Layer.provideMerge(engine(file, 50)))))
    expect(notes.map((n) => n.id)).toEqual([100, 101]) // were 1 and 2 in life 1
  }), 60_000)
