/** What decides that a step happened: the rows of `steps`, and nothing else. A snapshot is a copy that can be thrown away. */
import { it } from "@effect/vitest"
import { Effect } from "effect"
import { expect } from "vitest"
import { type Journal, Process } from "../kalfa/index.ts"
import { Message, Notes } from "../programs/Notes.ts"
import { life } from "./kit.ts"

const saves = (store: Journal.MemoryStore, from: number, to: number) => life(store, Effect.gen(function*() {
  const notes = yield* Process.make(Notes, { id: "n" })
  for (let n = from; n < to; n++) yield* notes.send(Message.save({ text: `note ${n} ${"x".repeat(200)}` }), { id: `m${n}` })
}))
const texts = (store: Journal.MemoryStore) => life(store, Effect.gen(function*() {
  const notes = yield* Process.make(Notes, { id: "n" })
  return (yield* notes.model).notes.map((note) => note.text.split(" ")[1])
}))
const numbers = (to: number) => Array.from({ length: to }, (_, n) => String(n))
const copy = (store: Journal.MemoryStore): Journal.MemoryStore => new Map([...store].map(([id, { rows, snapshot }]) => [id, { rows: [...rows], snapshot }]))
const made = Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* saves(store, 0, 60)
  const early = copy(store)
  yield* saves(store, 60, 200)
  const [a, b] = [early.get("n")!, store.get("n")!]
  expect(a.snapshot).toBeDefined()
  expect(b.snapshot!.seq).toBeGreaterThan(a.rows.length)
  return { early: a, store, now: b }
})

it.effect("the snapshot alone goes back, or is lost: nothing is missing", () => Effect.gen(function*() {
  const { early, now, store } = yield* made
  for (const snapshot of [early.snapshot, undefined]) {
    now.snapshot = snapshot
    expect(yield* texts(store)).toEqual(numbers(200))
  }
}))

it.effect("the steps alone go back: the state is the one those steps make, and the next step is taken", () => Effect.gen(function*() {
  const { early, now, store } = yield* made
  now.rows = [...early.rows]
  expect(yield* texts(store)).toEqual(numbers(60))
  yield* saves(store, 60, 62)
  expect(yield* texts(store)).toEqual(numbers(62))
}))

it.effect("the steps go back and grow past the snapshot's place with other steps: the snapshot is of another history, and is not used", () => Effect.gen(function*() {
  const { early, now, store } = yield* made
  const newer = now.snapshot
  now.rows = [...early.rows]
  now.snapshot = undefined
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    for (let n = 0; n < 200; n++) yield* notes.send(Message.save({ text: `other ${n}` }))
  }))
  now.snapshot = newer
  expect((yield* texts(store)).slice(60)).toEqual(numbers(200))
}))

it.effect("a snapshot whose bytes were damaged, or changed by hand, is not used", () => Effect.gen(function*() {
  const { now, store } = yield* made
  const whole = now.snapshot!
  for (const body of ["{", whole.body.replace("note 7 ", "note 9 ")]) {
    now.snapshot = { ...whole, body }
    expect(yield* texts(store)).toEqual(numbers(200))
  }
}))
