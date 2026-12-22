import { Equal, Option, Schema } from "effect";

import type { TurnId } from "../values.ts";
import { Cost, type Paid } from "./attempts.ts";

/** One turn's cost: the most the session's total grew since the turn began. */
export interface Spent extends Paid {
  readonly turn: TurnId;
  readonly before: Cost | "nothing" | undefined;
  after?: Cost;
  cost: Cost | null;
  seen?: NonNullable<Paid["seen"]>;
  /** What was last saved while the turn ran. */
  sofar?: Paid & { readonly count: number };
  /** What was last saved for this turn's end. Absent until its ending is saved. */
  saved?: Paid & { readonly count: number };
}

export const paidOf = ({ cost, seen }: Paid): Paid => ({ cost, ...(seen ? { seen } : {}) });
export const samePaid = (a: Paid, b: Paid) => Equal.equals(paidOf(a), paidOf(b));

/** Take one total. A known cost only grows. What cannot be used is kept beside it as it was said. */
const take = (spent: Spent, total: Cost) => {
  const { before, cost, after } = spent;
  const base = before === "nothing" ? undefined : before;
  const { currency } = cost ?? base ?? after ?? total;
  spent.after = total;
  if (total.currency !== currency) {
    spent.seen = { ...spent.seen, otherCurrency: total };
    return;
  }
  // After a reopen nobody knows where the total stood before this turn.
  if (!before) return;
  const amount = total.amount - (base?.amount ?? 0);
  if (amount < (cost?.amount ?? 0)) spent.seen = { ...spent.seen, lowerTotal: total };
  else spent.cost = { amount, currency };
};

/** Follow the totals one connection reports. Only a session that was never prompted starts at
 * nothing. After a reopen the total is unknown until the harness says it. */
export const account = (fresh: boolean) => {
  let before: Spent["before"] = fresh ? "nothing" : undefined;
  let current: Spent | undefined;
  return {
    begin: (turn: TurnId) => {
      current = { turn, before: current ? current.after : before, cost: null };
      return current;
    },
    /** A report belongs to the last turn, also after that turn ended. */
    total: (value: unknown) => {
      const total = Option.filter(Schema.decodeUnknownOption(Cost)(value), (c) => c.amount >= 0);
      if (!current) {
        if (Option.isSome(total)) before = total.value;
      } else if (Option.isSome(total)) take(current, total.value);
      else current.seen = { ...current.seen, unreadable: true };
      return current;
    },
  };
};
