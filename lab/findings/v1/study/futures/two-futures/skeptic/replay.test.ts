/**
 * The replay and the control's score. Run from `lab/`:
 * `npx vitest run findings/v1/study/futures/two-futures/skeptic/`. It prints each move and the answers.
 * The test kit needs Vitest, so the replay is a test.
 */
import { describe, expect, it } from "vitest";

import { play } from "./play.ts";

describe("the control: a plain copy and a diff", () => {
  it("the input: option (a) loses cy's edits, option (b) does the pin again, the recorder sees real work", async () => {
    const result = await play();
    console.log(
      ["== the input ==", ...result.log, `by hand, option (b): ${result.byHand}`].join("\n"),
    );
    expect(result.pinnedInA).toEqual(["2:call the plumber (pinned)", "1:buy milk"]);
    // (a) Cy's two edits are gone: note 3 is missing and note 1 is still active.
    expect(result.optionA).toEqual(["2:call the plumber (pinned)", "1:buy milk"]);
    // (b) Right in the end, but the pin was sent a second time by a person.
    expect(result.optionB).toEqual(["2:call the plumber (pinned)", "3:water the plants"]);
    // A copy that runs B's code sends real work: one request, where the right count is 0.
    expect(result.recorder).toEqual({ afterPreviewB: 1, afterAdopt: 1, end: 1 });
    expect(result.leftOfB).toBe(0);
    expect(result.byHand).toBe(10);
  }, 60_000);

  it("the smallest wrong case: one more save in copy A, and the pin done again lands on cy's note with no warning", async () => {
    const result = await play({ collide: true });
    console.log(["== the smallest wrong case ==", ...result.log].join("\n"));
    expect(result.pinnedInA[0]).toBe("3:fix the bike (pinned)");
    expect(result.optionB[0]).toBe("3:water the plants (pinned)");
    expect(result.redo).not.toMatch(/Missing|Fail/);
  }, 60_000);

  it("the pinned note was archived meanwhile: the pin done again is taken with no warning and shows nowhere", async () => {
    const result = await play({ archived: true });
    console.log(["== cy archives note 2, not note 1 ==", ...result.log].join("\n"));
    expect(result.redo).toMatch(/Success/);
    expect(result.optionB).toEqual(["1:buy milk", "3:water the plants"]);
  }, 60_000);
});
