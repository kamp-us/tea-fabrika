/**
 * One program, three ways to give it undo, and the same questions put to each.
 *
 * - `stepwide`: one log of whole steps, two commands over it (`lib/Scoped.ts`).
 * - `recorded`: selected edits, each handler wrapped with the places it names (`lib/Recorded.ts`).
 * - `recorded, strong`: the same, with a comparison at undo and a guard on every step.
 *
 * A screen is written as `notes 1:milk*,2:bread | draft eggs`. The star is a pin.
 * Each test says in its name what kind of outcome it pins: works, refused before it is saved, refused at undo, or a SILENT wrong write.
 */
import { writeFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import { one, rows } from "../../../../../../candidates/joined/test/support.ts";
import { speller } from "../Desk.ts";
import {
  away,
  before,
  folder,
  OneRecord,
  open,
  Recorded,
  StepWide,
  type Way,
  ways,
} from "./kit.ts";
import { Pad, PadLayer } from "./types.ts";

const all = Object.keys(ways) as ReadonlyArray<Way>;
type Desk = Awaited<ReturnType<typeof open>>;
/** Sends the lines, and gives what the screen shows and what undo said last. */
const after = async (p: Desk, ...lines: ReadonlyArray<string>) => {
  const sent = await p.act(...lines);
  return { sent: sent.at(-1)!, said: p.last(), shows: await p.shows() };
};
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

describe.each(all)("what every way does alike: %s", (way) => {
  it("works: undo is added to notes that are saved already, and its past is empty", async () => {
    const dir = folder();
    const old = await before(dir);
    for (const [tag, data] of [
      ["type", { text: "buy milk" }],
      ["save", {}],
      ["type", { text: "read a book" }],
      ["save", {}],
      ["unpin", { id: 2 }],
    ] as const)
      await old.tell(tag, data);
    await old.kill();

    const p = await open(dir, ways[way]());
    expect(await p.shows()).toBe("notes 1:buy milk*,2:read a book | draft -");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: "nothingToUndo {}",
      shows: "notes 1:buy milk*,2:read a book | draft -",
    });
    await p.kill();
  });

  it("works: archive and unpin are one edit, a read after it owns nothing, and one undo after a restart brings both back", async () => {
    const dir = folder();
    let p = await open(dir, ways[way]());
    await p.act("type buy milk", "save", "type read a book", "copy");
    expect(await after(p, "archive 1")).toMatchObject({
      shows: "notes 2:read a book* | draft read a book",
    });
    expect(
      await p.run(p.p.send("find" as never, { text: "book" } as never, { id: "f1" }) as never),
    ).toEqual([{ id: 2, text: "read a book", archived: false }]);
    await p.kill();

    p = await open(dir, ways[way]());
    expect(await after(p, "undoNotes")).toEqual({
      sent: "ok",
      said: `undone {"of":"archive"}`,
      shows: "notes 1:buy milk*,2:read a book* | draft read a book",
    });
    await p.kill();
  });

  it("works: an undone save does not give its id back, and a failed save takes none", async () => {
    const dir = folder();
    const p = await open(dir, ways[way]());
    expect((await after(p, "type x", "save")).shows).toBe("notes 1:x* | draft -");
    expect((await after(p, "undoNotes")).shows).toBe("notes - | draft x");
    expect((await after(p, "type y", "save")).shows).toBe("notes 2:y* | draft -");
    // The handler takes the id first and fails after it. The step keeps nothing, so the number is not used up.
    expect((await after(p, "save")).sent).toContain("EmptyDraft");
    expect((await after(p, "type z", "save")).shows).toBe("notes 2:y*,3:z* | draft -");
    await p.kill();
  });

  it("works: copy leaves a draft that was typed after it alone, and undo takes the note and its pin", async () => {
    const dir = folder();
    const p = await open(dir, ways[way]());
    expect((await after(p, "type milk", "copy", "type bread")).shows).toBe(
      "notes 1:milk* | draft bread",
    );
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"copy"}`,
      shows: "notes - | draft bread",
    });
    expect(await after(p, "redoNotes")).toMatchObject({
      said: `redone {"of":"copy"}`,
      shows: "notes 1:milk* | draft bread",
    });
    await p.kill();
  });

  it("works: a new edit drops the redo of its own history and keeps the redo of the other, over a restart", async () => {
    const dir = folder();
    let p = await open(dir, ways[way]());
    await p.act("type milk", "save", "type bread", "undoDraft", "archive 1", "undoNotes");
    expect(await p.shows()).toBe("notes 1:milk* | draft -");
    // A new edit of the draft: what was undone there cannot come back, and the archive still can.
    await p.act("type eggs");
    await p.kill();
    p = await open(dir, ways[way]());
    expect(await after(p, "redoDraft")).toMatchObject({
      said: "nothingToRedo {}",
      shows: "notes 1:milk* | draft eggs",
    });
    expect(await after(p, "redoNotes")).toMatchObject({
      said: `redone {"of":"archive"}`,
      shows: "notes - | draft eggs",
    });
    await p.kill();
  });

  it("works: two histories keep their own contents when the code makes them in the other order", async () => {
    const dir = folder();
    let p = await open(dir, ways[way]());
    await p.act("type a", "copy", "type b", "copy", "type c");
    await p.kill();
    // Both histories have the same fields. A place in the order of construction would swap them here. A name does not.
    p = await open(
      dir,
      way === "stepwide"
        ? ways[way]()
        : Recorded.layer({ strong: way === "recorded, strong", reversed: true }),
    );
    expect(await after(p, "undoDraft")).toMatchObject({
      said: `undone {"of":"type"}`,
      shows: "notes 1:a*,2:b* | draft b",
    });
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"copy"}`,
      shows: "notes 1:a* | draft b",
    });
    await p.kill();
  });
});

