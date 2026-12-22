import { Option, Schema } from "effect";

import type { TurnId } from "../values.ts";
import { Cost } from "./attempts.ts";

/** One turn's cost: the session's total after it, less the total before it. */
export interface Spent {
  readonly turn: TurnId;
  readonly before: Cost | "nothing" | undefined;
  after?: Cost;
  /** What was last saved for this turn. Absent until its ending is saved. */
  saved?: { readonly cost: Cost | null; readonly count: number };
}

export const costOf = ({ before, after }: Spent): Cost | null => {
  if (!before || !after) return null;
  if (before === "nothing") return after.amount < 0 ? null : after;
  if (before.currency !== after.currency || after.amount < before.amount) return null;
  return { amount: after.amount - before.amount, currency: after.currency };
};

/** Follow the totals one connection reports. Only a session that was never prompted starts at
 * nothing. After a reopen the total is unknown until the harness says it. */
export const account = (fresh: boolean) => {
  let before: Spent["before"] = fresh ? "nothing" : undefined;
  let current: Spent | undefined;
  return {
    begin: (turn: TurnId) => {
      current = { turn, before: current ? current.after : before };
      return current;
    },
    /** A report belongs to the last turn, also after that turn ended. */
    total: (value: unknown) => {
      const cost = Schema.decodeUnknownOption(Cost)(value);
      if (Option.isNone(cost)) return;
      if (current) current.after = cost.value;
      else before = cost.value;
      return current;
    },
  };
};
