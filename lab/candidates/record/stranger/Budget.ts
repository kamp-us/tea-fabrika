/** At most so much a day. Each use costs an amount the caller names. The day is the UTC day. */
import { Effect, Schema } from "effect";
import { State, Step } from "../state/index.ts";

const DAY = 86_400_000;
const Used = Schema.Struct({ day: Schema.Int, amount: Schema.Finite });

/** There is not enough left today. `again` is when the next day starts, in milliseconds. */
export class BudgetSpent extends Schema.TaggedError<BudgetSpent>()("BudgetSpent", {
  budget: Schema.String,
  cost: Schema.Finite,
  left: Schema.Finite,
  again: Schema.Int,
}) {}

export const make = <const Name extends string>(name: Name, options: { readonly perDay: number }) => ({
  name,
  perDay: options.perDay,
  // Forward only: what was spent stays spent, whatever is undone.
  states: [
    State.make(`Budget/${name}`, { schema: Used, defaultValue: () => ({ day: 0, amount: 0 }) }).annotate(State.ForwardOnly, true),
  ] as const,
});
export type Budget<Name extends string> = ReturnType<typeof make<Name>>;

const today = <Name extends string>(self: Budget<Name>) =>
  Effect.gen(function* () {
    const { at } = yield* Step.info;
    const used = yield* State.get(self.states[0]);
    const day = Math.floor(at / DAY);
    // A clock that is set back must not open a new day.
    return day > used.day ? { day, amount: 0 } : used;
  });

/** What is left today. */
export const left = <Name extends string>(self: Budget<Name>) =>
  Effect.map(today(self), ({ amount }) => self.perDay - amount);

/** Takes `cost` from today's budget, or fails and takes nothing. */
export const spend = <Name extends string>(self: Budget<Name>, cost: number) =>
  Effect.gen(function* () {
    if (!(cost >= 0)) return yield* Effect.die(new Error(`A cost must be 0 or more, and this is ${cost}`));
    const { amount, day } = yield* today(self);
    if (amount + cost > self.perDay) {
      return yield* new BudgetSpent({ budget: self.name, cost, left: self.perDay - amount, again: (day + 1) * DAY });
    }
    yield* State.set(self.states[0], { day, amount: amount + cost });
  });
