import { describe, expect, it } from "vitest";

import { make, mine } from "./mine.ts";
import { play, playAcross } from "./run.ts";
import { script } from "./script.ts";

describe("the build inbox client", () => {
  it("has 25 to 40 moves, three reopens or more, five resends or more", () => {
    expect(script.length).toBeGreaterThanOrEqual(25);
    expect(script.length).toBeLessThanOrEqual(40);
    expect(script.filter((move) => move.kind === "reopen").length).toBeGreaterThanOrEqual(3);
    expect(script.filter((move) => move.kind === "resend").length).toBeGreaterThanOrEqual(5);
  });

  it("passes on mine", async () => {
    const outcome = await play(mine);
    expect(outcome.rows.filter((row) => !row.same)).toEqual([]);
    expect(outcome.firstDiff).toBeNull();
    expect(outcome.rows.length).toBe(script.length);
  });

  it("passes across a change of the program at every move", async () => {
    for (let at = 0; at <= script.length; at++) {
      const outcome = await playAcross(mine, mine, at);
      expect(outcome.firstDiff, `cut at ${at}`).toBeNull();
      expect(outcome.rows.length).toBe(script.length);
    }
  });

  // Each broken copy has one planted fault, and the script must stop at the move named here.
  it.each([
    { fault: "sorts-by-locale" as const, move: 4, why: "`waiting` puts web-41 before Web-9" },
    {
      fault: "forgets-replies" as const,
      move: 9,
      why: "the resent ask is answered `Known` after the reopen",
    },
    {
      fault: "snooze-ends-late" as const,
      move: 25,
      why: "a build snoozed until 30 is still hidden at 30",
    },
  ])("a copy that $fault fails first at move $move", async ({ fault, move }) => {
    const outcome = await play(make(fault));
    expect(outcome.firstDiff).toBe(move);
  });

  it("catches a program that forgets replies only after the change, at the resent ask (move 39)", async () => {
    const outcome = await playAcross(mine, make("forgets-replies"), 30);
    expect(outcome.firstDiff).toBe(39);
  });
});
