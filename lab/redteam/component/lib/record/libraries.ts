/** The same three on `record`: Dice, Quota and Notify. */
import { Context, Effect, Schema } from "effect"
import { Command } from "../../../../candidates/record/program/index.ts"
import { State } from "../../../../candidates/record/state/index.ts"

export const Dice = {
  make: <const Name extends string>(name: Name) => {
    const seed = State.make(`Dice/${name}`, { schema: Schema.Int, defaultValue: () => 7 }).annotate(State.ForwardOnly, true)
    return { states: [seed] as const, roll: (sides: number) => Effect.map(State.modify(seed, (now) => { const next = (now * 48271) % 2147483647; return [next, next] }), (n) => 1 + n % sides) }
  }
}
export class QuotaLow extends Schema.TaggedClass<QuotaLow>()("quotaLow", { left: Schema.Int }) {}
export const Quota = {
  make: <const Name extends string>(name: Name, units: number) => {
    const left = State.make(`Quota/${name}`, { schema: Schema.Int, defaultValue: () => units })
    /** An event is what a handler returns, so a library hands it back here too. */
    return { states: [left] as const, spend: (n: number) => Effect.map(State.modify(left, (now) => [now - n, now - n]), (now) => now < 3 ? [new QuotaLow({ left: now })] : []) }
  }
}
export class Mail extends Context.Service<Mail, { readonly send: (to: string, key: string) => Effect.Effect<boolean> }>()("redteam/record/Mail") {}
export const Notify = {
  make: <const Name extends string>(name: Name) => {
    const pending = State.make(`Notify/${name}/pending`, { schema: Schema.Array(Schema.String), defaultValue: () => [] })
    const bounced = State.make(`Notify/${name}/bounced`, { schema: Schema.Int, defaultValue: () => 0 })
    const mail = Command.make(`Notify/${name}`, {
      payload: { to: Schema.String, key: Schema.String }, success: Schema.Boolean,
      run: ({ key, to }) => Mail.use((mail) => mail.send(to, key)),
      onSuccess: (ok, { key }) => Effect.gen(function*() {
        yield* State.update(pending, (all) => all.filter((each) => each !== key))
        if (!ok) yield* State.update(bounced, (n) => n + 1)
        return [] as const
      })
    })
    return {
      states: [pending, bounced] as const, commands: [mail] as const, bounced,
      send: (to: string, key: string) => Effect.andThen(State.update(pending, (all) => [...all, key]), Command.request(mail, { to, key }))
    }
  }
}
