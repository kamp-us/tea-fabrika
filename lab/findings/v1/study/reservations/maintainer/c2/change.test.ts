/** The maintainer's run on candidate 2's version: the unchanged client across the change, then the tester's checks. */
import { describe, expect, it } from "vitest";

import { open as before } from "../../c2/open.ts";
import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

describe("c2: the unchanged client across the change", () => {
  it("passes when the program changes at every move", async () => {
    for (let n = 0; n <= script.length; n++) {
      const out = await playAcross(before, after, n);
      expect(out.first, `at ${n}`).toBeNull();
    }
  });
});

changeChecks("c2", before, after);
startChecks("c2 changed", after);
