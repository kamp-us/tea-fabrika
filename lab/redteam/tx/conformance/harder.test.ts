/** More seeds, longer runs, and a kill right after the bytes landed as well as right before the call. */
import { describe, expect, it } from "vitest";
import { sweep } from "../../../conformance/suite.ts";
import { make } from "./driver.ts";

const everyKill = (call: number) => (_: number, ops: ReadonlyArray<unknown>) => ({
  name: `a kill at storage call ${call} of every operation`,
  plan: { killInside: new Map(ops.map((_op, at) => [at, call] as const)) },
});

describe("harder than the suite", () => {
  for (const killAfterLanding of [false, true]) {
    it(`C4 with 40 seeds, killed right ${killAfterLanding ? "after the bytes landed" : "before the call"}`, async () => {
      const kills: Record<string, number> = {};
      const onKill = (label: string) => {
        const kind = label.replace(/\/log\/\d+$/, "");
        kills[kind] = (kills[kind] ?? 0) + 1;
      };
      const failures: Array<string> = [];
      for (const call of [1, 2, 3]) failures.push(...(await sweep(make("tx", { killAfterLanding, onKill }), 40, 40, everyKill(call))));
      console.log("kills that fired:", kills);
      expect(failures).toEqual([]);
      expect(Object.values(kills).reduce((a, b) => a + b, 0)).toBeGreaterThan(1000);
    }, 120_000);
  }

  it("C1 with 200 seeds of 80 operations", async () => {
    expect(await sweep(make("tx"), 200, 80, () => ({ name: "no kill", plan: {} }))).toEqual([]);
  }, 120_000);
});
