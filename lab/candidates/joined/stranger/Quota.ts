import { Effect } from "effect"
import { Step } from "../kalfa/index.ts"

/** Refuses the whole step when it asks for a loan that leaves `person` with more than `max`. `held` reads who holds each loan now. */
export const make = <R>(name: string, { event, held, max }: {
  readonly max: number
  readonly event: string
  readonly held: Effect.Effect<ReadonlyArray<string>, never, R>
}) =>
  Step.after(name, Effect.fnUntraced(function*(step) {
    for (const said of step.events) {
      if (said.tag !== event) continue
      const { person } = said.event as { readonly person: string }
      const n = (yield* held).filter((one) => one === person).length
      if (n > max) return yield* new Step.StepRefused({ reason: `${person} may hold ${max}, not ${n}` })
    }
  }))
