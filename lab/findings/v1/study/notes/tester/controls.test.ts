/** Controls: the good versions pass every check, and each planted fault is caught by the check named here. */
import { describe, expect, it } from "vitest";

import type { Open } from "../../port.ts";
import { type Check, changeChecks, changeList, startChecks, startList } from "./checks.ts";
import { open as good } from "./good.ts";
import { open as goodChanged } from "./goodChanged.ts";
import * as wrong from "./wrong.ts";

startChecks("good", good);
changeChecks("good then goodChanged", good, goodChanged);

const failing = async (list: Check[]): Promise<string[]> => {
  const names: string[] = [];
  for (const check of list) {
    try {
      await check.run();
    } catch {
      names.push(check.name);
    }
  }
  return names;
};

/** Each fault, and the start of the name of one check that must catch it. */
const startFaults: [string, Open, string][] = [
  [
    "a replayed message id saves a second note",
    wrong.replaySavesAgain,
    "replay: the same message id",
  ],
  ["reopen loses what Brief knows", wrong.reopenLosesBrief, "reopen: notes, what Brief knows"],
  ["Brief connected late misses the earlier notes", wrong.lateConnectMisses, "connect late"],
  ["a search adds an announcement", wrong.searchAnnounces, "search leaves no trace"],
];

describe("controls: every planted fault is caught", () => {
  for (const [fault, open, catcher] of startFaults) {
    it(`${fault}: caught by "${catcher}"`, async () => {
      const names = await failing(startList(open));
      expect(names.some((n) => n.startsWith(catcher))).toBe(true);
    });
  }
  it('after the swap the retried m2 makes a third note: caught by "change: the lost reply of m2"', async () => {
    const names = await failing(changeList(good, wrong.swapDropsReplies));
    expect(names.some((n) => n.startsWith("change: the lost reply of m2"))).toBe(true);
  });
});
