/** The unchanged client across the change, then the tester's checks, on candidate 2's version. */
import * as fs from "node:fs";

import { describe, expect, it } from "vitest";

import { open as before } from "../../c2/open.ts";
import { playAcross } from "../../client/run.ts";
import { script } from "../../client/script.ts";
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

startChecks("candidate 2, changed: the starting behavior", after);
changeChecks("candidate 2, then candidate 2 changed: the withheld change", before, after);
