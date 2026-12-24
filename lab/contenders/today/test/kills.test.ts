/**
 * T2, deeper than the suite's C4. The suite kills at storage calls 1 to 4. One step here makes six writes, and what its
 * events feed makes more, so this kills at every committed write until no operation reaches the next one, and at
 * statements inside those writes too. Each sweep starts again after the kill and sends the same input again.
 */
import { describe, expect, it } from "vitest";

import { sweep } from "../../../conformance/suite.ts";
import { type Grain, stats } from "../host/disk.ts";
import { driver } from "./adapter.ts";

const at = async (grain: Grain, call: number, seeds: number) => {
  stats.fired = 0;
  const failures = await sweep(driver(grain), seeds, 40, (_, ops) => ({
    name: `a kill at ${grain} ${call} of every operation`,
    plan: { killInside: new Map(ops.map((_op, i) => [i, call] as const)) },
  }));
  return { failures, fired: stats.fired };
};

describe("T2 a kill at every storage call, then the same input again, is the same run", () => {
  it.each(Array.from({ length: 34 }, (_, i) => i + 1))("committed write %i", async (call) => {
    const { failures, fired } = await at("commit", call, call <= 14 ? 4 : 2);
    expect(failures).toEqual([]);
    expect(fired).toBeGreaterThan(0);
  });
  it("no operation drawn makes a committed write 40", async () => {
    expect(await at("commit", 40, 2)).toEqual({ failures: [], fired: 0 });
  });
  it.each([1, 5, 9, 13, 17, 21, 25, 29, 33, 37, 41, 45, 49, 53, 57, 61, 65, 69, 73, 77, 100, 150, 200, 300])(
    "statement %i",
    async (call) => {
      const { failures, fired } = await at("statement", call, 2);
      expect(failures).toEqual([]);
      expect(fired).toBeGreaterThan(0);
    },
  );
});
