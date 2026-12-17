// M1 to M3: submit, refusal and resend through Membership on the memory log.
import * as MembershipTest from "./MembershipTest.ts";
import * as MemoryLog from "./MemoryLog.ts";

MembershipTest.submissionsSuite(
  "memory",
  { log: MemoryLog.layer },
  { runs: 100, timeout: 120_000 },
);