describe("the shared save, and the twins", () => {
  /** Two screens that show the same, reached by two ways: the typing of `bread` was undone, or it was cleared. */
  const twin = async (way: Way, how: "undoDraft" | "clear") => {
    const dir = folder();
    const first = await open(dir, ways[way]());
    await first.act("type milk", "save", "type bread", how);
    expect(await first.shows()).toBe("notes 1:milk* | draft -");
    await first.kill();
    return open(dir, ways[way]());
  };

  it("stepwide: after undoing the typing, save goes back whole. After a clear, it is refused at undo until the draft's own edits are back", async () => {
    let p = await twin("stepwide", "undoDraft");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    await p.kill();

    p = await twin("stepwide", "clear");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `cannotUndo {"of":"save","state":"draft","reason":"moved"}`,
      shows: "notes 1:milk* | draft -",
    });
    expect((await after(p, "undoDraft", "undoDraft")).shows).toBe("notes 1:milk* | draft -");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    await p.kill();
  });

  it("recorded, strong: both twins take the save back, for the draft holds what save left. After a clear, the draft's own undo is then refused", async () => {
    let p = await twin("recorded, strong", "undoDraft");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    await p.kill();

    p = await twin("recorded, strong", "clear");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    expect(await after(p, "undoDraft")).toMatchObject({
      said: `cannotUndo {"of":"clear","state":"draft","reason":"moved"}`,
      shows: "notes - | draft milk",
    });
    await p.kill();
  });

  it("recorded: SILENT wrong write. After a clear, undo of the save puts `milk` in the draft and undo of the clear writes `bread` over it", async () => {
    const other = await twin("recorded", "undoDraft");
    expect(await after(other, "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    await other.kill();
    const p = await twin("recorded", "clear");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    expect(await after(p, "undoDraft")).toMatchObject({
      said: `undone {"of":"clear"}`,
      shows: "notes - | draft bread",
    });
    await p.kill();
  });

  it("recorded: SILENT wrong write. Undo of an older save writes its old draft over a newer one", async () => {
    const dir = folder();
    const p = await open(dir, ways.recorded());
    await p.act("type a", "save", "type b", "save", "undoNotes");
    expect(await p.shows()).toBe("notes 1:a* | draft b");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft a",
    });
    await p.kill();
    // The same four inputs with a comparison, and with whole steps: refused at undo, and `b` stays.
    for (const way of ["recorded, strong", "stepwide"] as const) {
      const q = await open(folder(), ways[way]());
      await q.act("type a", "save", "type b", "save", "undoNotes");
      expect(await after(q, "undoNotes")).toMatchObject({
        said: `cannotUndo {"of":"save","state":"draft","reason":"moved"}`,
        shows: "notes 1:a* | draft b",
      });
      await q.kill();
    }
  });

  it("who may start: by whole steps the draft's undo takes a save back, unless it is told to leave shared steps to the notes", async () => {
    let p = await open(folder(), StepWide.layer());
    expect(await after(p, "type milk", "save", "undoDraft")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    await p.kill();

    p = await open(folder(), StepWide.layer({ draftKeepsToItself: true }));
    expect(await after(p, "type milk", "save", "undoDraft")).toMatchObject({
      said: `cannotUndo {"of":"save","state":"notes","reason":"shared"}`,
      shows: "notes 1:milk* | draft -",
    });
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    await p.kill();
  });

  it("who may start: with recorded edits the draft's undo never reaches a save. Plain, it says `undone` and changes nothing. Strong, it is refused at undo", async () => {
    let p = await open(folder(), ways.recorded());
    expect(await after(p, "type milk", "save", "undoDraft")).toMatchObject({
      said: `undone {"of":"type"}`,
      shows: "notes 1:milk* | draft -",
    });
    await p.kill();
    p = await open(folder(), ways["recorded, strong"]());
    expect(await after(p, "type milk", "save", "undoDraft")).toMatchObject({
      said: `cannotUndo {"of":"type","state":"draft","reason":"moved"}`,
      shows: "notes 1:milk* | draft -",
    });
    await p.kill();
  });
});

