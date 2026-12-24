/** Purity as a law: `test/types.ts` shows what the compiler refuses. This file shows what it lets through, and what that costs. */
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { type Journal, Process } from "../kalfa/index.ts"
import * as Undo from "../lib/Undo.ts"
import { entries, faults, life } from "./kit.ts"

const Msg = UiSchema.TaggedEnum({ go: {}, got: { by: Schema.Number } })
let clock = 0

it.effect("BREAKS: a clock read in `update` compiles. The Model is still right after a restart, since what is saved is the result", () => Effect.gen(function*() {
  const Program = Component.define({ name: "P", model: Schema.Array(Schema.Number), message: Msg })
    .logic({ init: () => [], update: { go: ($) => [...$.model, ++clock], got: ($) => $.model } })
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.flatMap(Process.make(Program, { id: "p" }), (process) => Effect.andThen(process.send(Msg.go()), process.send(Msg.go()))))
  const before = [clock - 1, clock]
  yield* life(store, Effect.gen(function*() {
    expect(yield* (yield* Process.make(Program, { id: "p" })).model).toEqual(before)
  }))
}))

it.effect("BREAKS: a clock read in a Command's arguments. A restart cannot make the same Command, so it is put aside and said, not run", () => Effect.gen(function*() {
  let ran = 0
  const Ask = Command.make("Ask", { args: { at: Schema.Number } }, () => Effect.suspend(() => { ran++; return Effect.never }))
  const Program = Component.define({ name: "P", model: Schema.Int, message: Msg })
    .logic({ init: () => 0, update: { go: ($) => $.run(Ask.make({ at: ++clock })), got: ($) => $.model } })
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const process = yield* Process.make(Program, { id: "p" })
    yield* process.send(Msg.go())
    while (ran === 0) yield* Effect.yieldNow
  }))
  yield* life(store, Effect.gen(function*() {
    const process = yield* Process.make(Program, { id: "p" })
    yield* process.idle
    expect((yield* process.refusals).length).toBe(1)
    expect(ran).toBe(1)
  }))
}))

it.effect("BREAKS: work started by hand in `update` compiles, and it runs even when the step is not saved", () => Effect.gen(function*() {
  let posted = 0
  const Program = Component.define({ name: "P", model: Schema.Int, message: Msg })
    .logic({ init: () => 0, update: { go: ($) => { Effect.runSync(Effect.sync(() => { posted++ })); return $.model + 1 }, got: ($) => $.model } })
  const store: Journal.MemoryStore = new Map()
  const faulty = faults()
  yield* life(store, Effect.gen(function*() {
    const process = yield* Process.make(Program, { id: "p" })
    faulty.killAt = { call: faulty.calls + 1, when: "before" }
    yield* Effect.forkChild(process.send(Msg.go()))
    while (!faulty.dead) yield* Effect.yieldNow
  }), faulty)
  expect(posted).toBe(1)
  expect(entries(store, "p").filter((entry) => entry.message !== undefined)).toEqual([])
}))

it.effect("undo across a list that became a map: the old patch no longer fits, so the step is refused and nothing changes", () => Effect.gen(function*() {
  const Save = UiSchema.TaggedEnum({ save: { text: Schema.String } })
  const program = (notes: Schema.Codec<any, any>, empty: any, add: (all: any, text: string) => any) =>
    Undo.of(Component.define({ name: "N", model: Schema.Struct({ notes }), message: Save })
      .logic({ init: () => ({ notes: empty }), update: { save: ($, { text }) => ({ notes: add($.model.notes, text) }) } }))
  const { SchemaTransformation } = yield* Effect.promise(() => import("effect"))
  const ById = Schema.Record(Schema.String, Schema.String)
  const FromList = Schema.Array(Schema.String).pipe(Schema.decodeTo(ById, SchemaTransformation.transform({
    decode: (list) => Object.fromEntries(list.map((text, n) => [`n${n}`, text])), encode: (map) => Object.values(map)
  })))
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const process = yield* Process.make(program(Schema.Array(Schema.String), [], (all, text) => [...all, text]), { id: "p" })
    yield* process.send(Save.save({ text: "one" }))
    yield* process.send(Save.save({ text: "two" }))
  }))
  yield* life(store, Effect.gen(function*() {
    const process = yield* Process.make(program(Schema.Union([ById, FromList]), {}, (all, text) => ({ ...all, [text]: text })), { id: "p" })
    expect((yield* Effect.flip(process.send(Undo.Message.undo())))._tag).toBe("Refused")
    expect((yield* process.model).notes).toEqual({ n0: "one", n1: "two" })
  }))
}))
