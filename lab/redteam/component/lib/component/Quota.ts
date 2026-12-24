/** A store of units. It says `quotaLow` itself, in the middle of the step of whoever spends. */
import { Schema } from "effect"
import { UiSchema } from "effect/ui"

export const events = { quotaLow: { left: Schema.Int } }
const Events = UiSchema.TaggedEnum(events)
export const Quota = Schema.Struct({ left: Schema.Int })
export type Quota = typeof Quota.Type
export const start = (left: number): Quota => ({ left })
export const spend = (self: Quota, n: number): readonly [after: Quota, said: ReadonlyArray<typeof Events.Type>] => {
  const left = self.left - n
  return [{ left }, left < 3 ? [Events.quotaLow({ left })] : []]
}
