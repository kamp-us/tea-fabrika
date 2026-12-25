/**
 * The controls: the checks pass on the good versions, and each wrong version is caught by a named check.
 * `CATCHES` names, for each planted fault, one check that must fail on it.
 */
import { describe, expect, it } from "vitest";

import { changeChecks, changeList, startChecks, startList, type Check } from "./checks.ts";
import { open as good } from "./good.ts";
import { open as goodChanged } from "./goodChanged.ts";
import { wrongChanged, wrongStart } from "./wrong.ts";

startChecks("good: the starting behavior", good);
changeChecks("good, then goodChanged: the withheld change", good, goodChanged);

const CATCHES: Record<string, string> = {
  "replay-runs-again":
    "the same message id again gives the first reply and nothing new, for every input",
  "reopen-loses-announcements":
    "the whole history: every announcement once, in order, and every question",
  "two-takers": "race at the same moment: two people take one ready build: one ok, one Taken",
  "result-after-close":
    "race in order: close, then result: closed, the result is Closed, no finished",
  "failed-ask-announces": "ask: Known with the state, in every state, and it changes nothing",
  "again-announced-twice": "the lost reply and the reopen in the middle, steps 1 to 5",
  "no-stale":
    "result with an attempt: none means 1, an old attempt is Stale unless it repeats, Stale sits between Closed and Settled",
  "again-drops-holder":
    "again: a taken build keeps its person, leaves mine while waiting, and is taken again with no new take",
};

const failing = async (checks: Check[]): Promise<string[]> => {
  const names: string[] = [];
  for (const check of checks) {
    try {
      await check.run();
    } catch {
      names.push(check.name);
    }
  }
  return names;
};

describe("each wrong version is caught", () => {
  for (const [fault, open] of Object.entries(wrongStart)) {
    it(`${fault} fails: ${CATCHES[fault]}`, async () => {
      const caught = await failing(startList(open));
      console.log(`${fault}: ${caught.length} checks fail`);
      expect(caught).toContain(CATCHES[fault]);
    });
  }
  for (const [fault, open] of Object.entries(wrongChanged)) {
    it(`${fault} fails: ${CATCHES[fault]}`, async () => {
      const caught = await failing(changeList(good, open));
      console.log(`${fault}: ${caught.length} checks fail`);
      expect(caught).toContain(CATCHES[fault]);
    });
  }
});
