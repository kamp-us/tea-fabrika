import { Effect, Schema } from "effect"
import * as Undo from "../../../../candidates/record/lib/Undo.ts"
import { Program } from "../../../../candidates/record/program/index.ts"
import { State } from "../../../../candidates/record/state/index.ts"
import { Dice, Notify, Quota, QuotaLow } from "./libraries.ts" // Dice 1, Notify 1, Quota 1

class Ordered extends Schema.TaggedClass<Ordered>()("ordered", { code: Schema.String }) {}
export const Orders = Program.make("orders", {
  inputs: { order: { who: Schema.String, units: Schema.Int } },
  events: [
    Ordered,
    QuotaLow // Quota 2
  ]
}).pipe(Program.include(Undo.Protocol))

export const orders = State.make("orders", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
const dice = Dice.make("code") // Dice 2
const north = Quota.make("north", 5) // Quota 3
const south = Quota.make("south", 100) // second Quota 1
export const mail = Notify.make("mail") // Notify 2
const undo = Undo.make("orders")
export const OrdersImpl = Program.implement(Orders, {
  uses: [
    orders, undo,
    dice, // Dice 3
    north, // Quota 4
    south, // second Quota 2
    mail // Notify 3
  ],
  handlers: {
    order: Effect.fnUntraced(function*({ units, who }) {
      const code = `${yield* dice.roll(6)}-${yield* dice.roll(6)}` // Dice 4
      yield* State.update(orders, (all) => [...all, code])
      const low = yield* north.spend(units) // Quota 5
      const low2 = yield* south.spend(units) // second Quota 3
      yield* mail.send(who, code) // Notify 4
      return [
        new Ordered({ code }),
        ...low, // Quota 6
        ...low2 // second Quota 4
      ]
    }),
    ...undo.handlers
  }
})
