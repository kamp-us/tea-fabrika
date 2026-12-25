/** What a library written as a wrapper cannot do. Each test named BREAKS passes while the failure is there. */
import { it } from "@effect/vitest"
import { Effect, Schema } from "effect"
import { Command, Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { Process } from "../../../candidates/component/kalfa/index.ts"
import { extend } from "../../../candidates/component/kalfa/Library.ts"
import { life } from "../kit.ts"

const M = UiSchema.TaggedEnum({ ring: {}, rang: {} })
it.effect("BREAKS L2: a library that takes several messages as one step gets only the last one, and only the last one's Commands", () => Effect.gen(function*() {
  let ran = 0
  const Ring = Command.make("Ring", {}, () => Effect.sync(() => { ran++; return M.rang() }))
  const Bell = Component.define({ name: "Bell", model: Schema.Struct({ rings: Schema.Int }), message: M }).logic({
    init: () => ({ rings: 0 }), update: { ring: ($) => $.evolve({ rings: (n) => n + 1 }).run(Ring.make()), rang: ($) => $.model }
  })
  const Twice = extend(Bell, { model: {}, init: {}, message: UiSchema.TaggedEnum({ both: {} }), update: (message, { inner }) => {
    if (message._tag !== "both") return inner(message)
    inner(M.ring())
    return inner(M.ring())
  } })
  yield* life(new Map(), Effect.gen(function*() {
    const bell = yield* Process.make(Twice, { id: "b" })
    yield* bell.ask({ _tag: "both" })
    expect([(yield* bell.model).rings, ran]).toEqual([1, 1])
  }))
}))

it.effect("BREAKS L3: a wrapper that turns a step down after looking at it still sends the step's Commands out", () => Effect.gen(function*() {
  let paid = 0
  const P = UiSchema.TaggedEnum({ pay: { amount: Schema.Int }, paid: {} })
  const Pay = Command.make("Pay", {}, () => Effect.sync(() => { paid++; return P.paid() }))
  const Shop = Component.define({ name: "Shop", model: Schema.Struct({ spent: Schema.Int }), message: P }).logic({
    init: () => ({ spent: 0 }), update: { pay: ($, { amount }) => $.evolve({ spent: (n) => n + amount }).run(Pay.make()), paid: ($) => $.model }
  })
  const Budget = extend(Shop, { model: {}, init: {}, events: UiSchema.TaggedEnum({ overBudget: {} }), update: (message, { inner, model }) => {
    const after = inner(message)
    return after.model.spent > 10 ? { model, events: [{ _tag: "overBudget" as const }] } : after
  } })
  yield* life(new Map(), Effect.gen(function*() {
    const shop = yield* Process.make(Budget, { id: "s" })
    expect(yield* shop.ask({ _tag: "pay", amount: 11 })).toEqual([{ _tag: "overBudget" }])
    expect((yield* shop.model).spent).toBe(0)
    expect(paid).toBe(1)
  }))
}))

it.effect("BREAKS L4: forget to put the sequence back, and one id is given twice. It compiles", () => Effect.gen(function*() {
  const { take, Sequence, start } = yield* Effect.promise(() => import("../../../candidates/component/lib/Sequence.ts"))
  const S = UiSchema.TaggedEnum({ save: {} })
  const P = Component.define({ name: "P", model: Schema.Struct({ ids: Sequence, notes: Schema.Array(Schema.Int) }), message: S }).logic({
    init: () => ({ ids: start, notes: [] }), update: { save: ($) => $.evolve({ notes: (all) => [...all, take($.model.ids)[0], take($.model.ids)[0]] }) }
  })
  yield* life(new Map(), Effect.gen(function*() {
    const p = yield* Process.make(P, { id: "p" })
    yield* p.send(S.save())
    yield* p.send(S.save())
    expect((yield* p.model).notes).toEqual([1, 1, 1, 1])
  }))
}))

