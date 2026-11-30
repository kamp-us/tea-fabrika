// M6: the memory log passes every law a membership log passes (G1 to G5, and M1 to M5 through Membership over it). It runs in memory on every pull request.
import * as MembershipTest from "./MembershipTest.ts";
import * as MemoryLog from "./MemoryLog.ts";

// M6. Plant: make the memory `append` ignore `expected`, so G2 and M4 fail through this call.
// scenario: one call of `suite` on the memory log; the suite carries the generated laws.
MembershipTest.suite("memory", { log: MemoryLog.layer }, { runs: 100, timeout: 120_000 });
