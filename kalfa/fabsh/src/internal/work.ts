import { Result } from "effect";

import type { Fault, Range } from "../Syntax.ts";
import { fault } from "./location.ts";

/** Steps still allowed. One is about as long as reading one line or one field. */
export interface Purse {
  left: number;
}
/** What one check may still do. `proof` is the share kept for proving the printed total, so that proof cannot use up the rest. */
export interface Work extends Purse {
  proof: number;
}

// Together they take about a second to use up, however long, wide or deep the script is. They count work and not time, and are
// no setting: a script must pass or fail alike on every computer.
export const allWork = (): Work => ({ left: 6_000_000, proof: 4_000_000 });
/** For a comparison outside the check of a script. */
export const uncounted = (): Purse => ({ left: Infinity });

class Spent extends Error {
  readonly purse: Purse;
  constructor(purse: Purse) {
    super("This check used up its work");
    this.purse = purse;
  }
}

/** Every loop that grows with a script draws from its purse before it goes on. An empty purse stops the whole check. */
export function spend(purse: Purse, steps = 1) {
  purse.left -= steps;
  if (purse.left < 0) throw new Spent(purse);
}

/** Run a check, or answer with `spent` once its own purse is empty. */
export function within<A, B>(purse: Purse, check: () => A, spent: () => B): A | B {
  try {
    return check();
  } catch (error) {
    if (!(error instanceof Spent) || error.purse !== purse) throw error;
    return spent();
  }
}

export const tooLarge = (range: Range): Result.Result<never, Fault> =>
  Result.fail(
    fault(
      "size",
      "This script is too large to check. Use fewer steps or fewer levels of scripts.",
      range,
    ),
  );
