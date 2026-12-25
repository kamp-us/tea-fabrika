/** The three things a changed version is judged by. `before` is the author's program, `after` this folder's. */
import { describe, expect, it } from "vitest";

import { open as before } from "../../c2/open.ts";
import { playAcross, report } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

describe("the unchanged client, across the change", () => {
  for (let at = 0; at <= script.length; at++)
    it(`changes the program before move ${at}`, async () => {
      expect(report(await playAcross(before, after, at))).toBe("");
    });
});
changeChecks("candidate 2", before, after);
startChecks("candidate 2, changed", after);
