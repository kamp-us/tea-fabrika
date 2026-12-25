/** Outside work as two messages. Each test named BREAKS passes while the failure is there. */
import { it } from "@effect/vitest"
import { Clock, Effect, Schema } from "effect"
import { TestClock } from "effect/testing"
import { Command, Component, UiSchema } from "effect/ui"
import { expect } from "vitest"
import { type Journal, Process, Step } from "../../../candidates/component/kalfa/index.ts"
import * as Every from "../../../candidates/component/lib/Every.ts"
import * as RateLimit from "../../../candidates/component/lib/RateLimit.ts"
import { Plain, Message } from "../../../candidates/component/programs/Notes.ts"
import { entries, life, settle } from "../kit.ts"

const M = UiSchema.TaggedEnum({ pay: {}, paid: {} })
const State = Schema.Struct({ state: Schema.Literals(["open", "paying", "paid"]) })

it.effect("BREAKS C2: a payment waits while the process restarts with another prop. It is never made, and the Model says 'paying' for ever", () => Effect.gen(function*() {
  const made: Array<string> = []
  const shop = (hang: boolean) => {
    const Pay = Command.make("Pay", { args: { currency: Schema.String } }, ({ currency }) => hang ? Effect.never : Effect.sync(() => { made.push(currency); return M.paid() }))
    return Component.define({ name: "Shop", props: Schema.Struct({ currency: Schema.String }), model: State, message: M }).logic({
      init: () => ({ state: "open" as const }),
      update: { pay: ($) => $.evolve({ state: "paying" as const }).run(Pay.make({ currency: $.props.currency })), paid: ($) => $.evolve({ state: "paid" as const }) }
    })
  }
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.flatMap(Process.make(shop(true), { id: "s", props: { currency: "EUR" } }), (p) => p.send(M.pay())))
  yield* life(store, Effect.gen(function*() {
    const p = yield* Process.make(shop(false), { id: "s", props: { currency: "USD" } })
    yield* p.idle
    expect([(yield* p.model).state, made]).toEqual(["paying", []])
    // It is on record for an operator, and `retry` cannot run it: the message is not kept with it.
    const [aside] = yield* p.refusals
    expect(aside!.refused).toContain("no longer asks for it")
    expect((yield* Effect.flip(p.retry(aside!.seq)))._tag).toBe("Refused")
  }))
}))

it.effect("BREAKS C3: a Command that dies is put aside. The program is not told, and the sender's `ask` says all is well", () => Effect.gen(function*() {
  const Pay = Command.make("Pay", {}, () => Effect.die(new Error("driver bug")) as Effect.Effect<ReturnType<typeof M.paid>>)
  const Shop = Component.define({ name: "Shop", model: State, message: M }).logic({
    init: () => ({ state: "open" as const }), update: { pay: ($) => $.evolve({ state: "paying" as const }).run(Pay.make()), paid: ($) => $.evolve({ state: "paid" as const }) }
  })
  yield* life(new Map(), Effect.gen(function*() {
    const p = yield* Process.make(Shop, { id: "s" })
    expect(yield* p.ask(M.pay())).toEqual([])
    expect((yield* p.model).state).toBe("paying")
    expect((yield* p.refusals).length).toBe(1)
    expect((yield* Effect.flip(p.retry((yield* p.refusals)[0]!.seq)))._tag).toBe("Refused")
  }))
}))

it.effect("BREAKS C6: an answer that its own program refuses is put aside as the text '[object Object]', so `retry` can never take it, also after the fix", () => Effect.gen(function*() {
  const N = UiSchema.TaggedEnum({ go: {}, got: { n: Schema.Int.check(Schema.isGreaterThan(0)) } })
  const Ask = Command.make("Ask", {}, () => Effect.succeed({ _tag: "got", n: 0 } as ReturnType<typeof N.got>))
  const P = Component.define({ name: "P", model: Schema.Int, message: N }).logic({ init: () => 0, update: { go: ($) => $.run(Ask.make()), got: ($, { n }) => $.model + n } })
  const Any = UiSchema.TaggedEnum({ go: {}, got: { n: Schema.Int } })
  const Fixed = Component.define({ name: "P", model: Schema.Int, message: Any }).logic({ init: () => 0, update: { go: ($) => $.model, got: ($, { n }) => $.model + n + 10 } })
  const store: Journal.MemoryStore = new Map()
  yield* life(store, Effect.gen(function*() {
    const p = yield* Process.make(P, { id: "p" })
    yield* p.ask(N.go())
    expect((yield* p.refusals)[0]!.refused).toContain("the answer of its own Command")
  }))
  expect(entries(store, "p").at(-1)!.message).toBe("[object Object]")
  yield* life(store, Effect.gen(function*() {
    const p = yield* Process.make(Fixed, { id: "p" })
    expect((yield* Effect.flip(p.retry((yield* p.refusals)[0]!.seq)))._tag).toBe("Refused")
    expect(yield* p.model).toBe(0)
  }))
}))

