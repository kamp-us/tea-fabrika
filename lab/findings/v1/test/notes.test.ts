/** Q1. The complete Notes program, run. */
import { describe, expect, it } from "vitest";

import { Notes, NotesLive } from "../Notes.ts";
import { folder, open, said } from "./kit.ts";

const ids = (notes: ReadonlyArray<{ id: number }>) => notes.map(({ id }) => id);

describe("one complete Notes program", () => {
  it("save, pin, archive and find answer with what they did, and say what they declared", async () => {
    const dir = folder();
    const p = await open(dir, Notes, NotesLive);
    expect(await p.ask("save", { text: "milk" })).toEqual({
      id: 1,
      text: "milk",
      archived: false,
      pinned: false,
    });
    expect(await p.how("save", { text: "  " })).toContain(`"_tag":"EmptyNote"`);
    expect(await p.ask("save", { text: "bread" })).toMatchObject({ id: 2 });
    expect(await p.ask("pin", { id: 2, pinned: true })).toMatchObject({ id: 2, pinned: true });
    expect(await p.ask("archive", { id: 1 })).toMatchObject({ id: 1, archived: true });
    expect(await p.how("archive", { id: 1 })).toContain(`"_tag":"Missing"`);
    expect(ids(await p.ask("find", { text: "BREAD" }))).toEqual([2]);
    expect(ids(await p.read("active"))).toEqual([2]);
    expect(said(dir, "p")).toEqual([
      { saved: { id: 1 } },
      { saved: { id: 2 } },
      { archived: { id: 1 } },
    ]);
    await p.kill();
  });

  it("a button is shown the next edit, undoes that one, and then redoes that one, over a reopen each time", async () => {
    const dir = folder();
    let p = await open(dir, Notes, NotesLive);
    await p.ask("save", { text: "milk" });
    await p.ask("archive", { id: 1 });
    const undo = await p.read("nextUndo");
    expect(undo).toMatchObject({ _tag: "Ready", of: "archive" });
    expect(await p.read("nextRedo")).toEqual({ _tag: "Empty" });
    await p.kill();
    p = await open(dir, Notes, NotesLive);
    expect(await p.ask("undo", { edit: undo.edit })).toBe("undone");
    expect(ids(await p.read("active"))).toEqual([1]);
    const redo = await p.read("nextRedo");
    expect(redo).toMatchObject({ _tag: "Ready", of: "archive", edit: undo.edit });
    await p.kill();
    p = await open(dir, Notes, NotesLive);
    expect(await p.ask("redo", { edit: redo.edit })).toBe("redone");
    expect(ids(await p.read("active"))).toEqual([]);
    // What was said stays said: one archive was announced, and neither the undo nor the redo said anything.
    expect(said(dir, "p")).toEqual([{ saved: { id: 1 } }, { archived: { id: 1 } }]);
    await p.kill();
  });

  it("an old button after another edit answers `changed`, and a lost reply sent again answers as before and undoes nothing more", async () => {
    const dir = folder();
    const p = await open(dir, Notes, NotesLive);
    await p.ask("save", { text: "milk" });
    const held = await p.read("nextUndo");
    await p.ask("save", { text: "bread" });
    expect(await p.ask("undo", { edit: held.edit })).toBe("changed");
    const next = await p.read("nextUndo");
    expect(await p.ask("undo", { edit: next.edit }, "click")).toBe("undone");
    expect(await p.ask("undo", { edit: next.edit }, "click")).toBe("undone");
    expect(ids(await p.read("active"))).toEqual([1]);
    // An undone save does not give its id back.
    expect(await p.ask("save", { text: "eggs" })).toMatchObject({ id: 3 });
    await p.kill();
  });
});
