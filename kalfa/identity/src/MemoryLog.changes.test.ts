// M4 to M9: interleaved services, change streams and invite scenarios on the memory log.
import * as MembershipTest from "./MembershipTest.ts";
import * as MemoryLog from "./MemoryLog.ts";

MembershipTest.changesSuite("memory", { log: MemoryLog.layer }, { runs: 100, timeout: 120_000 });
