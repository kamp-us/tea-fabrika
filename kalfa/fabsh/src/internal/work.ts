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
// The largest check of a file that we know takes 746,728 steps: a caller of `land` over the programs of the pack, counted for
// ticket 4632. So this part is about 1.3 times that. A start of the same script draws on the same limit, and file and start
// together do not fit yet (ticket 4640). The same kind of caller in `ScriptFix.test.ts` takes up to 716,686 for its file, and
// 637,462 when it offers no `fix`.
//
// In more than 140,000 drawn scripts no check without a fix took more than 45,720, and no search for a fix more than 254,918.
// No proof that gave a total took more than 267,915, so its part is about 6 times that. The numbers of the drawn scripts were
// counted when a walk still paid for a script each time it ended, so today they are at most that. The tests of this limit are
// left out: they are made to come near it or reach it.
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
