/** At most so many steps, or uses, in each window, over restarts too. */
import { Clock, Duration, Effect, Schema } from "effect"
import { State, Step } from "../kalfa/index.ts"

export class RateLimited extends Schema.TaggedError<RateLimited>()("RateLimited", { limit: Schema.String, retryAfter: Schema.DurationFromMillis }) {}

/** Makes a limit that a handler asks: `yield* limit.take`. A step that fails is not kept, so a refused use is not counted. */
export const make = (name: string, { max, per }: { readonly max: number; readonly per: Duration.Input }) => State.library(name, `RateLimit.make("${name}")`, Effect.gen(function*() {
  const length = Duration.toMillis(Duration.fromInputUnsafe(per))
  const window = yield* State.make(`${name}/window`, {
    schema: Schema.Struct({ since: Schema.Finite, count: Schema.Int }),
    defaultValue: () => ({ since: 0, count: 0 }),
    reversible: false
  })
  const take = Effect.gen(function*() {
    const now = yield* Clock.currentTimeMillis
    const last = yield* State.get(window)
    const { count, since } = Math.abs(now - last.since) < length ? last : { since: now, count: 0 }
    // Refused before anything is written, so a program that catches this has counted nothing.
    if (count >= max) return yield* new RateLimited({ limit: name, retryAfter: Duration.millis(since + length - now) })
    yield* State.set(window, { since, count: count + 1 })
  })
  return { take }
}))

/** Refuses the inputs of a program that come too fast. The program does not know of it: a host adds it with `with`. */
export const steps = (name: string, options: { readonly max: number; readonly per: Duration.Input }) => State.library(name, `RateLimit.steps("${name}")`, Effect.gen(function*() {
  const { take } = yield* make(name, options)
  yield* Step.after(name, (step) =>
    step.kind === "input" ? Effect.catch(take, ({ limit }) => Effect.fail(new Step.StepRefused({ reason: `too fast: ${limit}` }))) : Effect.void)
}))
