/** The same on `lab/findings/reading`. It has no outside work as data, so Notify calls its host inside the step. */
import { Context, Effect, Layer, Schema } from "effect"
import { Program, State } from "../../../../findings/reading/kalfa/index.ts"
import * as Undo from "../../../../findings/reading/lib/Undo.ts"

const Dice = {
  make: (name: string) => State.make(`dice/${name}`, { schema: Schema.Int, defaultValue: () => 7 }).annotate(State.Reversible, false),
  roll: (self: State.State<number>, sides: number) => Effect.map(State.modify(self, (now) => { const next = (now * 48271) % 2147483647; return [next, next] }), (n) => 1 + n % sides)
}
const QuotaProgram = Program.make("quota", { inputs: {}, events: { quotaLow: { left: Schema.Int } } })
const Quota = {
  layer: QuotaProgram.toLayer({}),
  make: (name: string, units: number) => State.make(`quota/${name}`, { schema: Schema.Int, defaultValue: () => units }),
  /** It says its own event itself. The caller hands nothing on. */
  spend: (self: State.State<number>, n: number) => Effect.gen(function*() {
    const left = yield* State.modify(self, (now) => [now - n, now - n])
    if (left < 3) yield* QuotaProgram.emit("quotaLow", { left })
  })
}
export class Mail extends Context.Service<Mail, { readonly send: (to: string, key: string) => Effect.Effect<boolean> }>()("redteam/reading/Mail") {}
const Notify = { send: (to: string, key: string) => Mail.use((mail) => mail.send(to, key)) }

export const Orders = Program.make("orders", {
  inputs: { order: { who: Schema.String, units: Schema.Int } },
  events: { ordered: { code: Schema.String } }
}).pipe(Program.merge(QuotaProgram), Undo.undoable) // Quota 1
const orders = State.make("orders", { schema: Schema.Array(Schema.String), defaultValue: () => [] })
const dice = Dice.make("code") // Dice 1
const north = Quota.make("north", 5) // Quota 2
const south = Quota.make("south", 100) // second Quota 1
export const OrdersLayer = Orders.toLayer({
  order: Effect.fnUntraced(function*({ units, who }) {
    const code = `${yield* Dice.roll(dice, 6)}-${yield* Dice.roll(dice, 6)}` // Dice 2
    yield* State.update(orders, (all) => [...all, code])
    yield* Orders.emit("ordered", { code })
    yield* Quota.spend(north, units) // Quota 3
    yield* Quota.spend(south, units) // second Quota 2
    yield* Notify.send(who, code) // Notify 1, and it runs again when the step does
  })
}).pipe(Layer.provide([
  Undo.layer(),
  Quota.layer // Quota 4
]))
