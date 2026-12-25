/** The maintainer's run: the unchanged client across the swap, the tester's change checks, the starting checks. */
import { expect, test } from "vitest";

import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { open as before } from "../../rival/open.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

test("the unchanged client works across the swap at every move", async () => {
  for (let n = 0; n <= script.length; n++) {
    expect((await playAcross(before, after, n)).first, `at ${n}`).toBe(null);
  }
});
changeChecks("rival, maintainer 2", before, after);
startChecks("rival, maintainer 2", after);
