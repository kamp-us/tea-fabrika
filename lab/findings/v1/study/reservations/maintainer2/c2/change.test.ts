/** The three judged things for the changed candidate 2 version: the unchanged client, and the tester's checks. */
import { describe, expect, it } from "vitest";

import { open as before } from "../../c2/open.ts";
import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

describe("maintainer2 c2: the unchanged client across the change", () => {
  for (const n of [0, 1, 5, 10, 15, 20, 25, 30, 35, script.length])
    it(`change at move ${n}`, async () => {
      expect((await playAcross(before, after, n)).first).toBeNull();
    });
});
changeChecks("maintainer2 c2", before, after);
startChecks("maintainer2 c2", after);
