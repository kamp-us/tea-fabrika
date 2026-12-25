/** Numbers that look drawn and are the same when a step runs again. Private state, used from inside a handler. */
import { Effect, Schema } from "effect"
import { forwardOnly } from "../../../../candidates/component/kalfa/Library.ts"

const first = { seed: 7 }
export const Dice = forwardOnly(Schema.Struct({ seed: Schema.Int })).pipe(Schema.withDecodingDefaultKey(Effect.succeed(first)))
export type Dice = typeof Dice.Type
export const start: Dice = first
export const roll = (self: Dice, sides: number): readonly [n: number, after: Dice] => {
  const seed = (self.seed * 48271) % 2147483647
  return [1 + seed % sides, { seed }]
}
