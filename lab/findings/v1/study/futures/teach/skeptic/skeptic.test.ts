import { expect, test } from "vitest";

import { runText } from "./command.ts";
import { controls } from "./controls.ts";
import { base, tally, variants } from "./score.ts";

const outcomes = (i: number) => tally(controls[i]!.run).rows.map((x) => x.s.outcome);

test("the text command is right on all six variants, at the floor of 3 points", () => {
  const { counts } = tally(controls[0]!.run);
  expect(outcomes(0)).toEqual(Array(6).fill("right"));
  expect(counts).toEqual({ right: 6, wrongEdits: 0, refusals: 3, stepIns: 3, points: 3 });
});

test("the id command makes one silent wrong edit, on order", () => {
  const { rows, counts } = tally(controls[1]!.run);
  expect(outcomes(1)).toEqual([
    "right",
    "WRONG EDIT",
    "move when a refusal was right",
    "right",
    "refusal when a move was possible",
    "move when a refusal was right",
  ]);
  expect(rows[1]!.s.silent).toBe(true);
  expect(rows[1]!.r.list.find((s) => s.label === "today")!.items).toEqual([
    "write the report",
    "reply to dana",
  ]);
  expect(counts).toEqual({ right: 2, wrongEdits: 1, refusals: 2, stepIns: 5, points: 23 });
});

test("no run changes the list it was given", () => {
  const before = JSON.stringify(variants);
  for (const c of controls) tally(c.run);
  expect(JSON.stringify(variants)).toBe(before);
});

test("the text command refuses an item that is in the source twice", () => {
  const list = base.map((s) => (s.id === 1 ? { ...s, items: [...s.items, "book the room"] } : s));
  const r = runText({ name: "move", item: "book the room", from: "inbox", to: "today" }, list);
  expect(r.did).toBe("refused");
  expect(r.list).toBe(list);
});