it.effect("BREAKS T1: the clock is wrong once, a year ahead. `Every` then sleeps for a year after the clock is right again, over restarts", () => Effect.gen(function*() {
  let ticks = 0
  const T = UiSchema.TaggedEnum({ tick: {} })
  const P = Component.define({ name: "P", model: Schema.Struct({ next: Every.Every }), message: T, reads: { step: Step } }).logic({
    init: () => ({ next: Every.start }),
    update: { tick: ($) => { ticks++; return $.evolve({ next: Every.again($.reads.step.at, "1 minute") }) } },
    subscriptions: ({ model }) => [Every.subscription("tick", model.next, T.tick())]
  })
  const store: Journal.MemoryStore = new Map()
  const year = 365 * 86_400_000
  yield* TestClock.setTime(year)
  yield* life(store, Effect.gen(function*() { yield* Process.make(P, { id: "p" }); yield* settle }))
  expect(ticks).toBe(1)
  yield* TestClock.setTime(0)
  yield* life(store, Effect.gen(function*() {
    const p = yield* Process.make(P, { id: "p" })
    // Even a tick sent by hand cannot mend it: a step's time never goes back.
    yield* p.send(T.tick())
    yield* TestClock.adjust("1 day")
    yield* settle
    expect(ticks).toBe(2)
    expect((yield* p.model).next.due).toBeGreaterThan((yield* Clock.currentTimeMillis) + year / 2)
  }))
}))

it.effect("BREAKS C7: a sender names its message 'step-2'. Two steps have one `step.id`, the id a host would use to pay once", () => Effect.gen(function*() {
  const T = UiSchema.TaggedEnum({ go: {} })
  const P = Component.define({ name: "P", model: Schema.Array(Schema.String), message: T, reads: { step: Step } }).logic({ init: () => [], update: { go: ($) => [...$.model, $.reads.step.id] } })
  yield* life(new Map(), Effect.gen(function*() {
    const p = yield* Process.make(P, { id: "p" })
    yield* p.send(T.go())
    yield* p.send(T.go(), { id: "step-2" })
    expect(yield* p.model).toEqual(["step-2", "step-2"])
  }))
}))

it.effect("holds: a limited save is one step, and an interrupted sender's step is whole or absent", () => Effect.gen(function*() {
  yield* life(new Map(), Effect.gen(function*() {
    const p = yield* Process.make(RateLimit.of(Plain, "save", { max: 1, per: "1 minute" }), { id: "p" })
    yield* p.send(Message.save({ text: "a" }))
    yield* p.send(Message.save({ text: "b" }))
    expect((yield* p.model).notes.length).toBe(1)
  }))
}))


const waitingOn = (tag: "go" | "start", update: "asks" | "throws") => {
  const W = tag === "go" ? UiSchema.TaggedEnum({ go: {}, got: {} }) : UiSchema.TaggedEnum({ start: {}, got: {} })
  const Ask = Command.make("Ask", {}, () => Effect.never as Effect.Effect<{ readonly _tag: "got" }>)
  return Component.define({ name: "P", model: Schema.Array(Schema.String), message: W as unknown as Schema.Codec<{ readonly _tag: string }, any> }).logic({
    init: () => ["precious"],
    update: ($, message) => {
      if (message._tag === "got") return $.model
      if (update === "throws") throw new Error("this version checks more")
      return $.run(Ask.make() as never)
    }
  })
}
for (const [what, next, how] of [["the message was renamed", waitingOn("start", "asks"), "Unreadable"], ["`update` is stricter now and throws", waitingOn("go", "throws"), "a defect"]] as const)
  it.effect(`BREAKS C9: one Command waits over an upgrade, and ${what}. The whole process never opens again (${how})`, () => Effect.gen(function*() {
    const store: Journal.MemoryStore = new Map()
    yield* life(store, Effect.flatMap(Process.make(waitingOn("go", "asks"), { id: "p" }), (p) => p.send({ _tag: "go" })))
    for (let n = 0; n < 2; n++) {
      const exit = yield* Effect.exit(life(store, Process.make(next, { id: "p" })))
      expect(String(exit)).toContain(how === "Unreadable" ? "the message of step 2" : "this version checks more")
    }
    // With nothing waiting the same upgrade is fine, so tests of the upgrade will not show it.
    const quiet: Journal.MemoryStore = new Map()
    yield* life(quiet, Process.make(waitingOn("go", "asks"), { id: "p" }))
    expect(yield* (yield* life(quiet, Process.make(next, { id: "p" }))).model).toEqual(["precious"])
  }))
