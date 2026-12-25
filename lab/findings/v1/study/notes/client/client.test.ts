import { expect, test } from "vitest";

import { make, mine } from "./mine.ts";
import { play, playAcross } from "./run.ts";
import { script } from "./script.ts";

test("the script passes on mine", async () => {
  const outcome = await play(mine);
  expect(outcome.first).toBe(null);
  expect(outcome.steps.length).toBe(script.length);
});

test("the script passes across a change of program at every move", async () => {
  for (let n = 0; n <= script.length; n++) {
    expect((await playAcross(mine, mine, n)).first, `at ${n}`).toBe(null);
  }
});

test("the script has what the brief asked for", () => {
  expect(script.length).toBeGreaterThanOrEqual(25);
  expect(script.length).toBeLessThanOrEqual(40);
  expect(script.filter((m) => m.do === "reopen").length).toBeGreaterThanOrEqual(3);
  expect(script.filter((m) => m.do === "resend").length).toBeGreaterThanOrEqual(5);
});

test.each([
  ["resend-runs-again", 7],
  ["search-announces", 4],
  ["late-connect-forgets", 11],
] as const)("the broken copy %s fails at move %i", async (fault, at) => {
  expect((await play(make(fault))).first).toBe(at);
});
