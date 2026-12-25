/**
 * The controls: the checks pass on the good implementations, and each wrong one is caught by the check named here.
 */
import { describe, expect, it } from "vitest";

import { changeChecks, changeList, startChecks, startList } from "./checks.ts";
import { open as good } from "./good.ts";
import { open as goodChanged } from "./goodChanged.ts";
import { wrongChanged, wrongStart } from "./wrong.ts";

startChecks("good", good);
startChecks("goodChanged", goodChanged);
changeChecks("good then goodChanged", good, goodChanged);

/** Which check must catch which planted fault. */
const startCatches: Record<string, string> = {
  "replay-runs-again": "the same message id sent again gives the first reply and nothing new",
  "reopen-loses-announcements":
    "holds, questions and the announcements survive reopen, and work goes on after it",
  "two-at-once-both-win":
    "the last free hour, both at the same moment: one ok, one Taken, one claimed, also after reopen",
  "failed-claim-announces": "a claim on a held slot is Taken with the holder, and changes nothing",
};
const changeCatches: Record<string, string> = {
  "second-cancel-promotes":
    "the winner cancels twice under a new id: NotYours with the new holder, and one promotion only",
  "reopen-loses-announcements": "the line, the promotion and the replies of wait survive reopen",
  "replay-runs-again":
    "a message id answered by the old version gives its first reply from the new one, and nothing new",
};

const failing = async (runs: ReadonlyArray<{ name: string; run: () => Promise<void> }>) => {
  const names: string[] = [];
  for (const check of runs) {
    try {
      await check.run();
    } catch {
      names.push(check.name);
    }
  }
  return names;
};

describe("the wrong controls are caught", () => {
  for (const [fault, open] of Object.entries(wrongStart)) {
    it(`start, ${fault}: caught by "${startCatches[fault]}"`, async () => {
      const names = await failing(startList.map((c) => ({ name: c.name, run: () => c.run(open) })));
      console.log(`start fault ${fault}: ${names.length} checks fail: ${names.join(" | ")}`);
      expect(names).toContain(startCatches[fault]);
    });
  }
  for (const [fault, open] of Object.entries(wrongChanged)) {
    it(`change, ${fault}: caught by "${changeCatches[fault]}"`, async () => {
      const names = await failing(
        changeList.map((c) => ({ name: c.name, run: () => c.run(good, open) })),
      );
      console.log(`change fault ${fault}: ${names.length} checks fail: ${names.join(" | ")}`);
      expect(names).toContain(changeCatches[fault]);
    });
  }
});
