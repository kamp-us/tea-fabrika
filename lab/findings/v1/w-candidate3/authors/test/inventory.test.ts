import { afterEach, describe, expect, it } from "vitest";

import { folder, open, said, until } from "../../../test/kit.ts";
import { client, ReadFailed } from "../../client.ts";
import { Inventory, inventoryLayer, outside } from "../Inventory.ts";

afterEach(() => Object.assign(outside, { hold: undefined, loses: false }));
const start = async (dir: string) => {
  const p = await open(dir, Inventory, inventoryLayer());
  return {
    ...p,
    /** A read with a payload, typed by the contract. */
    query: client(Inventory, p).query,
  };
};
describe("Inventory", () => {
  it("plain use: receive, reserve, ship, release, the read `stock(item)` and the low-stock fold", async () => {
    const p = await start(folder());
    await p.ask("receive", { item: "bolt", n: 10 });
    expect(await p.read("low")).toEqual([]);
    const hold = await p.ask("reserve", { item: "bolt", n: 8 });
    expect(await p.query("stock", { item: "bolt" })).toEqual({ onHand: 10, held: 8, free: 2 });
    expect(await p.read("low")).toEqual(["bolt"]);
    expect(await p.ask("ship", { id: hold.id })).toEqual({ onHand: 2, held: 0 });
    const second = await p.ask("reserve", { item: "bolt", n: 2 });
    await p.ask("release", { id: second.id });
    expect(await p.query("stock", { item: "bolt" })).toEqual({ onHand: 2, held: 0, free: 2 });
    // Candidate 3: an item nobody received is a typed failure of the read, not zeros.
    const none = await p.query("stock", { item: "nut" }).catch((error: unknown) => error);
    expect(none).toBeInstanceOf(ReadFailed);
    expect((none as ReadFailed<{ readonly _tag: string }>).error).toMatchObject({
      _tag: "NoItem",
      item: "nut",
    });
    await p.kill();
  });

  it("failures: `Short` is typed and keeps nothing. The rule `BelowZero` is declared on the contract and takes the whole step back", async () => {
    const p = await start(folder());
    await p.ask("receive", { item: "bolt", n: 3 });
    expect(await p.how("reserve", { item: "bolt", n: 4 })).toContain(
      `"Short","item":"bolt","free":3`,
    );
    expect(await p.how("ship", { id: 9 })).toContain(`"NoHold"`);
    const hold = await p.ask("reserve", { item: "bolt", n: 2 });
    outside.loses = true;
    expect(await p.how("ship", { id: hold.id })).toContain(`"BelowZero","item":"bolt"`);
    expect(await p.query("stock", { item: "bolt" })).toEqual({ onHand: 3, held: 2, free: 1 });
    outside.loses = false;
    expect(await p.ask("ship", { id: hold.id }, "again")).toEqual({ onHand: 1, held: 0 });
    const middlewares = [...(Inventory.declaration.inputs.requests.get("ship") as any).middlewares];
    expect(middlewares.length).toBe(1);
    await p.kill();
  });

  it("a hold runs out when the timer answers, over a reopen, and says so with an event. Undo of a reserve is blocked", async () => {
    const dir = folder();
    let release = () => {};
    outside.hold = new Promise<void>((resolve) => (release = resolve));
    let p = await start(dir);
    await p.ask("receive", { item: "bolt", n: 5 });
    await p.ask("reserve", { item: "bolt", n: 4 });
    expect(await p.read("nextUndo")).toMatchObject({ _tag: "Blocked" });
    await p.kill();
    p = await start(dir);
    expect(await p.query("stock", { item: "bolt" })).toEqual({ onHand: 5, held: 4, free: 1 });
    release();
    await until(async () => (await p.read("holds"))[0].status === "expired", 3000);
    expect(await p.query("stock", { item: "bolt" })).toEqual({ onHand: 5, held: 0, free: 5 });
    expect(await p.read("low")).toEqual([]);
    expect(said(dir, "p")).toEqual([{ expired: { id: 1 } }]);
    await p.kill();
  });

  it("a hold that shipped before the timer answers is left alone", async () => {
    const dir = folder();
    let release = () => {};
    outside.hold = new Promise<void>((resolve) => (release = resolve));
    const p = await start(dir);
    await p.ask("receive", { item: "bolt", n: 5 });
    await p.ask("reserve", { item: "bolt", n: 4 });
    await p.ask("ship", { id: 1 });
    release();
    await p.ask("receive", { item: "nut", n: 1 });
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect((await p.read("holds"))[0].status).toBe("shipped");
    expect(said(dir, "p")).toEqual([]);
    await p.kill();
  });

  it("the same message id sent twice receives once", async () => {
    const p = await start(folder());
    const first = await p.ask("receive", { item: "bolt", n: 5 }, "m1");
    expect(await p.ask("receive", { item: "bolt", n: 5 }, "m1")).toEqual(first);
    expect(await p.query("stock", { item: "bolt" })).toMatchObject({ onHand: 5 });
    await p.kill();
  });
});
