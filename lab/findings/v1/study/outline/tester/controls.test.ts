/**
 * The controls. The good versions pass every check. Each wrong version, with ONE planted fault, fails at least
 * the checks named for it here. `catches` is the proof that the checks can fail.
 */
import { describe, expect, it } from "vitest";

import type { Open } from "../../port.ts";
import { changeCases, changeChecks, startCases, startChecks } from "./checks.ts";
import { open as good } from "./good.ts";
import { open as goodChanged } from "./goodChanged.ts";
import { changed as wrongChanged, start as wrongStart } from "./wrong.ts";

startChecks("the known-good control", good);
changeChecks("the known-good control, then the known-good changed one", good, goodChanged);

/** The names of the checks that fail. */
const failing = async (
  cases: ReadonlyArray<{ name: string; run: () => Promise<void> }>,
): Promise<string[]> => {
  const names: string[] = [];
  for (const each of cases) {
    try {
      await each.run();
    } catch {
      names.push(each.name);
    }
  }
  return names;
};
const failingStart = (open: Open): Promise<string[]> =>
  failing(startCases.map((each) => ({ name: each.name, run: () => each.run(open) })));
const failingChange = (before: Open, after: Open): Promise<string[]> =>
  failing(changeCases.map((each) => ({ name: each.name, run: () => each.run(before, after) })));

/** Which check must catch which planted fault. More checks may catch it: the test prints them all. */
const startCatches: Record<string, string> = {
  replayRunsAgain: "replay: an add sent again gives the first reply and adds nothing",
  reopenLosesEvents: "reopen: items, places, order and the announcements survive",
  raceTwoWinners: "the loop race at the same moment: one ok, one Cycle, no loop, also after reopen",
  failedAddBurnsId: "a failed input changes nothing and announces nothing",
  sameMoveAnnounces:
    "move: to the place the item already has is ok, changes nothing and announces nothing",
  reopenReusesIds: "reopen: the next id survives, also after a remove of the newest item",
};
const changeCatches: Record<string, string> = {
  restoreAnnouncedTwice:
    "restored is announced once for each restore that worked, with the ids rising",
  restoreAlwaysTop:
    "restore: the branch comes back with the same ids, texts and order, at the place it had",
  restoreKeepsListed:
    "removed: the ids that can be restored now, oldest remove first, and an item leaves when restored",
  replayRunsAgain: "the same message id gives its first reply across the change, and after reopen",
};

describe("the wrong controls: each planted fault is caught", () => {
  it("names a check for every wrong control", () => {
    expect(Object.keys(startCatches).sort()).toEqual(Object.keys(wrongStart).sort());
    expect(Object.keys(changeCatches).sort()).toEqual(Object.keys(wrongChanged).sort());
  });

  for (const [fault, check] of Object.entries(startCatches)) {
    it(`start fault ${fault} is caught by: ${check}`, async () => {
      const caught = await failingStart(wrongStart[fault] as Open);
      console.log(`start fault ${fault}: ${caught.length} checks fail\n  ${caught.join("\n  ")}`);
      expect(caught).toContain(check);
    });
  }

  for (const [fault, check] of Object.entries(changeCatches)) {
    it(`change fault ${fault} is caught by: ${check}`, async () => {
      const caught = await failingChange(good, wrongChanged[fault] as Open);
      console.log(`change fault ${fault}: ${caught.length} checks fail\n  ${caught.join("\n  ")}`);
      expect(caught).toContain(check);
    });
  }

  it("the good controls fail no check when run the same way", async () => {
    expect(await failingStart(good)).toEqual([]);
    expect(await failingStart(goodChanged)).toEqual([]);
    expect(await failingChange(good, goodChanged)).toEqual([]);
  });
});
