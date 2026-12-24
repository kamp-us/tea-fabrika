/**
 * What a host may do to a step from inside a request the step made: refuse it whole.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, Effect, Schema } from "effect"

/**
 * The step was refused, not by its own code. Nothing of it is kept, its message is used up, and the process goes on.
 * `reason` is `denied`, `moved:<state>`, `misfit` or `too big`.
 */
export class StepRefused extends Schema.TaggedError<StepRefused>("@kalfa/program/Host/StepRefused")("StepRefused", {
  reason: Schema.String
}) {}

/** @internal The step a fiber works for. */
export interface Work {
  refused: string | undefined
  stop: () => void
}
/** @internal */
export const CurrentWork = Context.Reference<Work | undefined>("@kalfa/program/Host/CurrentWork", {
  defaultValue: () => undefined
})

/** @internal Ends the step from outside: both its fiber and the one that asks are interrupted, and neither goes on. */
export const refuse = (reason: string): Effect.Effect<never> =>
  Effect.flatMap(CurrentWork, (work) => {
    if (work === undefined) return Effect.die(new StepRefused({ reason }))
    return Effect.withFiber<never>((asking) => {
      work.refused ??= reason
      work.stop()
      asking.interruptUnsafe()
      return Effect.interruptible(Effect.never)
    })
  })

/**
 * Refuses the step that made this request. The request never answers, so nothing the program wrote around it can catch
 * the refusal or try again.
 */
export const deny: Effect.Effect<never> = refuse("denied")
