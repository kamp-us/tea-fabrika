/** The three judges of the change: the unchanged client across it, the tester's change checks, the start checks. */
import { describe, expect, it } from "vitest";

import { open as before } from "../../c2/open.ts";
import { playAcross, report } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

startChecks("c2, changed", after);
changeChecks("c2, before and after the change", before, after);

describe("c2: the unchanged client across the change", () => {
  for (let n = 0; n <= script.length; n++)
    it(`changes over before move ${n}`, async () => {
      const outcome = await playAcross(before, after, n);
      expect(report(outcome)).toBe("");
      expect(outcome.first).toBe(null);
    }, 60_000);
});
