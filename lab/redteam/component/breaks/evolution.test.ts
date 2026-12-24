/** Saved data and messages over an upgrade. Each test named BREAKS passes while the failure is there. */
import { it } from "@effect/vitest"
import { Effect, Schema, Stream } from "effect"
import { Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { type Journal, Process } from "../../../candidates/component/kalfa/index.ts"
import { entries, life, settle } from "../kit.ts"

const text = { text: Schema.String }
const Old = UiSchema.TaggedEnum({ save: text })
const Saved = UiSchema.TaggedEnum({ saved: text })
const make = <M extends Schema.Codec<any, any>, E extends Schema.Codec<any, any>>(message: M, events: E, say: (m: any) => any, name = "N") =>
  Component.define({ name, model: Schema.Array(Schema.String), message, events }).logic({ init: () => [], update: ($: any, m: any) => $.set([...$.model, m.text]).emit(say(m)) } as never) as unknown as Process.Program
const V1 = make(Old, Saved, (m) => ({ _tag: "saved", text: m.text }))
const lie = (store: Journal.MemoryStore) => life(store, Effect.flatMap(Process.make(V1, { id: "n" }), (p) => p.send({ _tag: "save", text: "one" }, { id: "m1" })))

it.effect("BREAKS E1: the save landed and its answer was lost. The program gains a field with a default, and the same message sent again is refused as 'another message'", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* lie(store)
  const tag = Schema.String.pipe(Schema.withDecodingDefaultKey(Effect.succeed("")))
  const V2message = UiSchema.TaggedEnum({ save: { ...text, tag } })
  const V2 = make(V2message, Saved, (m) => ({ _tag: "saved", text: m.text }))
  yield* life(store, Effect.gen(function*() {
    const p = yield* Process.make(V2, { id: "n" })
    // What a queue holds is the old JSON. Read by the new schema it has the default.
    const again = Schema.decodeUnknownSync(V2message as never as Schema.Codec<any, any>)({ _tag: "save", text: "one" })
    const error = yield* Effect.flip(p.send(again, { id: "m1" }))
    expect(error).toMatchObject({ _tag: "Refused", message: 'the id "m1" was already used for another message' })
  }))
}))

it.effect("BREAKS E2: an event got another name. A repeated message is told Refused although its step is saved, and `events()` ends at the first old record", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* lie(store)
  const V2 = make(Old, UiSchema.TaggedEnum({ kept: text }), (m) => ({ _tag: "kept", text: m.text }))
  yield* life(store, Effect.gen(function*() {
    const p = yield* Process.make(V2, { id: "n" })
    expect(yield* Effect.flip(p.send({ _tag: "save", text: "one" }, { id: "m1" }))).toMatchObject({ _tag: "Refused", message: expect.stringContaining("is saved, and what it said does not fit") })
    // And `events()`, which a screen would read, ends at the first old record.
    expect((yield* Effect.flip(Stream.runHead(p.events()) as Effect.Effect<any, any>))._tag).toBe("Unreadable")
  }))
}))

it.effect("BREAKS E3: a new wire hears the whole past", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const Ear = make(UiSchema.TaggedEnum({ hear: text }), Saved, (m) => ({ _tag: "saved", text: m.text }), "Ear")
  yield* life(store, Effect.gen(function*() {
    const n = yield* Process.make(V1, { id: "n" })
    for (let i = 0; i < 300; i++) yield* n.send({ _tag: "save", text: String(i) })
  }))
  yield* life(store, Effect.gen(function*() {
    const n = yield* Process.make(V1, { id: "n" })
    const ear = yield* Process.make(Ear, { id: "ear" })
    yield* Process.connect(n, ear, { saved: "hear" } as never)
    while (entries(store, "ear").length < 301) yield* settle
    expect(((yield* ear.model) as any).length).toBe(300)
  }))
}))

it.effect("BREAKS E4: the program gets another name. No recipe opens its data", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  yield* lie(store)
  const error = yield* Effect.flip(life(store, Process.make(make(Old, Saved, (m) => m, "Notebook"), { id: "n" })) as Effect.Effect<any, any>)
  expect(error._tag).toBe("Unreadable")
}))

it.effect("BREAKS E5: a returned object that leaves out a field kept as `optionalKey(Unknown)` drops the old data in silence, by the README's own recipe", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const M = UiSchema.TaggedEnum({ set: { n: Schema.Int } })
  const A = Component.define({ name: "A", model: Schema.Struct({ n: Schema.Int, gone: Schema.String }), message: M }).logic({ init: () => ({ n: 0, gone: "precious" }), update: { set: ($, { n }) => $.evolve({ n }) } })
  const B = Component.define({ name: "A", model: Schema.Struct({ n: Schema.Int, gone: Schema.optionalKey(Schema.Unknown) }), message: M }).logic({ init: () => ({ n: 0 }), update: { set: (_, { n }) => ({ n }) } })
  yield* life(store, Process.make(A, { id: "a" }))
  yield* life(store, Effect.flatMap(Process.make(B, { id: "a" }), (p) => p.send(M.set({ n: 1 }))))
  expect((yield* Effect.flip(life(store, Process.make(A, { id: "a" }))))._tag).toBe("Unreadable")
}))
