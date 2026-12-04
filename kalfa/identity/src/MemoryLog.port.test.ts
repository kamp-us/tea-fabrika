// G1 to G5: the membership log port laws on the memory log.
import * as MembershipTest from "./MembershipTest.ts";
import * as MemoryLog from "./MemoryLog.ts";

// Memory log plant: make `append` ignore `expected`, so G2 and M4 fail through the log and changes suites.
MembershipTest.logSuite("memory", { log: MemoryLog.layer }, { runs: 100, timeout: 120_000 });
