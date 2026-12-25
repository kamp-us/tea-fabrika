import { afterEach, describe, expect, it } from "vitest";

import { clock, fault, inventory } from "../inventory.ts";
import { ended, folder, said, start, until } from "./kit.ts";

afterEach(() => {
  for (const fire of clock.fire.values()) fire();
  clock.fire.clear();
  clock.runs.length = 0;
  fault.ships = 1;
});

describe("inventory on the rival", () => {
  it("plain use: receive, reserve, release, ship, stock(item), the low-stock list, events", async () => {
    const dir = folder();
    const machine = inventory();
    const p = await start(dir, machine);
    expect(await p.ask("receive", { item: "bolt", count: 10 })).toBe(10);
    expect(await p.out("low")).toEqual([]);
    expect(await p.ask("reserve", { item: "bolt", count: 4 })).toBe(1);
    expect(await p.ask("reserve", { item: "bolt", count: 4 })).toBe(2);
    expect(await p.out("stock", "bolt")).toEqual({ count: 10, held: 8, free: 2 });
    expect(await p.out("low")).toEqual(["bolt"]);
    expect(await p.ask("release", { id: 2 })).toBe(true);
    expect(await p.out("low")).toEqual([]);
    expect(await p.ask("ship", { id: 1 })).toBe(6);
    expect(await p.out("stock", "bolt")).toEqual({ count: 6, held: 0, free: 6 });
    expect(await p.out("stock", "nut")).toEqual({ count: 0, held: 0, free: 0 });
    expect(said(dir, "p")).toEqual([
      { reserved: { id: 1, item: "bolt", count: 4 } },
      { reserved: { id: 2, item: "bolt", count: 4 } },
      { shipped: { id: 1, item: "bolt", count: 4 } },
    ]);
    await p.kill();
  });

  it("failures: short, a hold that is not there, and the rule, each typed and nothing kept", async () => {
    const p = await start(folder(), inventory());
    await p.ask("receive", { item: "bolt", count: 5 });
    expect(await p.how("reserve", { item: "bolt", count: 6 })).toContain('"_tag":"Short"');
    expect(ended(await p.how("ship", { id: 7 }))).toBe("NoHold");
    expect(ended(await p.how("receive", { item: "bolt", count: 0 }))).toBe("BadCount");
    await p.ask("reserve", { item: "bolt", count: 5 });
    fault.ships = 2;
    expect(ended(await p.how("ship", { id: 1 }))).toBe("Negative");
    expect(await p.out("stock", "bolt")).toEqual({ count: 5, held: 5, free: 0 });
    fault.ships = 1;
    expect(await p.ask("ship", { id: 1 })).toBe(0);
    await p.kill();
  });

  it("the same message id sent twice counts once, also across a reopen", async () => {
    const dir = folder();
    let p = await start(dir, inventory());
    expect(await p.ask("receive", { item: "bolt", count: 5 }, "m1")).toBe(5);
    expect(await p.ask("receive", { item: "bolt", count: 5 }, "m1")).toBe(5);
    await p.kill();
    p = await start(dir, inventory());
    expect(await p.ask("receive", { item: "bolt", count: 5 }, "m1")).toBe(5);
    expect(await p.out("stock", "bolt")).toMatchObject({ count: 5 });
    await p.kill();
  });

  it("a reservation runs out when the timer answers, also when the program was closed and opened in between; a shipped one does not", async () => {
    const dir = folder();
    let p = await start(dir, inventory());
    await p.ask("receive", { item: "bolt", count: 5 });
    await p.ask("reserve", { item: "bolt", count: 2 });
    await p.ask("reserve", { item: "bolt", count: 1 });
    await until(async () => clock.fire.has(1), 3000);
    await p.ask("ship", { id: 2 });
    await p.kill();
    clock.fire.clear();
    p = await start(dir, inventory());
    // The open program runs the unanswered timer again.
    await until(async () => clock.fire.has(1), 3000);
    expect(await p.out("stock", "bolt")).toEqual({ count: 4, held: 2, free: 2 });
    clock.fire.get(1)!();
    await until(async () => (await p.out("stock", "bolt")).held === 0, 3000);
    expect(await p.out("stock", "bolt")).toEqual({ count: 4, held: 0, free: 4 });
    expect(said(dir, "p").at(-1)).toEqual({ expired: { id: 1 } });
    await until(async () => clock.fire.has(2), 3000);
    clock.fire.get(2)!();
    expect((await p.model()).holds.map((hold: any) => hold.status)).toEqual(["expired", "shipped"]);
    await p.kill();
  });

  it("STUMBLE. Two timers do not run side by side: outside work of one name is a queue, and the page has no way to ask for `concurrent`. The second reservation's clock starts when the first has run out", async () => {
    const p = await start(folder(), inventory());
    await p.ask("receive", { item: "bolt", count: 5 });
    await p.ask("reserve", { item: "bolt", count: 2 });
    await p.ask("reserve", { item: "bolt", count: 1 });
    await until(async () => clock.fire.has(1), 3000);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(clock.runs).toEqual([1]);
    clock.fire.get(1)!();
    await until(async () => clock.fire.has(2), 3000);
    expect(clock.runs).toEqual([1, 2]);
    await p.kill();
  });

  it("Undo of a receive by a held button; a reserve cannot be taken back, since it asked for the timer", async () => {
    const p = await start(folder(), inventory());
    await p.ask("receive", { item: "bolt", count: 5 });
    const button = await p.out("nextUndo");
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.out("stock", "bolt")).toMatchObject({ count: 0 });
    await p.ask("receive", { item: "bolt", count: 5 });
    await p.ask("reserve", { item: "bolt", count: 5 });
    expect(await p.out("nextUndo")).toEqual({ _tag: "Blocked", of: "reserve", reason: "asked" });
    await p.kill();
  });

  it("STUMBLE. With Undo over `items` alone, Undo takes back a receive under a reservation: free is -5, and the rule never ran, since it is a wrapper around my inputs and Undo's input is not mine", async () => {
    const p = await start(folder(), inventory(["items"]));
    await p.ask("receive", { item: "bolt", count: 5 });
    const button = await p.out("nextUndo");
    await p.ask("reserve", { item: "bolt", count: 5 });
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.out("stock", "bolt")).toEqual({ count: 0, held: 5, free: -5 });
    await p.kill();
  });
});
