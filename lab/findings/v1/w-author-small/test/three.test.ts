/** Calendar, Inventory and Room on the smallest version: plain use, a reopen, one message id twice, a failure. */
import { afterEach, describe, expect, it } from "vitest";

import { flat, folder, open, said, until } from "../../test/kit.ts";
import {
  Calendar,
  CalendarLive,
  Inventory,
  InventoryLive,
  Room,
  RoomLive,
  timer,
} from "../pages.ts";

afterEach(() => {
  timer.hold = undefined;
  timer.oversell = false;
});
const start = async (
  dir: string,
  program: Parameters<typeof open>[1],
  layer: Parameters<typeof open>[2],
) => {
  const p = await open(dir, program, layer);
  return {
    ...p,
    /** A read with a payload. It is no message. */
    query: (tag: string, payload: unknown) =>
      p.run((p.p.view as any)(`read:${tag}`, payload)) as Promise<any>,
  };
};
const tag = (how: string) =>
  /"_tag":"(Overlap|NoEvent|Short|NoHold|Broken|NotMember)"/.exec(how)?.[1] ?? how;
const standup = { title: "standup", day: 1, start: 9, end: 10, weekly: true };

describe("Calendar", () => {
  it("plain use: add, a weekly repeat, `on(day)`, move with an event, cancel", async () => {
    const dir = folder();
    const p = await start(dir, Calendar, CalendarLive);
    await p.ask("add", standup);
    await p.ask("add", { title: "lunch", day: 8, start: 12, end: 13, weekly: false });
    expect((await p.query("on", { day: 8 })).map((slot: any) => slot.title)).toEqual([
      "standup",
      "lunch",
    ]);
    expect(await p.query("on", { day: 9 })).toEqual([]);
    expect(await p.ask("move", { id: 2, day: 9, start: 14 })).toMatchObject({ day: 9, end: 15 });
    expect(said(dir, "p")).toEqual([{ moved: { id: 2, day: 9 } }]);
    await p.ask("cancel", { id: 1 });
    expect(await p.query("on", { day: 15 })).toEqual([]);
    await p.kill();
  });

  it("a failure: an overlap is refused with a typed failure, also against a weekly repeat, and nothing is kept", async () => {
    const p = await start(folder(), Calendar, CalendarLive);
    await p.ask("add", standup);
    const clash = { title: "clash", day: 15, start: 9, end: 11, weekly: false };
    expect(await p.how("add", clash)).toContain(`"Overlap","with":1`);
    await p.ask("add", { ...clash, day: 16 });
    expect(tag(await p.how("move", { id: 2, day: 22, start: 9 }))).toBe("Overlap");
    expect(tag(await p.how("move", { id: 7, day: 22, start: 9 }))).toBe("NoEvent");
    expect((await p.read("all")).length).toBe(2);
    await p.kill();
  });

  it("a reopen: a move is taken back by a button held over the reopen", async () => {
    const dir = folder();
    let p = await start(dir, Calendar, CalendarLive);
    await p.ask("add", standup);
    await p.ask("move", { id: 1, day: 2, start: 11 });
    const button = await p.read("nextUndo");
    expect(button).toMatchObject({ _tag: "Ready", of: "move" });
    await p.kill();
    p = await start(dir, Calendar, CalendarLive);
    expect(await p.query("on", { day: 9 })).toMatchObject([{ start: 11 }]);
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.query("on", { day: 8 })).toMatchObject([{ start: 9 }]);
    expect(await p.ask("undo", { edit: button.edit })).not.toBe("undone");
    await p.kill();
  });

  it("the same message id twice: one event is added", async () => {
    const p = await start(folder(), Calendar, CalendarLive);
    const lunch = { title: "lunch", day: 3, start: 12, end: 13, weekly: false };
    const first = await p.how("add", lunch, "m1");
    const second = await p.how("add", lunch, "m1");
    expect(second).toBe(first);
    expect((await p.read("all")).length).toBe(1);
    await p.kill();
  });
});

