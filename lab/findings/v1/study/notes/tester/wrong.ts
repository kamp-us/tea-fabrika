/** Copies of the good controls with ONE planted fault each. `controls.test.ts` names the check that catches each. */
import type { Open } from "../../port.ts";
import { make } from "./good.ts";

/** A replayed message id saves a second note. */
export const replaySavesAgain: Open = make({ replaySavesAgain: true });
/** `reopen` loses what Brief knows. */
export const reopenLosesBrief: Open = make({ reopenLosesBrief: true });
/** Brief connected late misses the earlier notes. */
export const lateConnectMisses: Open = make({ lateConnectMisses: true });
/** A search adds an announcement. */
export const searchAnnounces: Open = make({ searchAnnounces: true });
/** The changed version forgets the old replies, so the retried `m2` makes a third note. */
export const swapDropsReplies: Open = make({ layout: 2, swapDropsReplies: true });
