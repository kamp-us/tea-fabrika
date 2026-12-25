import { describe, expect, it } from "vitest";

import { folder, open, said } from "../../../test/kit.ts";
import { client } from "../../client.ts";
import { Calendar, CalendarLive } from "../Calendar.ts";

const start = async (dir: string) => {
  const p = await open(dir, Calendar, CalendarLive);
  return {
    ...p,
    /** A read with a payload, typed by the contract. */
    query: client(Calendar, p).query,
  };
};
const DAY = 1440;
describe("Calendar", () => {
  it("plain use: add, a read by day, a weekly repeat, a move, a cancel, two events", async () => {
    const dir = folder();
    const p = await start(dir);
    await p.ask("add", { title: "standup", start: 9 * 60, end: 10 * 60, weekly: true });
    await p.ask("add", { title: "lunch", start: DAY + 12 * 60, end: DAY + 13 * 60 });
    expect(await p.query("on", { day: 0 })).toEqual([
      { id: 1, title: "standup", start: 540, end: 600 },
    ]);
    expect(await p.query("on", { day: 1 })).toEqual([
      { id: 2, title: "lunch", start: DAY + 720, end: DAY + 780 },
    ]);
    // The repeat, three weeks on.
    expect(await p.query("on", { day: 21 })).toEqual([
      { id: 1, title: "standup", start: 21 * DAY + 540, end: 21 * DAY + 600 },
    ]);
    await p.ask("move", { id: 2, start: 2 * DAY, end: 2 * DAY + 30 });
    expect(await p.query("on", { day: 1 })).toEqual([]);
    await p.ask("cancel", { id: 2 });
    expect(await p.read("count")).toBe(1);
    expect(said(dir, "p")).toEqual([
      { added: { id: 1 } },
      { added: { id: 2 } },
      { cancelled: { id: 2 } },
    ]);
    await p.kill();
  });

  it("a failure: an overlap is typed, also with a repeat weeks away, and keeps nothing", async () => {
    const p = await start(folder());
    await p.ask("add", { title: "standup", start: 540, end: 600, weekly: true });
    expect(await p.how("add", { title: "x", start: 570, end: 630 })).toContain(
      `"Overlap","with":1`,
    );
    expect(
      await p.how("add", { title: "x", start: 14 * DAY + 570, end: 14 * DAY + 630 }),
    ).toContain(`"Overlap"`);
    expect(await p.how("add", { title: "x", start: 5, end: 5 })).toContain(`"BadTime"`);
    expect(await p.how("move", { id: 7, start: 1, end: 2 })).toContain(`"NoEntry"`);
    await p.ask("add", { title: "y", start: 700, end: 800 });
    expect(await p.how("move", { id: 2, start: 7 * DAY + 500, end: 7 * DAY + 560 })).toContain(
      `"Overlap"`,
    );
    expect(await p.read("count")).toBe(2);
    await p.kill();
  });

  it("a reopen, and Undo of a move by a held button", async () => {
    const dir = folder();
    let p = await start(dir);
    await p.ask("add", { title: "lunch", start: 720, end: 780 });
    await p.ask("move", { id: 1, start: DAY + 720, end: DAY + 780 });
    const button = await p.read("nextUndo");
    expect(button).toMatchObject({ _tag: "Ready", of: "move" });
    await p.kill();
    p = await start(dir);
    expect((await p.query("on", { day: 1 })).length).toBe(1);
    expect(await p.ask("undo", { edit: button.edit })).toBe("undone");
    expect(await p.query("on", { day: 0 })).toEqual([
      { id: 1, title: "lunch", start: 720, end: 780 },
    ]);
    // The held button is spent: a second click changes nothing.
    expect(await p.ask("undo", { edit: button.edit })).not.toBe("undone");
    expect((await p.query("on", { day: 0 })).length).toBe(1);
    await p.kill();
  });

  it("the same message id sent twice adds once and answers the same", async () => {
    const p = await start(folder());
    const first = await p.ask("add", { title: "a", start: 0, end: 10 }, "m1");
    const again = await p.ask("add", { title: "a", start: 0, end: 10 }, "m1");
    expect(again).toEqual(first);
    expect(await p.read("count")).toBe(1);
    await p.kill();
  });
});
