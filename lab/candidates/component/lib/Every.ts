/** A message every so often, across restarts. The Model holds when the next one is due, and a Subscription waits for it. */
import { Clock, Duration, Effect, Schema, Stream } from "effect"
import { Subscription } from "effect/ui"
import { forwardOnly } from "../kalfa/Library.ts"

const now = { due: 0 }
export const Every = forwardOnly(Schema.Struct({ due: Schema.Number })).pipe(Schema.withDecodingDefaultKey(Effect.succeed(now)))
export type Every = typeof Every.Type
/** Due at once. */
export const start: Every = now
/** Call it in the `update` of the message, with the step's time. Without it the message does not come again. */
export const again = (at: number, every: Duration.Input): Every => ({ due: at + Duration.toMillis(every) })
export const subscription = <Msg>(name: string, self: Every, message: Msg) =>
  Subscription.make(name, self.due, (due) => Stream.fromEffect(Effect.gen(function*() {
    yield* Effect.sleep(Math.max(0, due - (yield* Clock.currentTimeMillis)))
    return message
  })))
