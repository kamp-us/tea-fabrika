/** The wrong versions: the good one with ONE planted fault each. See `core.ts` for the branch of each fault. */
import type { Open } from "../../port.ts";
import { make } from "./core.ts";

/** Faults of the starting behavior. Each is run with `startChecks`. */
export const wrongStart: Record<string, Open> = {
  /** A message id sent again runs the input again. */
  "replay-runs-again": make({ fault: "replay-runs-again" }),
  /** The announcements are kept in memory only, so `reopen` loses them. */
  "reopen-loses-announcements": make({ fault: "reopen-loses-announcements" }),
  /** A second person can take a build that is taken: the race has two winners. */
  "two-takers": make({ fault: "two-takers" }),
  /** A result is accepted after the close. */
  "result-after-close": make({ fault: "result-after-close" }),
  /** An `ask` that fails with `Known` still announces `asked`. */
  "failed-ask-announces": make({ fault: "failed-ask-announces" }),
};

/** Faults of the changed behavior. Each is run with `changeChecks`, after the good starting version. */
export const wrongChanged: Record<string, Open> = {
  /** `asked-again` is announced twice for one `again`. */
  "again-announced-twice": make({ changed: true, fault: "again-announced-twice" }),
  /** A result for an old attempt is never `Stale`: it lands on the newest attempt. */
  "no-stale": make({ changed: true, fault: "no-stale" }),
  /** `again` forgets the person who took the build. */
  "again-drops-holder": make({ changed: true, fault: "again-drops-holder" }),
};
