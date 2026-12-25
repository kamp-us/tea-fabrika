import { describe, expect, it } from "vitest";

import { make, mine } from "./mine.ts";
import { play, playAcross } from "./run.ts";
import { script } from "./script.ts";

describe("the reservations client", () => {
  it("has 25 to 40 moves, three reopens and five resends", () => {
    expect(script.length).toBe(40);
    expect(script.filter((m) => m.do === "reopen").length).toBeGreaterThanOrEqual(3);
    expect(script.filter((m) => m.do === "resend").length).toBeGreaterThanOrEqual(5);
  });

  it("passes on mine", async () => {
    const out = await play(mine);
    expect(out.first).toBeNull();
    expect(out.steps.length).toBe(script.length);
  });

  it("passes across a change of program at every move", async () => {
    for (let n = 0; n <= script.length; n++) {
      const out = await playAcross(mine, mine, n);
      expect(out.first, `at ${n}`).toBeNull();
    }
  });

  it("a program that does not keep the reply of a failed input fails at move 20", async () => {
    expect((await play(make("forgets-failed"))).first?.at).toBe(20);
  });

  it("a program that announces a claim again fails at move 8", async () => {
    expect((await play(make("announces-again"))).first?.at).toBe(8);
  });

  it("a program that loses its announcements over a reopen fails at move 12", async () => {
    expect((await play(make("loses-events"))).first?.at).toBe(12);
  });
});