describe("Inventory", () => {
  it("plain use: receive, reserve, ship, release, `stock(item)` and the low list", async () => {
    const p = await start(folder(), Inventory, InventoryLive);
    let release!: () => void;
    timer.hold = new Promise<void>((resolve) => (release = resolve));
    await p.ask("receive", { item: "bolt", qty: 10 });
    await p.ask("receive", { item: "nut", qty: 2 });
    expect(await p.read("low")).toEqual(["nut"]);
    const a = await p.ask("reserve", { item: "bolt", qty: 8 });
    const b = await p.ask("reserve", { item: "bolt", qty: 1 });
    expect(await p.query("stock", { item: "bolt" })).toEqual({ on: 10, held: 9, free: 1 });
    expect(await p.read("low")).toEqual(["bolt", "nut"]);
    expect(await p.ask("ship", { id: a })).toBe(2);
    expect(await p.ask("release", { id: b })).toBe(1);
    expect(await p.query("stock", { item: "bolt" })).toEqual({ on: 2, held: 0, free: 2 });
    release();
    await p.kill();
  });

  it("a failure: a short reserve, an unknown hold, and the rule that a count never goes below zero", async () => {
    const p = await start(folder(), Inventory, InventoryLive);
    let release!: () => void;
    timer.hold = new Promise<void>((resolve) => (release = resolve));
    await p.ask("receive", { item: "bolt", qty: 3 });
    expect(await p.how("reserve", { item: "bolt", qty: 4 })).toContain(`"Short","free":3`);
    expect(tag(await p.how("ship", { id: 9 }))).toBe("NoHold");
    const id = await p.ask("reserve", { item: "bolt", qty: 2 });
    timer.oversell = true;
    expect(await p.how("ship", { id })).toContain(`"Broken","rule":"bolt went below zero: -1"`);
    expect(await p.query("stock", { item: "bolt" })).toEqual({ on: 3, held: 2, free: 1 });
    release();
    await p.kill();
  });

  it("a hold runs out when the outside timer answers, with an event. A hold that shipped first is left alone", async () => {
    const dir = folder();
    const p = await start(dir, Inventory, InventoryLive);
    let release!: () => void;
    timer.hold = new Promise<void>((resolve) => (release = resolve));
    await p.ask("receive", { item: "bolt", qty: 5 });
    const a = await p.ask("reserve", { item: "bolt", qty: 2 });
    const b = await p.ask("reserve", { item: "bolt", qty: 1 });
    await p.ask("ship", { id: a });
    release();
    await until(async () => (await p.read("holds"))[1].status === "expired", 3000);
    expect((await p.read("holds")).map((hold: any) => hold.status)).toEqual(["shipped", "expired"]);
    expect(await p.query("stock", { item: "bolt" })).toEqual({ on: 3, held: 0, free: 3 });
    expect(said(dir, "p")).toEqual([{ expired: { id: b } }]);
    await p.kill();
  });

  it("a reopen, and the same message id twice: stock is kept and one receive counts once", async () => {
    const dir = folder();
    let p = await start(dir, Inventory, InventoryLive);
    expect(await p.ask("receive", { item: "bolt", qty: 4 }, "m1")).toBe(4);
    await p.how("receive", { item: "bolt", qty: 4 }, "m1");
    await p.kill();
    p = await start(dir, Inventory, InventoryLive);
    expect(await p.query("stock", { item: "bolt" })).toEqual({ on: 4, held: 0, free: 4 });
    await p.kill();
  });
});

describe("Room", () => {
  it("plain use: join, say with an event, `last(n)`, search, leave", async () => {
    const dir = folder();
    const p = await start(dir, Room, RoomLive);
    await p.ask("join", { who: "ada" });
    await p.ask("join", { who: "bo" });
    await p.ask("say", { who: "ada", text: "hello there" });
    await p.ask("say", { who: "bo", text: "Hello ada" });
    await p.ask("say", { who: "ada", text: "bye" });
    expect((await p.query("last", { n: 2 })).map((each: any) => each.text)).toEqual([
      "Hello ada",
      "bye",
    ]);
    expect(await p.query("search", { word: "hello" })).toEqual([1, 2]);
    expect(await p.ask("leave", { who: "bo" })).toEqual(["ada"]);
    expect(said(dir, "p").length).toBe(3);
    await p.kill();
  });

  it("a failure: only a member may say", async () => {
    const p = await start(folder(), Room, RoomLive);
    expect(await p.how("say", { who: "ada", text: "hi" })).toContain(`"NotMember","who":"ada"`);
    await p.ask("join", { who: "ada" });
    await p.ask("leave", { who: "ada" });
    expect(tag(await p.how("say", { who: "ada", text: "hi" }))).toBe("NotMember");
    expect(await p.query("last", { n: 5 })).toEqual([]);
    await p.kill();
  });

  it("a reopen: your own last message is taken back by a button held over the reopen, and no one else's", async () => {
    const dir = folder();
    let p = await start(dir, Room, RoomLive);
    await p.ask("join", { who: "ada" });
    await p.ask("join", { who: "bo" });
    await p.ask("say", { who: "ada", text: "one" });
    await p.ask("say", { who: "bo", text: "two" });
    const button = await p.query("myLast", { who: "ada" });
    expect(button).toEqual({ _tag: "Ready", id: 1 });
    await p.kill();
    p = await start(dir, Room, RoomLive);
    // Bo holds Ada's button: it is not Bo's last message.
    expect(await p.ask("unsay", { who: "bo", id: button.id })).toBe("changed");
    expect(await p.ask("unsay", { who: "ada", id: button.id })).toBe("undone");
    expect(await p.ask("unsay", { who: "ada", id: button.id })).toBe("changed");
    expect((await p.query("last", { n: 5 })).map((each: any) => each.text)).toEqual(["two"]);
    // What it costs: `who` is only a field. Anyone can send Ada's name.
    expect(await p.ask("unsay", { who: "bo", id: 2 })).toBe("undone");
    await p.kill();
  });

  it("the same message id twice: one message is said", async () => {
    const p = await start(folder(), Room, RoomLive);
    await p.ask("join", { who: "ada" });
    const first = await p.how("say", { who: "ada", text: "once" }, "m1");
    expect(await p.how("say", { who: "ada", text: "once" }, "m1")).toBe(first);
    expect((await p.query("last", { n: 5 })).length).toBe(1);
    await p.kill();
  });
});
