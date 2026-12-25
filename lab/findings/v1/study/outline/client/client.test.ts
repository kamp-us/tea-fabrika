import { describe, expect, it } from "vitest";

import { mine, mineWith } from "./mine.ts";
import { play, playAcross, report } from "./run.ts";
import { script } from "./script.ts";

describe("the outline client", () => {
  it("is a day of 25 to 40 moves with reopens, resends and a race", () => {
    const count = (kind: string) => script.filter((move) => move.do === kind).length;
    expect(script.length).toBe(40);
    expect(count("reopen")).toBeGreaterThanOrEqual(3);
    expect(count("resend")).toBeGreaterThanOrEqual(5);
    expect(count("race")).toBe(1);
  });

  it("passes on mine", async () => {
    const outcome = await play(mine);
    expect(report(outcome)).toBe("");
    expect(outcome.first).toBe(null);
    expect(outcome.steps.length).toBe(script.length);
  });

  it("passes across a change of program at every move", async () => {
    for (let at = 0; at <= script.length; at++) {
      const outcome = await playAcross(mine, mine, at);
      expect(`${at}: ${report(outcome)}`).toBe(`${at}: `);
    }
  });

  it("catches a program that uses an id twice, at move 31 (Mina adds the map after the remove)", async () => {
    expect((await play(mineWith("reuses ids"))).first).toBe(31);
  });

  it("catches a program that forgets its replies on reopen, at move 9 (Mina resends her add)", async () => {
    expect((await play(mineWith("forgets replies on reopen"))).first).toBe(9);
  });

  it("catches a program that announces a move to the same place, at move 23 (the events of the morning)", async () => {
    expect((await play(mineWith("announces a move to the same place"))).first).toBe(23);
  });
});
