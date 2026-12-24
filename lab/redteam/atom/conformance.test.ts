// The shared black-box suite against the prototype. `SHOW=1` also runs it with Brief as its builder left it.
import { expect, it } from "vitest";
import { conformance, sweep } from "../../conformance/suite.ts";
import { kills, make } from "./driver.ts";

conformance(make({ brief: "full list" }), { seeds: Number(process.env["SEEDS"] ?? 25) });

it("BREAKS conformance C1 with Brief as built: a search replaces the full list (seeds that part)", async () => {
  const failures = await sweep(make({ brief: "as built" }), 25, 40, () => ({ name: "no kill", plan: {} }));
  if (process.env["SHOW"] !== undefined) return expect(failures).toEqual([]);
  expect(failures.map((failure) => Number(/^seed (\d+)/.exec(failure)![1]))).toEqual([1, 3, 5, 6, 8, 10, 12, 17, 20, 21, 22]);
});

it("the adapter lets the suite see a fault: no ids fails C3, a lost record fails C2, and armed kills really fire", async () => {
  const twice = await sweep(make({ brief: "full list", fault: "no ids" }), 4, 40, (_, ops) => ({
    name: "repeats",
    plan: { repeat: new Map(ops.map((_op, at) => [at, 2] as const)) },
  }));
  const lost = await sweep(make({ brief: "full list", fault: "forget the last record" }), 4, 40, (_, ops) => ({
    name: "kills",
    plan: { killAfter: new Set(ops.map((_op, at) => at)) },
  }));
  expect([twice.length, lost.length]).toEqual([4, 4]);
  const before = kills.fired;
  await sweep(make({ brief: "full list" }), 2, 40, (_, ops) => ({
    name: "kill at call 1",
    plan: { killInside: new Map(ops.map((_op, at) => [at, 1] as const)) },
  }));
  // A step's first storage call is its one write, so every one of the 80 operations is killed right there.
  expect(kills.fired - before).toBe(80);
});
