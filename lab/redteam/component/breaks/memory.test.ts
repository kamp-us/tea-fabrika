/** Memory and disk part: a Model changed in place. Each test named BREAKS passes while the failure is there. */
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { type Journal, Process } from "../../../candidates/component/kalfa/index.ts"
import { life } from "../kit.ts"

const Msg = UiSchema.TaggedEnum({ go: {}, fail: {} })
const Count = Schema.Struct({ n: Schema.mutableKey(Schema.Int) })
const shapes = {
  "a record": [Schema.Record(Schema.String, Count), () => ({ a: { n: 0 } }), (v: any) => { v.a.n++ }, (v: any) => v.a.n],
  "a union": [Schema.Union([Schema.Struct({ kind: Schema.Literal("x"), at: Count }), Schema.Null]), () => ({ kind: "x", at: { n: 0 } }), (v: any) => { v.at.n++ }, (v: any) => v.at.n],
  "a list with a check": [Schema.Array(Count).check(Schema.isMinLength(1)), () => [{ n: 0 }], (v: any) => { v[0].n++ }, (v: any) => v[0].n],
  "a plain struct": [Schema.Struct({ at: Count }), () => ({ at: { n: 0 } }), (v: any) => { v.at.n++ }, (v: any) => v.at.n]
} as const
const program = (name: keyof typeof shapes) => {
  const [value, init, change] = shapes[name]
  return Component.define({ name: "P", model: Schema.Struct({ value: value as Schema.Codec<any, any> }), message: Msg }).logic({
    init: () => ({ value: init() }),
    update: {
      go: ($) => { change($.model.value); return $.model },
      fail: ($) => { change($.model.value); throw new Error("no") }
    }
  })
}
for (const name of ["a record", "a union", "a list with a check"] as const)
  it.effect(`BREAKS M1: a change in place inside ${name} is answered as done, shown in memory, and never saved`, () => Effect.gen(function*() {
    const store: Journal.MemoryStore = new Map()
    yield* life(store, Effect.gen(function*() {
      const p = yield* Process.make(program(name), { id: "p" })
      yield* p.send(Msg.go(), { id: "one" })
      expect(shapes[name][3]((yield* p.model).value)).toBe(1)
    }))
    const p = yield* life(store, Effect.flatMap(Process.make(program(name), { id: "p" }), (p) => p.model))
    expect(shapes[name][3](p.value)).toBe(0)
  }))
it.effect("holds: inside plain structs and lists, the change in place is refused", () => Effect.gen(function*() {
  yield* life(new Map(), Effect.gen(function*() {
    const p = yield* Process.make(program("a plain struct"), { id: "p" })
    expect((yield* Effect.flip(p.send(Msg.go())))._tag).toBe("Refused")
  }))
}))
it.effect("BREAKS M2: after a reopen nothing is frozen. A step that changes the Model and throws is 'Refused', and its change stays, and the next step saves it", () => Effect.gen(function*() {
  const store: Journal.MemoryStore = new Map()
  const P = program("a plain struct")
  yield* life(store, Process.make(P, { id: "p" }))
  yield* life(store, Effect.gen(function*() {
    const p = yield* Process.make(P, { id: "p" })
    expect((yield* Effect.flip(p.send(Msg.fail())))._tag).toBe("Refused")
    expect((yield* p.model).value.at.n).toBe(1)
    yield* p.send(Msg.go())
  }))
  expect((yield* life(store, Effect.flatMap(Process.make(P, { id: "p" }), (p) => p.model))).value.at.n).toBe(2)
}))
