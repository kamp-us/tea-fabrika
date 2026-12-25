/** The three judged things for the changed rival version: the unchanged client, and the tester's checks. */
import { describe, expect, it } from "vitest";

import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { open as before } from "../../rival/open.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

describe("maintainer2 rival: the unchanged client across the change", () => {
  for (const n of [0, 1, 5, 10, 15, 20, 25, 30, 35, script.length])
    it(`change at move ${n}`, async () => {
      expect((await playAcross(before, after, n)).first).toBeNull();
    });
});
changeChecks("maintainer2 rival", before, after);
startChecks("maintainer2 rival", after);
