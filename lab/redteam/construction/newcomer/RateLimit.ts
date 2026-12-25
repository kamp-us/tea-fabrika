/** Says no past `limit` calls within `window`. What it counted is saved, so a restart does not reset it, and undo gives no call back. */
import { Array, Clock, Duration, Effect, Schema } from "effect"
import { State } from "../../../findings/construction/kalfa/index.ts"

const Times = Schema.Array(Schema.Finite).pipe(Schema.withConstructorDefault(Effect.succeed([])))

export const make = Effect.fnUntraced(function*(name: string, { limit, window }: { readonly limit: number; readonly window: Duration.Input }) {
  const allowed = yield* State.make(`${name}/allowed`, Times, { reversible: false })
  const millis = Duration.toMillis(Duration.fromInputUnsafe(window))
  return {
    /** `true` when the call is allowed, and then it counts. A refused call does not count. */
    take: Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      return yield* State.modify(allowed, (times) => {
        const recent = Array.filter(times, (time) => time > now - millis)
        return recent.length < limit ? [true, [...recent, now]] : [false, recent]
      })
    })
  }
})
