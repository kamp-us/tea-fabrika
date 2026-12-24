/** The same program with the same three libraries on three models: one with private state used twice in a step, one that says its own event, one that needs outside work. */
import { it } from "@effect/vitest"
import { Effect, Layer } from "effect"
import { expect } from "vitest"
import { Process as CP, type Journal as CJ } from "../../../candidates/component/kalfa/index.ts"
import * as CUndo from "../../../candidates/component/lib/Undo.ts"
import { Process as RP } from "../../../candidates/record/program/index.ts"
import { Store } from "../../../candidates/record/state/index.ts"
import { Journal as DJ, Process as DP } from "../../../findings/reading/kalfa/index.ts"
import { life } from "../kit.ts"
import { Mail as CMail, Send } from "./component/Notify.ts"
import { Orders as COrders } from "./component/Orders.ts"
import { Orders as DOrders, Mail as DMail, OrdersLayer } from "./reading/Orders.ts"
import { Mail as RMail } from "./record/libraries.ts"
import { OrdersImpl } from "./record/Orders.ts"

const mail = (sent: Array<string>) => ({ send: (to: string, key: string) => Effect.sync(() => { sent.push(`${to} ${key}`); return to !== "nobody" }) })
const tags = (events: ReadonlyArray<{ readonly _tag: string }>) => events.map((event) => event._tag)

it.effect("component: works. Undo takes back the answer of the mail first, not the order (U2 again)", () => Effect.gen(function*() {
  const store: CJ.MemoryStore = new Map()
  const sent: Array<string> = []
  yield* life(store, Effect.gen(function*() {
    const p = yield* CP.make(COrders, { id: "o" })
    expect(tags(yield* p.ask({ _tag: "order", who: "ada", units: 3 }))).toEqual(["ordered", "quotaLow"])
    expect(sent.length).toBe(1)
    const [n1, n2] = (yield* p.model).orders[0]!.split("-")
    expect(n1 === n2).toBe(false)
    yield* p.send(CUndo.Message.undo())
    const model = yield* p.model
    // One undo after one order: the order is still there, and the mail is "pending" again for ever.
    expect([model.orders.length, model.mail.pending.length, model.north.left]).toEqual([1, 1, 2])
  }).pipe(Effect.provide(Send.layer.pipe(Layer.provide(Layer.succeed(CMail, mail(sent)))))) as Effect.Effect<void>)
}))

it.effect("record: works. Undo takes back the order with its answer", () => Effect.gen(function*() {
  const sent: Array<string> = []
  yield* Effect.gen(function*() {
    const p = yield* RP.make(OrdersImpl, { id: "o" })
    expect(tags((yield* p.ask("order", { who: "ada", units: 3 })) as never)).toEqual(["ordered", "quotaLow"])
    expect(sent.length).toBe(1)
    expect(tags((yield* p.send("undo", {})) as never)).toEqual(["undone"])
    expect(tags((yield* p.ask("order", { who: "ada", units: 2 })) as never)).toEqual(["ordered"])
  }).pipe(Effect.scoped, Effect.provideService(Store.Store, Store.makeMemory()), Effect.provideService(RMail, mail(sent))) as Effect.Effect<void>
}))

it.effect("reading: works, with the mail inside the step", () => Effect.gen(function*() {
  const sent: Array<string> = []
  yield* Effect.gen(function*() {
    const p = yield* DP.make(DOrders, { id: "o" })
    expect(tags(yield* p.send("order", { who: "ada", units: 3 }))).toEqual(["ordered", "quotaLow"])
    expect(sent.length).toBe(1)
  }).pipe(Effect.scoped, Effect.provide(OrdersLayer.pipe(Layer.provideMerge(DJ.layerMemory), Layer.provideMerge(Layer.succeed(DMail, mail(sent)))))) as Effect.Effect<void>
}))
