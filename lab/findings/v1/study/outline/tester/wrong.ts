/**
 * The wrong controls: the good engine with ONE planted fault each. `start` faults are in the starting behavior.
 * `changed` faults are in the changed version (it is the `after` side, with the good one as `before`).
 */
import type { Open } from "../../port.ts";
import { make } from "./core.ts";

export const start: Record<string, Open> = {
  /** A message id sent again runs the input again. */
  replayRunsAgain: make({ change: false, fault: "replayRunsAgain" }),
  /** The announcements are not saved, so `reopen` loses them. */
  reopenLosesEvents: make({ change: false, fault: "reopenLosesEvents" }),
  /** `move` never answers `Cycle`, so both movers of the race win. */
  raceTwoWinners: make({ change: false, fault: "raceTwoWinners" }),
  /** An `add` that fails with `Empty` still uses up an id. */
  failedAddBurnsId: make({ change: false, fault: "failedAddBurnsId" }),
  /** A `move` to the place the item already has announces `moved`. */
  sameMoveAnnounces: make({ change: false, fault: "sameMoveAnnounces" }),
  /** After `reopen` the next id is the highest id in the outline plus one, so a removed id comes back. */
  reopenReusesIds: make({ change: false, fault: "reopenReusesIds" }),
};

export const changed: Record<string, Open> = {
  /** A restore announces `restored` twice. */
  restoreAnnouncedTwice: make({ change: true, fault: "restoreAnnouncedTwice" }),
  /** A restore always goes last at the top level. */
  restoreAlwaysTop: make({ change: true, fault: "restoreAlwaysTop" }),
  /** A restored item stays in the `removed` list and can be restored again. */
  restoreKeepsListed: make({ change: true, fault: "restoreKeepsListed" }),
  /** The changed version runs a replayed message id again. */
  replayRunsAgain: make({ change: true, fault: "replayRunsAgain" }),
};
