/** Round 3: recovery after a fold stopped the process, and the same attacks against the mended copy `FoldFixed.ts`. */
import { afterEach, describe, expect, it } from "vitest";

import { folder, open } from "../test/kit.ts";
import { fault, Probe, probeFixed } from "./probe.ts";
import { Bag, bagFixed, Big, bigFixed, bigLayer } from "./probe2.ts";

afterEach(() => {
  fault.die = false;
});
type Told = { name: string; away: boolean; before: string; after: string };
const last = async (p: { read: (o: string) => Promise<any> }) =>
  ((await p.read("told")) as Array<Told>).at(-1)!;

describe("recovery", () => {
  it("F9 recovery: a process that the fold stopped opens again and stops again, with the same code", async () => {
    const dir = folder();
    let p = await open(dir, Big, bigLayer);
    expect(await p.how("noop")).toContain("Stopped");
    await p.kill();
    p = await open(dir, Big, bigLayer);
    expect(await p.tryRead("size")).toBe(0);
    expect(await p.how("add", { n: 1 })).toContain("Stopped");
    await p.kill();
  });
});

describe("the mended copy", () => {
  it("F1 mended: a removed key is not `away`", async () => {
    const p = await open(folder(), Probe, probeFixed);
    await p.ask("put", { key: "a", value: 1 });
    await p.ask("put", { key: "b", value: 2 });
    await p.ask("drop", { key: "a" });
    expect((await last(p)).away).toBe(false);
    await p.kill();
  });
  it("F2 mended: both sides are in saved form and `away` is false", async () => {
    const p = await open(folder(), Probe, probeFixed);
    await p.ask("tick", { n: 3 });
    await p.ask("tick", { n: 5 });
    const told = await last(p);
    expect([JSON.parse(told.before).when, JSON.parse(told.after).when, told.away]).toEqual([
      "3",
      "5",
      false,
    ]);
    await p.kill();
  });
  it("F4 mended in part: `fresh` is false while behind and the next good step is told `away`. The value is still wrong, since this fold does not rebuild", async () => {
    const p = await open(folder(), Probe, probeFixed);
    await p.ask("add", { n: 1 });
    fault.die = true;
    await p.ask("add", { n: 10 });
    expect([await p.read("sum"), await p.read("sumBehind"), await p.read("sumFresh")]).toEqual([
      1,
      true,
      false,
    ]);
    // `told` is another fold and did not throw: it must not be told `away`.
    expect((await last(p)).away).toBe(false);
    fault.die = false;
    await p.ask("add", { n: 100 });
    expect([await p.read("sum"), await p.read("sumBehind"), await p.read("sumFresh")]).toEqual([
      101,
      false,
      true,
    ]);
    await p.kill();
  });
  it("F9 mended: a fold over a BigInt state and over a Set state counts its steps", async () => {
    for (const [program, layer] of [
      [Big, bigFixed],
      [Bag, bagFixed],
    ] as const) {
      const p = await open(folder(), program, layer);
      await p.ask("noop");
      await p.ask("add", { n: 1 });
      await p.ask("add", { n: 2 });
      expect([await p.read("steps"), await p.read("fresh"), await p.read("behind")]).toEqual([
        3,
        true,
        false,
      ]);
      await p.kill();
    }
  });
});
