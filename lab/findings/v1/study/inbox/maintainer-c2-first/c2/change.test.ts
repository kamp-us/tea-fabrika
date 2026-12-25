/** The unchanged client across the switch at every point of its script, then the tester's checks. */
import { expect, it } from "vitest";

import { open as before } from "../../c2/open.ts";
import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

for (let n = 0; n <= script.length; n++)
  it(`the unchanged client, switched after ${n} moves`, async () => {
    const { firstDiff, rows } = await playAcross(before, after, n);
    expect(rows.filter((row) => !row.same)).toEqual([]);
    expect(firstDiff).toBeNull();
  });

startChecks("c2: the starting behavior", after);
changeChecks("c2: the change", before, after);
