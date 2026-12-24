/**
 * T2, deeper than the suite's C4. The suite kills at storage calls 1 to 4. One step here is more than four, and what its
 * event feeds is more again, so this kills at every committed write until the operation needs no more of them, and at
 * the statements inside those writes too.
 */
import { describe, expect, it } from "vitest";

import { sweep } from "../../../conformance/suite.ts";
import { driver } from "./adapter.ts";

const at = (grain: "commit" | "statement", call: number, seeds: number) =>
  sweep(driver(grain), seeds, 40, (_, ops) => ({
    name: `a kill at ${grain} ${call} of every operation`,
    plan: { killInside: new Map(ops.map((_op, i) => [i, call] as const)) },
  }));

describe("T2 a kill at every storage call, then the same input again, is the same run", () => {
  it.each(Array.from({ length: 14 }, (_, i) => i + 1))("committed write %i", async (call) => {
    expect(await at("commit", call, 4)).toEqual([]);
  });
  it.each(Array.from({ length: 20 }, (_, i) => 1 + i * 4))("statement %i", async (call) => {
    expect(await at("statement", call, 2)).toEqual([]);
  });
});
