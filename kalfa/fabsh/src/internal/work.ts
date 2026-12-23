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

// One start of a script may hold its host for about a second. A project's script is checked once, when it is installed, and
// its start draws on what that left. A person's own script is checked up to three times in one start. So one whole check may
// take about 300 ms, and on the slowest shape we know both parts together take that long to use up.
//
// The largest need we know in a project is `check_after_land` over the landing scripts in `ScriptFix.test.ts`, with every cap at
// 20 or more: 129,830 steps for its file and 127,789 for its start, where a walk that counted every event took 716,686 and
// 714,645. So the two together leave about three quarters of this part. With five more builder steps and two more callers above
// it they take 242,443 and 240,394 as the caps are written, and with every cap at 20 or more they no longer fit. No proof that
// gave a total took more than 267,915 in more than 140,000 drawn scripts, so its part is about 6 times that. The tests of this
// limit are left out: they are made to come near it or reach it.
//
// They count steps and not time, and are no setting: a script passes or fails alike on every computer.
export const allWork = (): Work => ({ left: 1_000_000, proof: 1_600_000 });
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
  purse.left = Math.max(-1, purse.left - steps);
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