describe("a writer that the author left out", () => {
  it("recorded: SILENT wrong write, the smallest. Save without its draft writer, and one undo loses the text from both places", async () => {
    const p = await open(folder(), Recorded.layer({ omitDraft: true }));
    expect(await after(p, "type milk", "save", "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft -",
    });
    await p.kill();
  });

  it("recorded: SILENT wrong write. A clear hidden in copy does the same", async () => {
    const p = await open(folder(), Recorded.layer({ hiddenClear: true }));
    expect(await after(p, "type milk", "copy", "undoNotes")).toMatchObject({
      said: `undone {"of":"copy"}`,
      shows: "notes - | draft -",
    });
    await p.kill();
  });

  it("recorded, strong: both are refused before anything is saved, and the text stays in the draft", async () => {
    let p = await open(folder(), Recorded.layer({ omitDraft: true, strong: true }));
    const left = await after(p, "type milk", "save");
    expect(left.sent).toContain(`"draft" changed in "save", and no recorded edit names it`);
    expect(left.shows).toBe("notes - | draft milk");
    await p.kill();
    p = await open(folder(), Recorded.layer({ hiddenClear: true, strong: true }));
    const hidden = await after(p, "type milk", "copy");
    expect(hidden.sent).toContain(`"draft" changed in "copy", and no recorded edit names it`);
    expect(hidden.shows).toBe("notes - | draft milk");
    await p.kill();
  });

  it("recorded, strong: SILENT wrong write again when no history knows the draft, for the guard asks only about states of a history", async () => {
    const p = await open(
      folder(),
      Recorded.layer({ omitDraft: true, strong: true, noDrafts: true }),
    );
    expect(await after(p, "type milk", "save", "undoNotes")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft -",
    });
    await p.kill();
  });

  it("recorded, strong: a guard that asks about every state refuses every writer that is not wrapped, also one that has nothing to do with undo", async () => {
    const p = await open(folder(), Recorded.layer({ strong: true, every: true }));
    expect((await after(p, "tick")).sent).toContain(
      `"ticks" changed in "tick", and no recorded edit names it`,
    );
    await p.kill();
  });

  it("stepwide: there is no writer to leave out. A clear hidden in copy goes back with the copy", async () => {
    const p = await open(folder(), StepWide.layer({ hiddenClear: true }));
    expect((await after(p, "type milk", "copy")).shows).toBe("notes 1:milk* | draft -");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"copy"}`,
      shows: "notes - | draft milk",
    });
    await p.kill();
  });

  it("a handler that nobody wrapped changes the pins in between: kept by whole steps, a SILENT wrong write when recorded, refused before it is saved when strong", async () => {
    const lines = ["type a", "save", "type b", "save", "archive 2", "unpin 1"];
    let p = await open(folder(), ways.stepwide());
    await p.act(...lines);
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"unpin"}`,
      shows: "notes 1:a* | draft -",
    });
    await p.kill();

    p = await open(folder(), ways.recorded());
    expect((await after(p, ...lines)).shows).toBe("notes 1:a | draft -");
    // Undo of the archive puts the pins back as they were before it. The unpin of note 1 is gone, and nothing said so.
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"archive"}`,
      shows: "notes 1:a*,2:b* | draft -",
    });
    await p.kill();

    p = await open(folder(), ways["recorded, strong"]());
    // The strong form wraps `unpin`. `drop` is the handler nobody thought of there.
    expect((await after(p, "type a", "save", "drop 1")).sent).toContain(
      `"notes" changed in "drop", and no recorded edit names it`,
    );
    expect(await p.shows()).toBe("notes 1:a* | draft -");
    await p.kill();
  });
});

describe("an answer that comes late", () => {
  /** Note 1 is sent to be checked. Note 2 is archived. Then the answer comes and marks note 1. */
  const late = async (way: Way) => {
    let release = () => {};
    speller.hold = new Promise<void>((resolve) => void (release = resolve));
    const p = await open(folder(), ways[way]());
    await p.act("type a", "save", "type b", "save", "check 1", "archive 2");
    release();
    await sleep(300);
    return p;
  };

  it("stepwide: the answer does not own the last edit. Undo takes the archive back and the mark stays", async () => {
    const p = await late("stepwide");
    expect(await p.shows()).toBe("notes 1:a (checked)* | draft -");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"archive"}`,
      shows: "notes 1:a (checked)*,2:b* | draft -",
    });
    // A limit of the kernel's comparison: a change inside a list is never apart from an item added to that list. So the save of note 2 is refused, where it could go back.
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `cannotUndo {"of":"save","state":"notes","reason":"moved"}`,
    });
    await p.kill();
  });

  it("recorded: SILENT wrong write. Undo of the archive puts the whole list back as it was, without the mark", async () => {
    const p = await late("recorded");
    expect(await p.shows()).toBe("notes 1:a (checked)* | draft -");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"archive"}`,
      shows: "notes 1:a*,2:b* | draft -",
    });
    await p.kill();
  });

  it("recorded, strong: the answer itself is refused before it is saved, and waits for a person", async () => {
    const p = await late("recorded, strong");
    expect(await p.shows()).toBe("notes 1:a* | draft -");
    expect(await p.run(p.p.requests as never)).toMatchObject([
      { command: "spell", stuck: `"notes" changed in "spell", and no recorded edit names it` },
    ]);
    await p.kill();
  });
});

describe("what nothing here catches", () => {
  it("the draft's command made over the notes: it takes a save back, and no type, guard or comparison minds", async () => {
    const p = await open(folder(), StepWide.layer({ crossed: true }));
    expect(await after(p, "type milk", "save", "undoDraft")).toMatchObject({
      said: `undone {"of":"save"}`,
      shows: "notes - | draft milk",
    });
    await p.kill();
    // Here the draft has no command over it, so its steps are not in the log. The kernel's own comparison still holds:
    // a change goes back only where the value is what the change left.
    const q = await open(folder(), StepWide.layer({ crossed: true }));
    expect(await after(q, "type milk", "save", "type bread", "undoDraft")).toMatchObject({
      said: `cannotUndo {"of":"save","state":"draft","reason":"moved"}`,
      shows: "notes 1:milk* | draft bread",
    });
    await q.kill();
  });

  it("typing recorded in the history of the notes: plain, typing can never be undone and nothing says why. Strong refuses the typing itself", async () => {
    let p = await open(folder(), Recorded.layer({ crossed: true }));
    expect(await after(p, "type milk", "undoDraft")).toMatchObject({
      said: "nothingToUndo {}",
      shows: "notes - | draft milk",
    });
    await p.kill();
    p = await open(folder(), Recorded.layer({ crossed: true, strong: true }));
    expect((await after(p, "type milk")).sent).toContain(
      `"draft" changed in "type", and no recorded edit names it`,
    );
    await p.kill();
  });
});

describe("undo is taken out of the code on purpose, steps pass without it, and it is put back", () => {
  /** With undo: three notes with no pin, and the second is archived. Without it: the first is dropped and the third archived. Then undo is back. */
  const back = async (
    first: Parameters<typeof open>[1],
    retired: ReadonlyArray<string>,
    again: Parameters<typeof open>[1],
  ) => {
    const dir = folder();
    let p = await open(dir, first);
    await p.act(
      "type a",
      "copy",
      "type b",
      "copy",
      "type c",
      "copy",
      "unpin 1",
      "unpin 2",
      "unpin 3",
      "archive 2",
    );
    await p.kill();
    const bare = await away(dir, retired);
    await bare.tell("drop", { id: 1 });
    await bare.tell("archive", { id: 3 });
    await bare.kill();
    p = await open(dir, again);
    expect(await p.shows()).toBe("notes - | draft c");
    return p;
  };

  it("stepwide without marks: SILENT wrong write. The place of note 2 in the list is now that of note 3, and undo brings note 3 back", async () => {
    const p = await back(
      StepWide.layer({ marks: false }),
      ["edits"],
      StepWide.layer({ marks: false }),
    );
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"archive"}`,
      shows: "notes 3:c | draft c",
    });
    await p.kill();
  });

  it("stepwide: refused at undo. A mark of each value tells that steps passed, the history is let go, and it starts again", async () => {
    const p = await back(StepWide.layer(), ["edits"], StepWide.layer());
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `cannotUndo {"of":"archive","state":"notes","reason":"away"}`,
      shows: "notes - | draft c",
    });
    expect(await after(p, "undoNotes")).toMatchObject({ said: "nothingToUndo {}" });
    expect(await after(p, "type d", "copy", "undoNotes")).toMatchObject({
      said: `undone {"of":"copy"}`,
      shows: "notes - | draft d",
    });
    await p.kill();
  });

  it("stepwide: the same when the first thing after the return is a new edit and not an undo", async () => {
    const p = await back(StepWide.layer(), ["edits"], StepWide.layer());
    await p.act("type d", "copy");
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"copy"}`,
      shows: "notes - | draft d",
    });
    expect(await after(p, "undoNotes")).toMatchObject({
      said: "nothingToUndo {}",
      shows: "notes - | draft d",
    });
    await p.kill();
  });

  it("recorded: SILENT wrong write. Undo puts the whole list back as it was: the dropped note returns and the archive of note 3 is gone", async () => {
    const p = await back(Recorded.layer(), ["notes-edits", "draft-edits"], Recorded.layer());
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `undone {"of":"archive"}`,
      shows: "notes 1:a,2:b,3:c | draft c",
    });
    await p.kill();
  });

  it("recorded, strong: refused at undo, and at every undo after it. The history of the notes is stuck until a new edit", async () => {
    const p = await back(
      Recorded.layer({ strong: true }),
      ["notes-edits", "draft-edits"],
      Recorded.layer({ strong: true }),
    );
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `cannotUndo {"of":"archive","state":"notes","reason":"moved"}`,
      shows: "notes - | draft c",
    });
    expect(await after(p, "undoNotes")).toMatchObject({
      said: `cannotUndo {"of":"archive","state":"notes","reason":"moved"}`,
    });
    await p.kill();
  });
});

describe("two live processes of one program", () => {
  it("each has its own history under the same names, and they open again in the other order with nothing mixed", async () => {
    const dir = folder();
    let p = await open(dir, StepWide.layer(), "p");
    let q = await open(dir, StepWide.layer(), "q");
    await p.act("type a", "save");
    await q.act("type z", "save", "type y", "save");
    await p.kill();
    await q.kill();
    q = await open(dir, StepWide.layer(), "q");
    p = await open(dir, StepWide.layer(), "p");
    expect((await after(q, "undoNotes")).shows).toBe("notes 1:z* | draft y");
    expect(await p.shows()).toBe("notes 1:a* | draft -");
    expect((await after(p, "undoNotes")).shows).toBe("notes - | draft a");
    expect(await q.shows()).toBe("notes 1:z* | draft y");
    await p.kill();
    await q.kill();
  });
});

describe("notes, pins and the next id in one saved record", () => {
  it("a selected view leaves the next id out, so an undone save does not give its id back", async () => {
    const p = await open(folder(), OneRecord.layer("view"));
    await p.act("type a", "save", "undoNotes");
    expect((await after(p, "type b", "save")).shows).toBe("notes 2:b* | draft -");
    await p.kill();
  });

  it("whole steps: SILENT wrong write. The record goes back as one, the next id with it, and id 1 is given twice", async () => {
    const p = await open(folder(), OneRecord.layer("stepwide"));
    await p.act("type a", "save", "undoNotes");
    expect((await after(p, "type b", "save")).shows).toBe("notes 1:b* | draft -");
    await p.kill();
  });
});

describe("writes that say in their type which state they write", () => {
  it("works at run time as the recorded form does. What the compiler refuses is in `types.ts`, and `tsc` checks it", async () => {
    const p = await one(folder(), Pad, PadLayer as never, { id: "p" });
    for (const tag of ["type", "save", "undoNotes"])
      await p.tell(tag, tag === "type" ? { text: "milk" } : {});
    expect(await p.run(p.p.view("screen"))).toBe("notes - | draft milk");
    await p.kill();
  });
});

describe("what it costs", () => {
  const size = (value: unknown) => JSON.stringify(value).length;
  /** The bytes of what each step saved as changed, by the input that led to it, and the bytes of the histories at the end. */
  const bytes = async (
    make: (dir: string) => Promise<any>,
    logs: ReadonlyArray<string>,
    notes: number,
  ) => {
    const dir = folder();
    const p = await make(dir);
    for (let i = 0; i < notes; i++) {
      await p.exit("type", { text: `note ${i}` });
      await p.exit("save");
    }
    const from = rows(dir, "steps/p").length;
    for (const [tag, data] of [
      ["tick", {}],
      ["find", { text: "none" }],
      ["type", { text: "x" }],
      ["archive", { id: 1 }],
    ] as const)
      await p.exit(tag, data);
    let history = 0;
    for (const log of logs) history += size(await p.run(p.p.saved(log)));
    await p.kill();
    const [tick, find, type, archive] = rows(dir, "steps/p")
      .slice(from)
      .map(({ body }) => size(body.changes ?? []));
    return { tick: tick!, find: find!, type: type!, archive: archive!, history };
  };
  const logsOf: Record<Way, ReadonlyArray<string>> = {
    stepwide: ["edits/log"],
    recorded: ["notes-edits/log", "draft-edits/log"],
    "recorded, strong": ["notes-edits/log", "draft-edits/log"],
  };

  it("a step that touches no state of a history costs nothing more. An edit costs its change by whole steps, and the whole value twice when recorded", async () => {
    const table: Record<string, Awaited<ReturnType<typeof bytes>>> = {};
    for (const notes of [2, 100]) {
      table[`no undo, ${notes} notes`] = await bytes((dir) => before(dir), [], notes);
      for (const way of all)
        table[`${way}, ${notes} notes`] = await bytes(
          (dir) => open(dir, ways[way]()),
          logsOf[way],
          notes,
        );
    }
    // Kept beside the report, so that its numbers can be read without a run.
    writeFileSync(
      new URL("../results/cost.json", import.meta.url),
      `${JSON.stringify(table, null, 2)}\n`,
    );
    for (const way of all) {
      expect(table[`${way}, 100 notes`]!.tick).toBe(table["no undo, 100 notes"]!.tick);
      expect(table[`${way}, 100 notes`]!.find).toBe(table["no undo, 100 notes"]!.find);
    }
    // By whole steps the cost of an archive does not grow with the list. Recorded, it does, and so the history grows with the square.
    expect(
      table["stepwide, 100 notes"]!.archive - table["stepwide, 2 notes"]!.archive,
    ).toBeLessThan(20); // the name of an edit is some bytes longer when the place has more digits
    expect(table["recorded, 100 notes"]!.archive).toBeGreaterThan(
      table["stepwide, 100 notes"]!.archive * 5,
    );
    expect(table["recorded, 100 notes"]!.history).toBeGreaterThan(
      table["stepwide, 100 notes"]!.history * 5,
    );
  }, 120000);
});
