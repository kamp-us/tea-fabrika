/** Two libraries nobody planned for, each alone, together, and under Undo. And two of one kind. */
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { expect } from "vitest"
import { type Journal, Process } from "../kalfa/index.ts"
import { extend } from "../kalfa/Library.ts"
import * as Audit from "../lib/Audit.ts"
import * as RateLimit from "../lib/RateLimit.ts"
import * as Undo from "../lib/Undo.ts"
import { Message, Plain } from "../programs/Notes.ts"
import { life } from "./kit.ts"

const save = (text: string) => Message.save({ text })

it.effect("all three on Notes, in one line each, and across a restart", () => Effect.gen(function*() {
  const Notes = Plain.pipe((self) => RateLimit.of(self, "save", { max: 2, per: "1 minute" }), Undo.of, Audit.of)
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    yield* notes.send(save("one"), { id: "m1" })
    yield* TestClock.adjust(1000)
    yield* notes.send(save("two"))
    expect((yield* notes.send(save("three")))[0]).toEqual({ _tag: "limited", what: "save", until: 60_000 })
  }))
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    yield* notes.send(Undo.Message.undo())
    yield* TestClock.adjust(59_000)
    yield* notes.send(save("four"))
    const model = yield* notes.model
    expect(model.notes.map((note) => [note.id, note.text])).toEqual([[1, "one"], [3, "four"]])
    expect(model.trail.map(({ at, said, step, took }) => [step, at, took, said.join()])).toEqual([
      ["m1", 0, "save", "saved"], ["step-3", 1000, "save", "saved"], ["step-4", 1000, "save", "limited"],
      ["step-5", 1000, "undo", "undone"], ["step-6", 60_000, "save", "saved"]
    ])
  }))
}))

it("two libraries, or a library and a program, that pick one name are refused when the program is made", () => {
  const Other = (self: typeof Plain) => extend(self, { model: { notes: Schema.Int }, init: { notes: 0 }, update: (message, { inner }) => inner(message) })
  expect(() => Other(Plain)).toThrow('"Notes" already has "notes" in its Model')
  expect(() => Undo.of(Undo.of(Plain))).toThrow('"Notes" already has "undo" in its Model')
})

it.effect("one library twice: two limits, and each keeps its own count", () => Effect.gen(function*() {
  const minute = { max: 1, per: "1 minute" } as const
  const Notes = RateLimit.of(RateLimit.of(Plain, "save", minute), "find", minute)
  yield* life(new Map(), Effect.gen(function*() {
    const notes = yield* Process.make(Notes, { id: "n" })
    const find = Message.find({ text: "" })
    const said = yield* Effect.forEach([save("one"), find, save("two"), find], (message) => notes.send(message))
    expect(said.map(([event]) => event!._tag)).toEqual(["saved", "found", "limited", "limited"])
  }))
  expect(() => RateLimit.of(RateLimit.of(Plain, "save", minute), "save", minute)).toThrow('already has "limit/save"')
}))

it.effect("the order of wrapping changes what a library sees, never which state is whose", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const notes = yield* Process.make(Audit.of(Undo.of(Plain)), { id: "n" })
    yield* notes.send(save("one"))
    yield* notes.send(Undo.Message.undo())
    expect((yield* notes.model).trail.map((line) => line.took)).toEqual(["save", "undo"])
  }))
  yield* life(store, Effect.gen(function*() {
    // The other way round on the same data. The trail and the history are both found, and an audit inside does not see an undo.
    const notes = yield* Process.make(Undo.of(Audit.of(Plain)), { id: "n" })
    yield* notes.send(Undo.Message.redo())
    expect((yield* notes.model).notes.length).toBe(1)
    expect((yield* notes.model).trail.map((line) => line.took)).toEqual(["save", "undo"])
  }))
}))
