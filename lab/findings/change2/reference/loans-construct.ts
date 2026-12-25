import { Effect, Schema } from "effect"
import { Program, State } from "../kalfa/index.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"

const Loan = Schema.Struct({ loan: Schema.Int, item: Schema.String, person: Schema.String })
const Item = { item: Schema.NonEmptyString }

export const Loans = Program.make("loans", {
  inputs: { lend: { ...Item, person: Schema.NonEmptyString }, giveBack: Item, out: {}, popular: Item, ...Undo.inputs },
  events: {
    lent: Loan.fields, busy: { item: Schema.String, person: Schema.String }, returned: { item: Schema.String, person: Schema.String },
    notOut: { item: Schema.String }, listed: { loans: Schema.Array(Loan) }, counted: { item: Schema.String, times: Schema.Int }, ...Undo.events
  }
})

export const LoansLayer = Loans.toLayer(Effect.gen(function*() {
  const loans = yield* State.make("loans", Schema.Array(Loan).pipe(Schema.withConstructorDefault(Effect.succeed([]))))
  const times = yield* State.family("times", Schema.Int.pipe(Schema.withConstructorDefault(Effect.succeed(0))), { reversible: false })
  const ids = yield* Sequence.make("loan-ids")
  const undo = yield* Undo.make()
  return undo.around({
    lend: Effect.fnUntraced(function*({ item, person }: { readonly item: string; readonly person: string }) {
      const held = (yield* State.get(loans)).find((loan) => loan.item === item)
      if (held !== undefined) return yield* Loans.emit("busy", { item, person: held.person })
      const loan = { loan: yield* ids.next, item, person }
      yield* State.update(loans, (all) => [...all, loan])
      yield* State.update(times(item), (n) => n + 1)
      yield* Loans.emit("lent", loan)
    }),
    giveBack: Effect.fnUntraced(function*({ item }: { readonly item: string }) {
      const held = (yield* State.get(loans)).find((loan) => loan.item === item)
      if (held === undefined) return yield* Loans.emit("notOut", { item })
      yield* State.update(loans, (all) => all.filter((loan) => loan.item !== item))
      yield* Loans.emit("returned", { item, person: held.person })
    }),
    out: () => Effect.flatMap(State.get(loans), (all) => Loans.emit("listed", { loans: all })),
    popular: ({ item }: { readonly item: string }) => Effect.flatMap(State.get(times(item)), (n) => Loans.emit("counted", { item, times: n }))
  })
}))
