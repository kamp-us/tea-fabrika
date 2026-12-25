/** The unchanged client across the switch at every point of its script, then the tester's checks, and one more of mine. */
import { expect, it } from "vitest";

import { folder } from "../../../../test/kit.ts";
import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { open as before } from "../../rival/open.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

for (let n = 0; n <= script.length; n++)
  it(`the unchanged client, switched after ${n} moves`, async () => {
    const { firstDiff, rows } = await playAcross(before, after, n);
    expect(rows.filter((row) => !row.same)).toEqual([]);
    expect(firstDiff).toBeNull();
  });

startChecks("rival: the starting behavior", after);
changeChecks("rival: the change", before, after);

it("not in the tester's checks: a build that is waiting again is still held, so only its holder closes it", async () => {
  const app = await after(folder());
  await app.send("1", "ask", { build: "a", who: "ann" });
  await app.send("2", "result", { build: "a", outcome: "failed" });
  await app.send("3", "take", { build: "a", who: "bob" });
  await app.send("4", "again", { build: "a", who: "cy" });
  expect(await app.send("5", "close", { build: "a", who: "cy" })).toEqual({
    failed: { tag: "NotYours", data: { by: "bob" } },
  });
  expect(await app.send("6", "close", { build: "a", who: "bob" })).toEqual({ ok: { build: "a" } });
  await app.close();
});
