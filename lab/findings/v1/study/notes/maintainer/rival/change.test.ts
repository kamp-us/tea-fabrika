/** Runs the unchanged client across the change, the tester's change checks, and the starting checks. */
import { describe, expect, it } from "vitest";

import { open as before } from "../../rival/open.ts";
import { playAcross } from "../../client/run.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

describe("the unchanged client across the change, the rival", () => {
  for (const n of [0, 1, 3, 5, 8, 13, 21, 28])
    it(`swap after step ${n}`, async () => {
      expect((await playAcross(before, after, n)).first).toBe(null);
    });
});

changeChecks("rival", before, after);
startChecks("rival", after);
