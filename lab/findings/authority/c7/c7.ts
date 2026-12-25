/**
 * C7 for every model, one test each: two processes that show the same notes must undo and redo differently, also after
 * a reopen. The histories are the suite's own `twins`. Three plans are the suite's. The fourth is this study's: a kill at
 * each of the first storage calls of the undo or redo itself, then the same input again.
 */
import { describe, expect, it, vi } from "vitest";

// The reading study's adapter lives in a test file that starts the whole suite when it is loaded. Here it must not.
vi.mock("../../../conformance/suite.ts", async (load) => ({
  ...(await load<object>()),
  conformance: () => undefined,
}));

import type { Driver } from "../../../conformance/driver.ts";
import { type Plan, run } from "../../../conformance/run.ts";
import { twins } from "../../../conformance/suite.ts";
import { drivers } from "./drivers.ts";

vi.setConfig({ testTimeout: 600_000 });

export const c7 = async (driver: Driver) => {
  const failures: Array<string> = [];
  let runs = 0;
  for (const [name, { ops, reopen }] of Object.entries(twins)) {
    const plans: Array<readonly [string, Plan]> = [
      ["no kill", {}],
      ["a reopen before the undo", { killAfter: new Set([reopen]) }],
      ["a kill after every operation", { killAfter: new Set(ops.map((_op, at) => at)) }],
    ];
    const moves = ops.flatMap((op, at) => (op.tag === "undo" || op.tag === "redo" ? [at] : []));
    if (driver.can.killAtStorageCall && moves.length > 0)
      for (const call of [1, 2, 3, 4, 5, 6, 8, 12, 20])
        plans.push([
          `reopen, then a kill at storage call ${call} of each undo and redo`,
          {
            killAfter: new Set([reopen]),
            killInside: new Map(moves.map((at) => [at, call] as const)),
          },
        ]);
    for (const [plan, drawn] of plans) {
      runs += 1;
      const outcome = await run(driver, ops, drawn);
      if (!outcome.ok) failures.push(`${name}, ${plan}: ${outcome.parted}`);
    }
  }
  return { failures, runs };
};

/** One test for each named model, so that the test files can run side by side. */
export const suite = (...names: ReadonlyArray<string>) =>
  describe("C7", () => {
    for (const name of names)
      it.skipIf(drivers[name] === undefined)(name, async () => {
        const { failures, runs } = await c7(await drivers[name]!());
        console.log(
          `C7 ${name}: ${runs - failures.length} of ${runs} runs agree with the reference`,
        );
        expect(failures).toEqual([]);
      });
  });
