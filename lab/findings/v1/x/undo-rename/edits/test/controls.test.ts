/**
 * The controls the engineering chief asked for after the first report. Each test's name says what it pins.
 * SILENT marks a wrong value that was saved with no refusal.
 */
import { afterEach, describe, expect, it } from "vitest";

import { one, rows, until } from "../../../../../../candidates/joined/test/support.ts";
import * as Pair from "../controls/Pair.ts";
import { Desk, DeskBefore, DeskBeforeLayer, DeskDraft, fault } from "../Desk.ts";
import { folder, OneRecord, open, Recorded, said, StepWide } from "./kit.ts";

afterEach(() => void (fault.betweenSaveAndClear = false));

const screenOf = async (copy: { readonly run: (effect: any) => Promise<any>; readonly p: any }) => {
  const { draft, notes, pins } = (await copy.run(copy.p.view("screen"))) as {
    notes: ReadonlyArray<{ id: number; text: string }>;
    pins: ReadonlyArray<number>;
    draft: string;
  };
  return `notes ${notes.map((note) => `${note.id}:${note.text}${pins.includes(note.id) ? "*" : ""}`).join(",") || "-"} | draft ${draft || "-"}`;
};
const lastOf = (dir: string) => {
  const event = said(dir, "p")
    .filter((event) => /undo|redo|done|nothing|cannot/i.test(Object.keys(event)[0]!))
    .at(-1);
  return event === undefined
    ? ""
    : `${Object.keys(event)[0]} ${JSON.stringify(Object.values(event)[0])}`;
};

describe("control 1: redo after an undone save, a copy, and a fresh open", () => {
  const trace = [
    "type milk",
    "save",
    "type milk",
    "type bread",
    "undoDraft",
    "undoDraft",
    "undoNotes",
    "copy",
  ];
  const run = async (options: Parameters<typeof StepWide.layer>[0]) => {
    const dir = folder();
    const first = await open(dir, StepWide.layer(options));
    expect(await first.act(...trace)).toEqual(trace.map(() => "ok"));
    // The undone save put `milk` back in the draft. The copy kept it and took a fresh id.
    expect(await first.shows()).toBe("notes 2:milk* | draft milk");
    await first.kill();
    const again = await open(dir, StepWide.layer(options));
    const out: Array<string> = [];
    for (const _ of [1, 2]) {
      await again.act("redoDraft");
      out.push(`${again.last()} -> ${await again.shows()}`);
    }
    await again.kill();
    return out;
  };

  it("REPRODUCED, the library as it was: the first redo is refused, and the second redoes typing that was made on top of the abandoned save", async () => {
    expect(await run({ dependents: false })).toEqual([
      `cannotRedo {"of":"type","state":"draft","reason":"moved"} -> notes 2:milk* | draft milk`,
      // SILENT in the sense that it says `redone`: `bread` was typed over a draft that the abandoned save had cleared.
      `redone {"of":"type"} -> notes 2:milk* | draft bread`,
    ]);
  });

  it.each([{}, { local: true }, { draftKeepsToItself: true }])(
    "MENDED in the library alone (%o): the copy gives up the save and all that was made on top of it. Both redos are empty",
    async (options) => {
      expect(await run(options)).toEqual([
        `nothingToRedo {} -> notes 2:milk* | draft milk`,
        `nothingToRedo {} -> notes 2:milk* | draft milk`,
      ]);
    },
  );

  it.each([{}, { dependents: false }, { local: true }])(
    "the control holds (%o): an archive that was undone can still be redone after new typing, over a fresh open",
    async (options) => {
      const dir = folder();
      const first = await open(dir, StepWide.layer(options));
      await first.act("type milk", "save", "archive 1", "undoNotes", "type bread");
      await first.kill();
      const again = await open(dir, StepWide.layer(options));
      await again.act("redoNotes");
      expect(`${again.last()} -> ${await again.shows()}`).toBe(
        `redone {"of":"archive"} -> notes - | draft bread`,
      );
      await again.kill();
    },
  );

  it("a redo that is its own, on top of nothing abandoned, still comes back after an edit elsewhere", async () => {
    const dir = folder();
    const desk = await open(dir, StepWide.layer());
    await desk.act("type milk", "type bread", "undoDraft", "tick");
    await desk.act("redoDraft");
    expect(await desk.shows()).toBe("notes - | draft bread");
    await desk.kill();
  });
});

