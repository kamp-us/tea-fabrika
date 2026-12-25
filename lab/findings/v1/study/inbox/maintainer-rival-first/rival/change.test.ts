/** The unchanged client across the change, then the tester's checks, on the rival's version. */
import * as fs from "node:fs";

import { describe, expect, it } from "vitest";

import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
import { open as before } from "../../rival/open.ts";
import { changeChecks, startChecks } from "../../tester/checks.ts";
import { open as after } from "./open.ts";

describe("the unchanged client plays across the change, at every point of its script", () => {
  for (let at = 0; at <= script.length; at++)
    it(`the change comes after move ${at}`, async () => {
      const { dir, rows } = await playAcross(before, after, at);
      fs.rmSync(dir, { recursive: true, force: true });
      expect(rows).toHaveLength(script.length);
      expect(rows.filter((row) => !row.same)).toEqual([]);
    });
});

startChecks("rival, changed: the starting behavior", after);
changeChecks("rival, then rival changed: the withheld change", before, after);
