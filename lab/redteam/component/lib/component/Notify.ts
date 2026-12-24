/** Sends a word to a person and keeps what is on its way. It needs outside work. */
import { Context, Effect, Layer, Schema } from "effect"
import { Command, UiSchema } from "effect/ui"

export class Mail extends Context.Service<Mail, { readonly send: (to: string, key: string) => Effect.Effect<boolean> }>()("redteam/component/Mail") {}
export const messages = { delivered: { key: Schema.String }, bounced: { key: Schema.String } }
const Messages = UiSchema.TaggedEnum(messages)
export const Notify = Schema.Struct({ pending: Schema.Array(Schema.String), bounced: Schema.Int })
export type Notify = typeof Notify.Type
export const start: Notify = { pending: [], bounced: 0 }
export class Send extends Command.Service<Send>()("Notify/Send", { args: { to: Schema.String, key: Schema.String }, success: Messages }) {
  static readonly layer: Layer.Layer<any, never, Mail> = this.toLayer(Effect.map(Mail, (mail) => ({ key, to }) =>
    Effect.map(mail.send(to, key), (ok) => ok ? Messages.delivered({ key }) : Messages.bounced({ key }))))
}
export const send = (self: Notify, to: string, key: string) => [{ ...self, pending: [...self.pending, key] }, Send.make({ to, key })] as const
export const delivered = (self: Notify, key: string): Notify => ({ ...self, pending: self.pending.filter((each) => each !== key) })
export const bounced = (self: Notify, key: string): Notify => ({ ...delivered(self, key), bounced: self.bounced + 1 })
