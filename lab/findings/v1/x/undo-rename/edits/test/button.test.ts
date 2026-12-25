/**
 * A held button. A person is shown "Undo Save" for one edit, something else happens, everything reopens, and the old button
 * is used. Two receivers: the one that takes back whatever is latest, and one that is sent the edit the button was shown and
 * checks it in the same step as the undo.
 */
import { describe, expect, it } from "vitest";

import { one, rows } from "../../../../../../candidates/joined/test/support.ts";
import * as Checked from "../after/checked.ts";
import { DeskChecked } from "../Desk.ts";
import { folder, open, StepWide } from "./kit.ts";

type Copy = {
  readonly run: (effect: any) => Promise<any>;
  readonly p: any;
  readonly tell: (tag: string, data?: unknown, id?: string) => Promise<any>;
  readonly kill: () => Promise<void>;
};
const checked = (dir: string) =>
  one(dir, DeskChecked as never, Checked.layer() as never, { id: "p" }) as unknown as Promise<Copy>;
const shows = async (copy: Copy) => {
  const { draft, notes, pins } = await copy.run(copy.p.view("screen"));
  return `notes ${notes.map((note: any) => `${note.id}:${note.text}${pins.includes(note.id) ? "*" : ""}`).join(",") || "-"} | draft ${draft || "-"}`;
};
const nextId = (dir: string) =>
  rows(dir, "steps/p")
    .flatMap(({ body }) => (body.changes ?? []) as ReadonlyArray<any>)
    .filter(({ state }) => state === "note-ids/next")
    .at(-1)?.patch.set;

/** Types `milk`, saves, and gives the button a person is shown for that save. */
const held = async () => {
  const dir = folder();
  const desk = await checked(dir);
  await desk.tell("type", { text: "milk" });
  await desk.tell("save", {});
  const button = await desk.run(desk.p.view("nextInNotes"));
  expect(button).toMatchObject({ _tag: "Ready", of: "save" });
  return { dir, desk, edit: button.edit as string };
};
/** Everything stops and opens again, and the old button is used. */
const click = async (dir: string, desk: Copy, edit: string, id?: string) => {
  await desk.kill();
  const again = await checked(dir);
  const reply = await again.tell("undoNotes", { edit }, id);
  return { again, reply };
};

describe("the receiver that takes back whatever is latest", () => {
  it("FIRST FAILING TRACE: the button said Undo Save. Somebody archived the note, and the old button takes the archive back", async () => {
    const dir = folder();
    const desk = await open(dir, StepWide.layer());
    await desk.act("type milk", "save"); // the button is shown now
    await desk.act("archive 1");
    await desk.kill();
    const again = await open(dir, StepWide.layer());
    await again.act("undoNotes");
    expect(`${again.last()} -> ${await again.shows()}`).toBe(
      `undone {"of":"archive"} -> notes 1:milk* | draft -`,
    );
    await again.kill();
  });

  it("a request that is sent again as a new message reverses a second time", async () => {
    const dir = folder();
    const desk = await open(dir, StepWide.layer());
    // Two copies, and one click whose request goes out twice, as two messages.
    await desk.act("type tea", "copy", "copy");
    await desk.act("undoNotes", "undoNotes");
    expect(await desk.shows()).toBe("notes - | draft tea");
    await desk.kill();
  });
});

describe("the receiver that is sent the edit and checks it in the same step", () => {
  it("somebody archived the note: `changed`. The archive stands, nothing else moves, and the next choice is the archive", async () => {
    const { desk, dir, edit } = await held();
    await desk.tell("archive", { id: 1 });
    const { again, reply } = await click(dir, desk, edit);
    expect(reply).toBe("changed");
    expect(await shows(again)).toBe("notes - | draft -");
    expect(nextId(dir)).toBe(2);
    expect(await again.run(again.p.view("nextInNotes"))).toMatchObject({
      _tag: "Ready",
      of: "archive",
    });
    await again.kill();
  });

  it("somebody typed bread: `blocked`. The save is still next, and the note, the pin and the new draft stay", async () => {
    const { desk, dir, edit } = await held();
    await desk.tell("type", { text: "bread" });
    const { again, reply } = await click(dir, desk, edit);
    expect(reply).toBe("blocked");
    expect(await shows(again)).toBe("notes 1:milk* | draft bread");
    expect(nextId(dir)).toBe(2);
    expect(await again.run(again.p.view("nextInNotes"))).toEqual({
      _tag: "Blocked",
      of: "save",
      reason: "moved",
    });
    await again.kill();
  });

  it("somebody only searched: `undone`. The note and its pin are gone, the draft is back, and the next id stays 2", async () => {
    const { desk, dir, edit } = await held();
    await desk.tell("find", { text: "milk" });
    const { again, reply } = await click(dir, desk, edit);
    expect(reply).toBe("undone");
    expect(await shows(again)).toBe("notes - | draft milk");
    expect(nextId(dir)).toBe(2);
    await again.kill();
    const third = await checked(dir);
    expect(await shows(third)).toBe("notes - | draft milk");
    await third.tell("copy", {});
    expect(await shows(third)).toBe("notes 2:milk* | draft milk");
    await third.kill();
  });

  it("the reply is lost and the same request is sent again: the same answer, and no second reversal. As a new message it is `changed`, and still no second reversal", async () => {
    const dir = folder();
    const desk = await checked(dir);
    await desk.tell("type", { text: "tea" });
    await desk.tell("save", {});
    await desk.tell("type", { text: "milk" });
    await desk.tell("save", {});
    const { edit } = await desk.run(desk.p.view("nextInNotes"));
    const { again, reply } = await click(dir, desk, edit, "click-1");
    expect(reply).toBe("undone");
    expect(await shows(again)).toBe("notes 1:tea* | draft milk");
    // The same message again, after one more reopen.
    const second = await click(dir, again, edit, "click-1");
    expect(second.reply).toBe("undone");
    expect(await shows(second.again)).toBe("notes 1:tea* | draft milk");
    // A client that lost the message's id and sends the edit again.
    expect(await second.again.tell("undoNotes", { edit }, "click-2")).toBe("changed");
    expect(await shows(second.again)).toBe("notes 1:tea* | draft milk");
    await second.again.kill();
  });

  it("the view only reads: asking for the choice a hundred times leaves nothing on record", async () => {
    const { desk, dir } = await held();
    const before = rows(dir, "").length;
    for (let i = 0; i < 100; i++) await desk.run(desk.p.view("nextInNotes"));
    expect(rows(dir, "").length).toBe(before);
    await desk.kill();
  });
});
