import { Clock, Context, Duration, Effect, Schema } from "effect"
import { Command, Program, State } from "../kalfa/index.ts"
import * as Every from "../lib/Every.ts"
import * as Sequence from "../lib/Sequence.ts"
import * as Undo from "../lib/Undo.ts"
import * as Quota from "./Quota.ts"

export const Loan = Schema.Struct({ loan: Schema.Int, book: Schema.String, person: Schema.String, since: Schema.Number })
export const Loans_ = Schema.Array(Loan)

export class AlreadyOut extends Schema.TaggedError<AlreadyOut>()("AlreadyOut", {
  book: Schema.String,
  person: Schema.String
}) {}

export class MailError extends Schema.TaggedError<MailError>()("MailError", { message: Schema.String }) {}

/** What the desk asks its host: send a receipt. The id is the same at every try. */
export class Mail extends Context.Service<Mail, {
  readonly send: (receipt: { readonly loan: number; readonly book: string; readonly person: string }, id: string) => Effect.Effect<void, MailError>
}>()("loans/Mail") {}

/** A library desk: lends books, takes them back, and says which are late. */
export const Loans = Program.make("loans", {
  inputs: {
    lend: { book: Schema.NonEmptyString, person: Schema.NonEmptyString },
    giveBack: { book: Schema.NonEmptyString },
    ...Undo.inputs
  },
  replies: { lend: Schema.Int },
  error: AlreadyOut,
  events: {
    lent: Loan,
    returned: Loan,
    receiptSent: { loan: Schema.Int },
    receiptFailed: { loan: Schema.Int, message: Schema.String },
    overdue: Loan,
    ...Undo.events
  },
  views: { out: Loans_ }
})

const LATE = Duration.toMillis("14 days")

export const LoansLayer = Loans.toLayer(Effect.gen(function*() {
  const out = yield* State.make("out", { schema: Loans_, defaultValue: () => [] })
  /** The loans already told as late. Undo leaves it alone, so no loan is told twice. */
  const told = yield* State.family("told", { schema: Schema.Boolean, defaultValue: () => false, reversible: false })
  const ids = yield* Sequence.make("loan-ids")
  const undo = yield* Undo.make()
  yield* Quota.make("quota", { max: 3, event: "lent", held: Effect.map(State.get(out), (all) => all.map((one) => one.person)) })
  yield* Loans.view("out", State.get(out))

  const receipt = yield* Command.make("receipt", {
    payload: { loan: Schema.Int, book: Schema.String, person: Schema.String },
    success: Schema.Void,
    error: MailError,
    run: (receipt, { id }) => Mail.use((mail) => mail.send(receipt, id)),
    onSuccess: (_, { loan }) => Loans.emit("receiptSent", { loan }),
    onFailure: ({ message }, { loan }) => Loans.emit("receiptFailed", { loan, message })
  })

  yield* Every.make("late", "1 day", Effect.gen(function*() {
    const now = yield* Clock.currentTimeMillis
    for (const loan of yield* State.get(out)) {
      if (now - loan.since <= LATE || (yield* State.get(told(String(loan.loan))))) continue
      yield* State.set(told(String(loan.loan)), true)
      yield* Loans.emit("overdue", loan)
    }
  }))

  return Loans.of({
    lend: Effect.fnUntraced(function*({ book, person }) {
      const held = (yield* State.get(out)).find((one) => one.book === book)
      if (held !== undefined) return yield* new AlreadyOut({ book, person: held.person })
      const loan = { loan: yield* ids.next, book, person, since: yield* Clock.currentTimeMillis }
      yield* State.update(out, (all) => [...all, loan])
      yield* Command.request(receipt, { loan: loan.loan, book, person })
      yield* Loans.emit("lent", loan)
      return loan.loan
    }),
    giveBack: Effect.fnUntraced(function*({ book }) {
      const held = (yield* State.get(out)).find((one) => one.book === book)
      if (held === undefined) return
      yield* State.update(out, (all) => all.filter((one) => one.book !== book))
      yield* Loans.emit("returned", held)
    }),
    ...undo
  })
}))
