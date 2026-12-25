/**
 * Every distinct disagreement the judge found, shrunk, with the seed of the run that found it. Each test passes while
 * the program still behaves as it did on the day: a test that turns red means the behavior changed.
 * Run: `npx vitest run findings/v1/w-judge/shrunk.test.ts` from `lab/`.
 */
import { afterEach, describe, expect, it } from "vitest";

import { notesLayer } from "../candidate2/pages.ts";
import { type Op, run } from "./driver.ts";
import * as Model from "./model.ts";
import { mutants } from "./mutants/index.ts";

afterEach(() => {
  delete process.env.CROSS;
});
const fields = async (history: ReadonlyArray<Op>, layer = notesLayer(), rules = Model.rules) =>
  (await run(history, layer, { rules })).map((miss) => `${miss.op}: ${miss.field}`);

describe("the real program against my rules: three questions, no proven bug", () => {
  it("QUESTION 1 (pilot, seed 1, history 18 of 200; names shortened by hand): a new archive leaves the redo list in place. My rule 3 says a new edit empties it", async () => {
    const history: ReadonlyArray<Op> = ["save milk", "save tea", "archive 1", "undo", "archive 2"];
    expect(await fields(history)).toEqual(["archive 2: nextRedo"]);
    // The same history with a save as the new edit: the redo list is emptied, as my rule says.
    expect(await fields(["save milk", "save tea", "archive 1", "undo", "save tea"])).toEqual([]);
    // By the rules as seen, both agree, and the kept redo then works on top of the newer edit.
    expect(await fields([...history, "redo", "undo", "undo"], notesLayer(), Model.asSeen)).toEqual(
      [],
    );
  });

  it("QUESTION 1, second half (wider alphabet, seed 5, history 613 of 2,000, length 14): a new archive gives up an undone save but keeps an undone archive made before that save", async () => {
    const history: ReadonlyArray<Op> = [
      "save tea",
      "save tea",
      "archive 2",
      "save milk",
      "undo",
      "undo",
      "archive 1",
    ];
    // Two edits were undone: the save of note 3 and the archive of note 2. After the new archive only one can be redone.
    expect(await fields(history)).toEqual(["archive 1: nextRedo"]);
    expect(await fields([...history, "redo", "redo"], notesLayer(), Model.asSeen)).toEqual([]);
  });

  it.each([
    [
      "length 25, seed 8, history 244",
      ["save tea", "save tea", "save tea", "archive 1", "archive 3", "undo", "undo", "archive 1"],
    ],
    [
      "length 25, seed 9, history 429",
      ["save tea", "save tea", "save tea", "archive 2", "undo", "undo", "archive 1"],
    ],
  ] as ReadonlyArray<readonly [string, ReadonlyArray<Op>]>)(
    "QUESTION 1, a late corner (%s): the fifth form of the rule as seen agrees, and the redo list still works after",
    async (_, history) => {
      expect(
        await fields([...history, "redo", "redo", "undo"], notesLayer(), Model.asSeen),
      ).toEqual([]);
    },
  );

  it("QUESTION 3 (wider alphabet, seed 5, history 32 of 2,000): a kept UNDO button, sent to redo after its edit was undone, redoes it. My rule said `changed`", async () => {
    process.env.CROSS = "mine";
    const history: ReadonlyArray<Op> = ["save milk tea", "hold A", "undo", "crossRedo A"];
    expect((await fields(history, notesLayer(), Model.asSeen))[0]).toBe("crossRedo A: reply");
    delete process.env.CROSS;
    expect(await fields(history, notesLayer(), Model.asSeen)).toEqual([]);
  });

  it("MY RULE WAS WRONG (wider alphabet, seed 5, first try): a used message id with other content is a defect, as the stand-in's Process.ts says, and nothing changes", async () => {
    expect(
      await fields(["save milk", "resend other", "resend"], notesLayer(), Model.asSeen),
    ).toEqual([]);
  });
});

describe("the broken copies: the shrunk history that shows each planted mistake, and the control clean on it", () => {
  const cases: ReadonlyArray<readonly [string, ReadonlyArray<Op>, string]> = [
    ["A_redoKept", ["save tea", "undo", "save tea"], "save tea: nextRedo"],
    [
      "B_placeButton",
      ["save milk tea", "hold B", "undo", "save tea"],
      "save tea: nextUndo is B's kept button",
    ],
    ["C_doubleEvent", ["save milk", "save tea", "save milk"], "save milk: events"],
    ["D_forgetsOneMore", ["save milk", "archive 1", "undo"], "undo: nextUndo"],
    ["E_reopenForgetsRedo", ["save tea", "undo", "reopen"], "reopen: nextRedo"],
    [
      "F_hiddenLimit",
      [
        "save milk",
        "save milk",
        "save milk",
        "save milk",
        "save milk",
        "undo",
        "undo",
        "undo",
        "undo",
        "undo",
      ],
      "undo: nextUndo",
    ],
    ["G_staleButtonWorks", ["save tea", "undoThe B"], "undoThe B: reply"],
    ["H_redoName", ["save milk tea", "archive 1", "undo", "undo"], "undo: nextRedo"],
    ["J_staleFind", ["save tea", "undo"], "undo: find tea"],
    ["K_redoOrder", ["save milk tea", "archive 1", "undo", "undo"], "undo: nextRedo"],
    ["L_archiveReply", ["save milk", "archive 1"], "archive 1: reply"],
  ];
  it.each(cases)("%s", async (name, history, first) => {
    expect((await fields(history, mutants[name]!.layer, Model.asSeen))[0]).toBe(first);
    expect(await fields(history, mutants.control!.layer, Model.asSeen)).toEqual([]);
  });

  it("MISSED: I_sameOrigin. Inside one record nothing a caller sees differs. It needs a button carried from one record to another, a move the judge does not have", async () => {
    const history: ReadonlyArray<Op> = [
      "save milk",
      "hold A",
      "undo",
      "redo",
      "undoThe A",
      "reopen",
      "redoThe A",
    ];
    expect(await fields(history, mutants.I_sameOrigin!.layer, Model.asSeen)).toEqual([]);
  });
});
