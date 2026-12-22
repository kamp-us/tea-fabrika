/** One way into the project's membership for a change that a connected computer hands over. */
import type { Signed } from "@kalfa/identity";
import type { Ledger, Revision } from "@kalfa/ledger";
import { Effect } from "effect";

import type { ConnectionFailed } from "./ConnectionFailed.ts";
import type { Binding } from "./RoutingLedger.ts";

/**
 * Submits a signed change for the computer behind a verified connection. A signed change is taken only from a computer
 * that is still in the project: that check and the append are one Ledger transaction, on every retry too. It fails with
 * `access` for a refusal and `storage` for a Ledger that did not answer. The same change again gives its first revision.
 */
export const submitSigned = (
  _ledger: Ledger["Service"],
  _binding: Binding,
  _signed: Signed.Signed,
): Effect.Effect<Revision, ConnectionFailed> => Effect.die(new Error("submitSigned is not built"));
