/**
 * The wrong controls: the good implementation with ONE planted fault each. They share the code of `good.ts`
 * through a switch, so each differs from the good one in exactly the named place.
 */
import type { Open } from "../../port.ts";
import { make } from "./good.ts";

/** Faults of the starting behavior. */
export const wrongStart: Record<string, Open> = {
  "replay-runs-again": make(false, "replay-runs-again"),
  "reopen-loses-announcements": make(false, "reopen-loses-announcements"),
  "two-at-once-both-win": make(false, "two-at-once-both-win"),
  "failed-claim-announces": make(false, "failed-claim-announces"),
};

/** Faults of the changed version. Run as `after`, with the good one as `before`. */
export const wrongChanged: Record<string, Open> = {
  "second-cancel-promotes": make(true, "second-cancel-promotes"),
  "reopen-loses-announcements": make(true, "reopen-loses-announcements"),
  "replay-runs-again": make(true, "replay-runs-again"),
};
