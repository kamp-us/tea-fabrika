/**
 * The second fold (`../candidate2/Fold2.ts`) against candidate 2's own tests and against the attack that broke the
 * first (`../w-attack/`). Every page here is built on the first fold's module, swapped for the second by the test
 * runner, so no page was changed to pass.
 */
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../candidate2/Fold.ts", async () => await import("../candidate2/Fold2.ts"));

const { folder, open } = await import("./kit.ts");
const { fault, Probe, probeLayer } = await import("../w-attack/probe.ts");
const { Bag, bagLayer, Big, bigLayer } = await import("../w-attack/probe2.ts");
// Candidate 2's own 18 tests, on the second fold.
await import("./candidate2.test.ts");
await import("./guards.test.ts");

afterEach(() => {
  fault.die = false;
});
type Told = { name: string; away: boolean; before: string; after: string };
const last = async (p: { read: (o: string) => Promise<any> }) =>
  ((await p.read("told")) as Array<Told>).at(-1)!;

describe("a fold added to a record that already has data (`../w-replace/library.test.ts`)", () => {
  it("is not fresh, so `find` answers from the list and finds the note before any new step. The first fold answered `[]`", async () => {
    const { Notes, notesLayer } = await import("../candidate2/pages.ts");
    const dir = folder();
    let p = await open(dir, Notes, notesLayer(["undo", "audit"]));
    await p.ask("save", { text: "buy milk" });
    await p.kill();
    p = await open(dir, Notes, notesLayer(["undo", "audit", "search"]));
    const find = (word: string) => p.run((p.p.view as any)("read:find", { word })) as Promise<any>;
    const first = await find("milk");
    await p.ask("save", { text: "more" });
    expect({ first, afterAStep: await find("milk") }).toEqual({ first: [1], afterAStep: [1] });
    await p.kill();
  });
});

describe("the attack's breaks, on the second fold", () => {
  it("F1: a removed key is not `away`", async () => {
    const p = await open(folder(), Probe, probeLayer);
    await p.ask("put", { key: "a", value: 1 });
    await p.ask("put", { key: "b", value: 2 });
    await p.ask("drop", { key: "a" });
    expect((await last(p)).away).toBe(false);
    await p.kill();
  });
  it("F2: a state whose saved form is not its type. Both sides are TYPED (the numbers 3 and 5, where the attacker's mend gives the saved texts), and `away` is false", async () => {
    const p = await open(folder(), Probe, probeLayer);
    await p.ask("tick", { n: 3 });
    await p.ask("tick", { n: 5 });
    const told = await last(p);
    expect([JSON.parse(told.before).when, JSON.parse(told.after).when, told.away]).toEqual([
      3,
      5,
      false,
    ]);
    await p.kill();
  });
  it("F4: a fold that throws is behind and NOT fresh. The next good step clears `behind`. The value is still wrong, since this fold does not rebuild when told `away`", async () => {
    const p = await open(folder(), Probe, probeLayer);
    await p.ask("add", { n: 1 });
    fault.die = true;
    await p.ask("add", { n: 10 });
    expect([await p.read("sum"), await p.read("sumBehind"), await p.read("sumFresh")]).toEqual([
      1,
      true,
      false,
    ]);
    // `told` is another fold and did not throw: it is not told `away`.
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
  it("F9 and F9b: a fold over a BigInt state and over a Set state counts its steps and stops nothing", async () => {
    for (const [program, layer] of [
      [Big, bigLayer],
      [Bag, bagLayer],
    ] as const) {
      const p = await open(folder(), program, layer);
      expect(await p.how("noop")).toContain("Success");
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
