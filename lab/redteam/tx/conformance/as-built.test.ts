/** The builder's own Watch loop and Brief in the same suite, unchanged. */
import { describe, expect, it } from "vitest";
import { sweep } from "../../../conformance/suite.ts";
import { make } from "./driver.ts";

const everyKill = (call: number) => (_: number, ops: ReadonlyArray<unknown>) => ({
  name: `a kill at storage call ${call} of every operation`,
  plan: { killInside: new Map(ops.map((_op, at) => [at, call] as const)) },
});

const afterEvery = (_: number, ops: ReadonlyArray<unknown>) => ({
  name: "a kill after every operation",
  plan: { killAfter: new Set(ops.map((_op, at) => at)) },
});

describe("the builder's own programs, unchanged", () => {
  it("Watch's own loop: C1, C2 and C4 hold", async () => {
    const built = make("tx-watch", { builtWatch: true });
    expect(await sweep(built, 25, 40, () => ({ name: "no kill", plan: {} }))).toEqual([]);
    expect(await sweep(built, 25, 40, afterEvery)).toEqual([]);
    expect(await sweep(built, 25, 40, everyKill(1))).toEqual([]);
  }, 120_000);

  it("DIFFERS: Brief parts from the reference, in two ways of its own, and in the same way with and without kills", async () => {
    const built = make("tx-brief", { builtBrief: true });
    const c1 = await sweep(built, 25, 40, () => ({ name: "no kill", plan: {} }));
    const c2 = await sweep(built, 25, 40, afterEvery);
    const what = (failure: string) => failure.replace(/, .*?: brief event/, ": brief event");
    // Every parting is Brief's.
    expect(c1.filter((each) => !/: brief event/.test(each))).toEqual([]);
    expect(c2.map(what)).toEqual(c1.map(what));
    const repeated = c1.filter((each) => /wanted {"tag":"repeated".*got {"tag":"unmatched"/.test(each));
    const forgot = c1.filter((each) => /wanted {"tag":"matched"/.test(each));
    console.log("Brief says `unmatched` again:", repeated.map((each) => each.split(",")[0]).join(", "));
    console.log("Brief forgot the full list after a search:", forgot.map((each) => each.split(",")[0]).join(", "));
    expect(repeated.length + forgot.length).toBe(c1.length);
  }, 120_000);
});