describe("control 2: the same save, with and without the notes' undo command", () => {
  /** Fresh data, the two lines, a fresh open, and the draft's undo. */
  const run = async (program: typeof Desk | typeof DeskDraft, layer: () => any) => {
    const dir = folder();
    const first = await one(dir, program as never, layer() as never, { id: "p" });
    await first.tell("type", { text: "milk" });
    await first.tell("save", {});
    expect(await screenOf(first)).toBe("notes 1:milk* | draft -");
    await first.kill();
    const again = await one(dir, program as never, layer() as never, { id: "p" });
    await again.tell("undoDraft", {});
    const out = `${lastOf(dir)} -> ${await screenOf(again)}`;
    await again.kill();
    return out;
  };

  it('with both commands, `shared: "refuse"` on the draft: refused', async () => {
    expect(await run(Desk, () => StepWide.layer({ draftKeepsToItself: true }))).toBe(
      `cannotUndo {"of":"save","state":"notes","reason":"shared"} -> notes 1:milk* | draft -`,
    );
  });

  it("REPRODUCED, SILENT: with the notes' command taken away and the very same draft line, the draft's undo removes the pinned note", async () => {
    expect(await run(DeskDraft, () => StepWide.draftOnly())).toBe(
      `undone {"of":"save"} -> notes - | draft milk`,
    );
  });

  it("MENDED by a rule that asks no other command: refused with both commands, and refused with the draft's alone", async () => {
    expect(await run(Desk, () => StepWide.layer({ local: true }))).toBe(
      `cannotUndo {"of":"save","state":"notes","reason":"shared"} -> notes 1:milk* | draft -`,
    );
    expect(await run(DeskDraft, () => StepWide.draftOnly({ local: true }))).toBe(
      `cannotUndo {"of":"save","state":"notes","reason":"shared"} -> notes 1:milk* | draft -`,
    );
  });

  it("the rule on save, copy and redo: the notes' command takes a save back whole and redoes it, the draft's never reaches either, and a refused edit is not stepped over", async () => {
    const dir = folder();
    const desk = await open(dir, StepWide.layer({ local: true }));
    await desk.act("type eggs", "type milk", "save", "undoDraft");
    // The save is the last edit to the draft. It is refused, and the typing before it is not reached past it.
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `cannotUndo {"of":"save","state":"notes","reason":"shared"} -> notes 1:milk* | draft -`,
    );
    await desk.act("undoNotes");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `undone {"of":"save"} -> notes - | draft milk`,
    );
    await desk.act("redoDraft");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `cannotRedo {"of":"save","state":"notes","reason":"shared"} -> notes - | draft milk`,
    );
    await desk.act("redoNotes");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `redone {"of":"save"} -> notes 1:milk* | draft -`,
    );
    // A copy leaves the draft alone, so the draft's command does not see it.
    await desk.act("type tea", "copy", "undoDraft");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `undone {"of":"type"} -> notes 1:milk*,2:tea* | draft -`,
    );
    await desk.act("undoNotes");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `undone {"of":"copy"} -> notes 1:milk* | draft -`,
    );
    await desk.kill();
  });

  it("what the rule costs: an edit that also changed a state no command names is refused, where before it went back whole", async () => {
    // `archive` changes notes and pins only, so it goes back. There is no handler here that writes notes and `ticks` together,
    // so the cost is shown on the draft: the draft's command cannot take back a hidden clear inside copy, which the plain form could.
    const dir = folder();
    const desk = await open(dir, StepWide.layer({ local: true, hiddenClear: true }));
    await desk.act("type milk", "copy", "undoDraft");
    expect(desk.last()).toBe(`cannotUndo {"of":"copy","state":"notes","reason":"shared"}`);
    await desk.act("undoNotes");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `undone {"of":"copy"} -> notes - | draft milk`,
    );
    await desk.kill();
  });
});

describe("the deletion control: an uncaught failure between saving and clearing, with undo and without", () => {
  const ways = {
    "no undo at all": [DeskBefore, () => DeskBeforeLayer],
    "whole steps": [Desk, () => StepWide.layer()],
    "selected edits": [Desk, () => Recorded.layer()],
    "selected edits, strong": [Desk, () => Recorded.layer({ strong: true })],
  } as const;

  it.each(Object.keys(ways) as Array<keyof typeof ways>)(
    "%s: nothing of the failed save is kept. The process stops, and the same message runs again at the next open and takes id 1",
    async (way) => {
      const [program, layer] = ways[way];
      const dir = folder();
      const first = await one(dir, program as never, layer() as never, { id: "p" });
      await first.tell("type", { text: "milk" });
      const kept = rows(dir, "steps/p").length;
      fault.betweenSaveAndClear = true;
      expect(String(await first.exit("save", {}))).toContain("p stopped: injected");
      // Through the host, right after: no step was kept. The draft is `milk`, and there is no note, no pin and no id taken.
      expect(rows(dir, "steps/p")).toHaveLength(kept);
      fault.betweenSaveAndClear = false;
      await first.kill().catch(() => {});
      // The message is still in the inbox. A fresh open runs it again, whole, and the note gets the id the failed try did not keep.
      const again = await one(dir, program as never, layer() as never, { id: "p" });
      await until(async () => (await screenOf(again)) === "notes 1:milk* | draft -", 4000);
      expect(await screenOf(again)).toBe("notes 1:milk* | draft -");
      await again.kill();
    },
  );
});

