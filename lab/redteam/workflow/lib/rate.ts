// Rate: at most `max` inputs per `per` milliseconds, across restarts. One state and the Clock, inside the step.
import { Clock, Effect, Schema } from "effect"
import { state } from "../../../contenders/workflow/kernel.ts"

export const make = (name: string, options: { readonly max: number; readonly per: number }) => {
  const taken = state(`rate/${name}`, Schema.Array(Schema.Number), () => [])
  /** True when there is room. The place is taken in the same step as the work, so a failed step gives it back. */
  const take = Effect.gen(function*() {
    const now = yield* Clock.currentTimeMillis
    const recent = (yield* taken.get).filter((at) => at > now - options.per)
    if (recent.length >= options.max) return false
    yield* taken.set([...recent, now])
    return true
  })
  return { take }
}
