import { Effect, Schema } from "effect";
import * as Sequence from "../lib/Sequence.ts";
import * as Undo from "../lib/Undo.ts";
import { Program } from "../program/index.ts";
import { State } from "../state/index.ts";

const Loan = Schema.Struct({ loan: Schema.Int, item: Schema.String, person: Schema.String });
const Item = { item: Schema.NonEmptyString };
class Lent extends Schema.TaggedClass<Lent>()("lent", Loan.fields) {}
class Busy extends Schema.TaggedClass<Busy>()("busy", { item: Schema.String, person: Schema.String }) {}
class Returned extends Schema.TaggedClass<Returned>()("returned", { item: Schema.String, person: Schema.String }) {}
class NotOut extends Schema.TaggedClass<NotOut>()("notOut", { item: Schema.String }) {}
class Listed extends Schema.TaggedClass<Listed>()("listed", { loans: Schema.Array(Loan) }) {}
class Counted extends Schema.TaggedClass<Counted>()("counted", { item: Schema.String, times: Schema.Int }) {}
const Loans = Program.make("loans", {
  inputs: { lend: { ...Item, person: Schema.NonEmptyString }, giveBack: Item, out: {}, popular: Item },
  events: [Lent, Busy, Returned, NotOut, Listed, Counted],
}).pipe(Program.include(Undo.Protocol));
const loans = State.make("loans", { schema: Schema.Array(Loan), defaultValue: () => [] });
const times = State.family("times", { schema: Schema.Int }).annotate(State.ForwardOnly, true);
const ids = Sequence.make("loan-ids");
const undo = Undo.make("loans");
export const LoansImpl = Program.implement(Loans, {
  uses: [loans, times, ids, undo],
  handlers: {
    lend: Effect.fnUntraced(function* ({ item, person }) {
      const held = (yield* State.get(loans)).find((loan) => loan.item === item);
      if (held !== undefined) return new Busy({ item, person: held.person });
      const loan = { loan: yield* Sequence.next(ids), item, person };
      yield* State.update(loans, (all) => [...all, loan]);
      yield* State.set(times(item), ((yield* State.get(times(item))) ?? 0) + 1);
      return new Lent(loan);
    }),
    giveBack: Effect.fnUntraced(function* ({ item }) {
      const held = (yield* State.get(loans)).find((loan) => loan.item === item);
      if (held === undefined) return new NotOut({ item });
      yield* State.update(loans, (all) => all.filter((loan) => loan.item !== item));
      return new Returned({ item, person: held.person });
    }),
    out: () => Effect.map(State.get(loans), (all) => new Listed({ loans: all })),
    popular: ({ item }) => Effect.map(State.get(times(item)), (n) => new Counted({ item, times: n ?? 0 })),
    ...undo.handlers,
  },
});
