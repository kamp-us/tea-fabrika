/**
 * Takes at most `max` of one message in a time, and says `limited` for the rest: `RateLimit.of(Notes, "save", { max: 3, per: "1 minute" })`.
 * Its field is named by the message, so a program can limit two.
 */
import { Duration, Effect, Schema } from "effect"
import { type Component, UiSchema } from "effect/ui"
import { extend, forwardOnly } from "../kalfa/Library.ts"

export const Events = UiSchema.TaggedEnum({ limited: { what: Schema.String, until: Schema.Number } })
const Taken = forwardOnly(Schema.Array(Schema.Number)).pipe(Schema.withDecodingDefaultKey(Effect.succeed([])))

export const of = <Name extends string, Props, Model, Msg extends { readonly _tag: string }, Events_, R, const What extends Msg["_tag"]>(
  self: Component.Members<Name, Props, Model, Msg, Events_, R, never, {}>,
  what: What, options: { readonly max: number; readonly per: Duration.Input }
) => {
  const per = Duration.toMillis(options.per)
  const key = `limit/${what}` as const
  // TypeScript widens a computed key to `string`.
  const field = <A>(value: A) => ({ [key]: value }) as { readonly [K in typeof key]: A }
  return extend(self, {
    model: field(Taken),
    init: field([]),
    events: Events,
    update: (message, { inner, model, step }) => {
      if (message._tag !== what) return inner(message)
      const recent = (model as ReturnType<typeof field<ReadonlyArray<number>>>)[key].filter((at) => at > step.at - per)
      if (recent.length >= options.max) return { model, events: [Events.limited({ what, until: recent[0]! + per })] }
      const after = inner(message)
      return { ...after, model: { ...after.model, ...field([...recent, step.at]) } }
    }
  })
}
