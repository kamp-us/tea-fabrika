import { Schema } from "effect"
import { Component, UiSchema } from "effect/ui"
import * as Undo from "../../../../candidates/component/lib/Undo.ts"
import * as Dice from "./Dice.ts" // Dice 1
import * as Notify from "./Notify.ts" // Notify 1
import * as Quota from "./Quota.ts" // Quota 1

const Message = UiSchema.TaggedEnum({
  order: { who: Schema.String, units: Schema.Int },
  ...Notify.messages // Notify 2
})
const Events = UiSchema.TaggedEnum({
  ordered: { code: Schema.String },
  ...Quota.events // Quota 2
})
export const Orders = Undo.of(Component.define({
  name: "Orders",
  model: Schema.Struct({
    orders: Schema.Array(Schema.String),
    dice: Dice.Dice, // Dice 2
    north: Quota.Quota, // Quota 3
    south: Quota.Quota, // second Quota 1
    mail: Notify.Notify // Notify 3
  }),
  message: Message,
  events: Events
}).logic({
  init: () => ({
    orders: [],
    dice: Dice.start, // Dice 3
    north: Quota.start(5), // Quota 4
    south: Quota.start(100), // second Quota 2
    mail: Notify.start // Notify 4
  }),
  update: {
    order: ($, { units, who }) => {
      const [a, dice1] = Dice.roll($.model.dice, 6) // Dice 4
      const [b, dice] = Dice.roll(dice1, 6) // Dice 5
      const [north, low] = Quota.spend($.model.north, units) // Quota 5
      const [south, low2] = Quota.spend($.model.south, units) // second Quota 3
      const code = `${a}-${b}`
      const [mail, send] = Notify.send($.model.mail, who, code) // Notify 5
      return $.evolve({
        orders: (all) => [...all, code],
        dice, // Dice 6
        north, // Quota 6
        south, // second Quota 4
        mail // Notify 6
      }).emit(
        Events.ordered({ code }),
        ...low, // Quota 7
        ...low2 // second Quota 5
      ).run(send) // Notify 7
    },
    delivered: ($, { key }) => $.evolve({ mail: (mail) => Notify.delivered(mail, key) }), // Notify 8
    bounced: ($, { key }) => $.evolve({ mail: (mail) => Notify.bounced(mail, key) }) // Notify 9
  }
}))
