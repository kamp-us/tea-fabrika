/** The same two unplanned libraries on `lab/contenders/ideal`, for the comparison in the report. Its public surface only. */
import { Clock, Duration, Effect, Schema } from "effect"
import { Program, State } from "../../../contenders/ideal/kalfa/index.ts"

// ---- Audit: a wrapper around each input, since only the caller of `Program.make` holds all of them --------------
const Line = Schema.Struct({ at: Schema.Number, took: Schema.String, said: Schema.Array(Schema.String) })
export const trail = State.make("Audit/trail", { schema: Schema.Array(Line), initial: [] })
export const audited = <const Ins extends Program.Inputs>(inputs: Ins): Ins =>
  Object.fromEntries(Object.entries(inputs).map(([took, input]) => [took, {
    ...input,
    handler: (payload: unknown) => Effect.gen(function*() {
      const said = yield* input.handler(payload)
      const events: ReadonlyArray<{ readonly _tag: string }> = said === undefined ? [] : Array.isArray(said) ? said : [said]
      const at = yield* Clock.currentTimeMillis
      yield* State.update(trail, (lines) => [...lines, { at, took, said: events.map((event) => event._tag) }])
      return said
    })
  }])) as never

// ---- Rate limit: called inside the handler, which returns what it gives back -------------------------------------
export class Limited extends Schema.TaggedClass<Limited>()("limited", { what: Schema.String, until: Schema.Number }) {}
export const limit = (name: string, options: { readonly max: number; readonly per: Duration.Input }) => {
  const taken = State.make(`RateLimit/${name}`, { schema: Schema.Array(Schema.Number), initial: [] })
  const per = Duration.toMillis(options.per)
  return {
    state: taken,
    take: Effect.gen(function*() {
      const now = yield* Clock.currentTimeMillis
      const recent = (yield* State.get(taken)).filter((at) => at > now - per)
      if (recent.length >= options.max) return new Limited({ what: name, until: recent[0]! + per })
      yield* State.set(taken, [...recent, now])
      return undefined
    })
  }
}
