// The shared issue laws I1 to I8 on GitHub, with `since` read as "at or after" (k), with pull requests beside the issues and a run of
// more than 100 in one second (j), and the ties of one second in a new order on each request (l). `Issues.test.ts` holds GI1 to GI6.
import { expect, it } from "@effect/vitest";

import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { issueSubject, RUNS } from "./Issues.test-support.ts";

const name = "GitHub issue reads, since read as atOrAfter";
CodeHostTest.issueReads(name, issueSubject("atOrAfter"), { runs: RUNS, timeout: 120_000 });
it("scenario: GitHub ran every shared issue law, since read as atOrAfter", () => {
  expect(CodeHostTest.lawsRun(name)).toEqual(CodeHostTest.ISSUE_LAWS);
});