describe("the private counter control: two notebooks share one generator of ids", () => {
  const run = async (how: "state") => {
    const dir = folder();
    const first = await one(dir, Pair.Pair, Pair.layer(how) as never, { id: "p" });
    const a = await first.tell("left", { text: "a" });
    const step = rows(dir, "steps/p").at(-1)!.body as { changes: ReadonlyArray<{ state: string }> };
    const wrote = step.changes.map(({ state }) => state);
    const b = await first.tell("left", { text: "b" });
    await first.kill();
    const again = await one(dir, Pair.Pair, Pair.layer(how) as never, { id: "p" });
    const c = await again.tell("right", { text: "c" });
    const all = await again.run(again.p.view("all" as never));
    await again.kill();
    return { ids: [a, b, c], wrote, all };
  };

  it("an ordinary state write: each id is a recorded write of its step, and the other notebook gets the next id after a quit", async () => {
    const { all, ids, wrote } = await run("state");
    expect(wrote).toContain("ids/next");
    expect(ids).toEqual([1, 2, 3]);
    expect(all).toEqual({ left: [1, 2], right: [3] });
  });

  it("a private TxRef behind a codec, FIRST DIFFERENCE and SILENT: the first step saves the counter as it was before the id was taken, no later step writes it, and after a quit the other notebook gets id 1 again", async () => {
    const dir = folder();
    const first = await one(dir, Pair.Pair, Pair.layer("private") as never, { id: "p" });
    expect([
      await first.tell("left", { text: "a" }),
      await first.tell("left", { text: "b" }),
    ]).toEqual([1, 2]); // right while the instance lives
    const steps = rows(dir, "steps/p").flatMap(({ body }) =>
      body.changes === undefined
        ? []
        : [body.changes as ReadonlyArray<{ state: string; patch: unknown }>],
    );
    expect(steps.map((changes) => changes.filter(({ state }) => state === "ids"))).toEqual([
      [],
      [{ state: "ids", patch: { set: 1 } }],
      [],
    ]);
    await first.kill();
    const again = await one(dir, Pair.Pair, Pair.layer("private") as never, { id: "p" });
    expect(await again.tell("right", { text: "c" })).toBe(1);
    expect(await again.run(again.p.view("all" as never))).toEqual({ left: [1, 2], right: [1] });
    await again.kill();
  });
});

describe("one record, whole steps watched, fields picked", () => {
  it("the notes and the pins go back and the next id does not: an undone save does not give its id back", async () => {
    const dir = folder();
    const desk = await open(dir, OneRecord.layer("picked"));
    await desk.act("type tea", "save", "type milk", "save");
    await desk.act("undoNotes");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `undone {"of":"save"} -> notes 1:tea* | draft milk`,
    );
    await desk.act("save");
    expect(await desk.shows()).toBe("notes 1:tea*,3:milk* | draft -");
    await desk.act("undoNotes", "redoNotes");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `redone {"of":"save"} -> notes 1:tea*,3:milk* | draft -`,
    );
    await desk.kill();
  });

  it("the first save of a fresh record goes back too", async () => {
    const dir = folder();
    const desk = await open(dir, OneRecord.layer("picked"));
    await desk.act("type tea", "save", "undoNotes");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `undone {"of":"save"} -> notes - | draft tea`,
    );
    await desk.act("save");
    expect(await desk.shows()).toBe("notes 2:tea* | draft -");
    await desk.kill();
  });

  it("LIMIT: a change that the kernel kept as one whole value has no fields to pick. Emptying a book of 70 notes is one, and its undo is refused", async () => {
    const dir = folder();
    const desk = await open(dir, OneRecord.layer("picked"));
    for (let i = 0; i < 70; i++) await desk.act("type tea", "copy");
    await desk.act("drop 0", "undoNotes");
    expect(`${desk.last()} -> ${await desk.shows()}`).toBe(
      `cannotUndo {"of":"drop","state":"book","reason":"whole"} -> notes - | draft tea`,
    );
    await desk.kill();
  }, 30000);
});
