// LG2: the membership log on the Ledger passes every law a membership log passes (G1 to G5, and M1 to M9 through Membership over it), over a memory ledger
// with Identity's admission in its list. It runs in memory on every pull request.
import { Layer } from "effect";

import { identityLedger } from "./Ledger.test-support.ts";
import * as MembershipLedger from "./MembershipLedger.ts";
import * as MembershipTest from "./MembershipTest.ts";

// LG2. Plant: the body drops `sentBy` (G1); `keptAt` read from `arrivedAt` (G1); `expectedRevision` left out (G2); `IdReused` always dies (M4's race of
// one value through both services).
// scenario: one call of `suite` on the log over the memory ledger; the suite carries the generated laws. 30 runs: the adapter is thin, and the memory
// log's 100 runs already cover the history shapes.
MembershipTest.suite(
  "ledger",
  { log: MembershipLedger.layer.pipe(Layer.provide(identityLedger())) },
  { runs: 30, timeout: 120_000 },
);
