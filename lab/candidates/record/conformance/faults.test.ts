/** Can the suite fail through this adapter, and do its kills really fall? */
import { expect, it } from "vitest";
import { sweep } from "../../../conformance/suite.ts";
import { make } from "./adapter.ts";

const after = (_: number, ops: ReadonlyArray<unknown>) => ({ name: "a kill after every operation", plan: { killAfter: new Set(ops.map((_op, at) => at)) } });
it("the suite sees a missing message id, and a store that lies", async () => {
  const twice = (_: number, ops: ReadonlyArray<unknown>) => ({ name: "twice", plan: { repeat: new Map(ops.map((_op, at) => [at, 2] as const)) } });
  expect((await sweep(make(), 4, 40, twice)).length).toBe(0);
  expect((await sweep(make({ fault: "no message ids" }), 4, 40, twice)).length).toBe(4);
  // A lost record is refused at the next step of that copy, or missed after a stop: either way the run parts or throws.
  const lied = await sweep(make({ fault: "a store that says kept and is not" }), 1, 20, after).catch((error: unknown) => [String(error)]);
  expect(lied.length).toBeGreaterThan(0);
  console.log(`a store that lies: ${lied[0]?.split("\n")[0]}`);
}, 60_000);
it.each(["before", "after"] as const)("armed kills fall inside storage calls (%s)", async (side) => {
  const fell: Array<number> = [];
  for (const call of [1, 2, 3, 4, 6, 8]) {
    let fired = 0;
    const failures = await sweep(make({ side, fired: () => void fired++ }), 3, 40, (_, ops) => ({ name: `call ${call}`, plan: { killInside: new Map(ops.map((_op, at) => [at, call] as const)) } }));
    expect(failures).toEqual([]);
    fell.push(fired);
  }
  console.log(`${side}: of 120 operations each, kills that fell at call 1, 2, 3, 4, 6, 8: ${fell.join(", ")}`);
  expect(fell[0]).toBe(120);
}, 60_000);
