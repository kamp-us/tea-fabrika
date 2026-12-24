/** Takes at most `max` of one message in a time, and says `limited` for the rest: `RateLimit.of(Notes, "save", { max: 3, per: "1 minute" })`. */
import { Duration, Effect, Schema } from "effect"
import { type Component, UiSchema } from "effect/ui"
import { extend, forwardOnly } from "../kalfa/Library.ts"

export const Events = UiSchema.TaggedEnum({ limited: { what: Schema.String, until: Schema.Number } })
const Taken = forwardOnly(Schema.Record(Schema.String, Schema.Array(Schema.Number))).pipe(Schema.withDecodingDefaultKey(Effect.succeed({})))

export const of = <Name extends string, Props, Model, Msg extends { readonly _tag: string }, Events_, R>(
  self: Component.Members<Name, Props, Model, Msg, Events_, R, never, {}>,
  what: NoInfer<Msg>["_tag"], options: { readonly max: number; readonly per: Duration.Input }
) => {
  const per = Duration.toMillis(options.per)
  return extend(self, {
    model: { limit: Taken },
    init: { limit: {} },
    events: Events,
    update: (message, { inner, model, step }) => {
      if (message._tag !== what) return inner(message)
      const recent = (model.limit[what] ?? []).filter((at) => at > step.at - per)
      if (recent.length >= options.max) return { model, events: [Events.limited({ what, until: recent[0]! + per })] }
      const after = inner(message)
      return { ...after, model: { ...after.model, limit: { ...model.limit, [what]: [...recent, step.at] } } }
    }
  })
}
