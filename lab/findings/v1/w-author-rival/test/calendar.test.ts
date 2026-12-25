import { describe, expect, it } from "vitest";

import { calendar, DAY, WEEK } from "../calendar.ts";
import { ended, folder, said, start } from "./kit.ts";

const at = (day: number, hour: number) => day * DAY + hour * 60;

describe("calendar on the rival", () => {
  it("plain use: add, move, cancel, on(day), events", async () => {
    const dir = folder();
    const p = await start(dir, calendar);
    expect(await p.ask("add", { title: "a", start: at(0, 9), end: at(0, 10) })).toMatchObject({
      id: 1,
      weekly: false,
    });
    await p.ask("add", { title: "b", start: at(0, 11), end: at(0, 12) });
    await p.ask("move", { id: 2, start: at(1, 11), end: at(1, 12) });
    expect((await p.out("on", 0)).map((seen: any) => seen.title)).toEqual(["a"]);
    expect((await p.out("on", 1)).map((seen: any) => seen.title)).toEqual(["b"]);
    expect(await p.ask("cancel", { id: 1 })).toBe(true);
    expect(await p.out("on", 0)).toEqual([]);
    expect(said(dir, "p")).toEqual([
      { added: { id: 1 } },
      { added: { id: 2 } },
      { moved: { id: 2, from: at(0, 11), to: at(1, 11) } },
      { cancelled: { id: 1 } },
    ]);
    await p.kill();
  });

  it("failures: an overlap, bad times and a missing entry are typed, and nothing is kept", async () => {
    const p = await start(folder(), calendar);
    await p.ask("add", { title: "a", start: at(0, 9), end: at(0, 10) });
    expect(ended(await p.how("add", { title: "x", start: at(0, 9) + 30, end: at(0, 11) }))).toBe(
      "Overlap",
    );
    expect(ended(await p.how("add", { title: "x", start: 5, end: 5 }))).toBe("BadTimes");
    expect(ended(await p.how("move", { id: 9, start: 1, end: 2 }))).toBe("NoEntry");
    expect(await p.out("on", 0)).toHaveLength(1);
    // An entry may move onto its own old time.
    expect(await p.ask("move", { id: 1, start: at(0, 9) + 30, end: at(0, 10) + 30 })).toMatchObject(
      {
        id: 1,
      },
    );
    await p.kill();
  });

  it("a weekly repeat is kept as a rule: it shows on every seventh day and refuses an overlap in any later week, not an earlier one", async () => {
    const p = await start(folder(), calendar);
    await p.ask("add", { title: "standup", start: at(7, 9), end: at(7, 10), weekly: true });
    expect((await p.model()).entries).toHaveLength(1);
    expect(await p.out("on", 7)).toHaveLength(1);
    expect(await p.out("on", 8)).toEqual([]);
    expect(await p.out("on", 0)).toEqual([]);
    expect(await p.out("on", 70)).toEqual([
      { id: 1, title: "standup", start: at(70, 9), end: at(70, 10) },
    ]);
    expect(ended(await p.how("add", { title: "x", start: at(70, 9), end: at(70, 11) }))).toBe(
      "Overlap",
    );
    expect(await p.ask("add", { title: "early", start: at(0, 9), end: at(0, 10) })).toMatchObject({
      id: 2,
    });
    expect(
      ended(
        await p.how("add", { title: "w", start: at(14, 9) + 30, end: at(14, 11), weekly: true }),
      ),
    ).toBe("Overlap");
    expect(WEEK).toBe(10080);
    await p.kill();
  });

  it("Undo of a move by a held button, across a reopen, and the same message id sent twice", async () => {
    const dir = folder();
    let p = await start(dir, calendar);
    expect(await p.ask("add", { title: "a", start: at(0, 9), end: at(0, 10) }, "m1")).toMatchObject(
      {
        id: 1,
      },
    );
    // The same message again: the first answer, and no second entry.
    expect(await p.ask("add", { title: "a", start: at(0, 9), end: at(0, 10) }, "m1")).toMatchObject(
      {
        id: 1,
      },
    );
    expect((await p.model()).entries).toHaveLength(1);
    await p.ask("move", { id: 1, start: at(2, 9), end: at(2, 10) });
    const button = await p.out("nextUndo");
    expect(button).toMatchObject({ _tag: "Ready", of: "move" });
    await p.kill();
    p = await start(dir, calendar);
    expect(await p.ask("undo", { edit: button.edit }, "u1")).toBe("undone");
    expect(await p.ask("undo", { edit: button.edit }, "u1")).toBe("undone");
    expect(await p.out("on", 0)).toHaveLength(1);
    expect(await p.out("on", 2)).toEqual([]);
    // The stumble: the move said `moved`, and nothing says it came back.
    expect(said(dir, "p")).toEqual([
      { added: { id: 1 } },
      { moved: { id: 1, from: at(0, 9), to: at(2, 9) } },
    ]);
    // The next button is the add: Undo is of the last edit, whatever it was. The page cannot say "moves only".
    expect(await p.out("nextUndo")).toMatchObject({ _tag: "Ready", of: "add" });
    await p.kill();
  });

  it("STUMBLE. An output's argument has a type and no schema: a wrong one is not refused, it reads as an empty day, and the declaration does not say that `on` takes a day", async () => {
    const p = await start(folder(), calendar);
    await p.ask("add", { title: "a", start: at(0, 9), end: at(0, 10) });
    expect(await p.out("on", "tuesday")).toEqual([]);
    expect(await p.out("on")).toEqual([]);
    expect(Object.keys(calendar.declaration.outputs)).toContain("on");
    await p.kill();
  });
});
