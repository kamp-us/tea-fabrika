/** The shared black-box suite against the tx prototype, then two harder runs of it. See `driver.ts` for the choices. */
import { describe, expect, it } from "vitest";
import { conformance, sweep } from "../../../conformance/suite.ts";
import { make } from "./driver.ts";

conformance(make("tx"));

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

describe("the builder's own Brief and Watch loop, unchanged", () => {
  const first = (failures: ReadonlyArray<string>) => failures.map((each) => each.replace(/after operation.*?: (?=\w+ (event|said|did))/, ""));
  it("C1, C2 and C4: every parting from the reference", async () => {
    const built = make("tx-as-built", { asBuilt: true });
    const c1 = await sweep(built, 25, 40, () => ({ name: "no kill", plan: {} }));
    const c2 = await sweep(built, 25, 40, (_, ops) => ({ name: "a kill after every operation", plan: { killAfter: new Set(ops.map((_op, at) => at)) } }));
    const c4 = await sweep(built, 25, 40, everyKill(1));
    console.log("C1", c1.length, "C2", c2.length, "C4", c4.length, "\n" + first(c1).join("\n"));
    console.log("C2\n" + first(c2).join("\n") + "\nC4\n" + first(c4).join("\n"));
  }, 120_000);
});
