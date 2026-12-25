/** The maintainer's run on the rival's version: the unchanged client across the change, then the tester's checks. */
import { describe, expect, it } from "vitest";

import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { open as before } from "../../rival/open.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

describe("rival: the unchanged client across the change", () => {
  it("passes when the program changes at every move", async () => {
    for (let n = 0; n <= script.length; n++) {
      const out = await playAcross(before, after, n);
      expect(out.first, `at ${n}`).toBeNull();
    }
  });
});

changeChecks("rival", before, after);
startChecks("rival changed", after);
