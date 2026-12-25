import { expect, test } from "vitest";

import { demonstration, loadInput, record, replay, runAll, type List } from "./teach.ts";

const counts = () => Object.fromEntries(runAll().map((l) => [l.level, l.counts]));
const outcome = (level: string, name: string) =>
  runAll()
    .find((l) => l.level === level)!
    .rows.find((r) => r.variant.name === name)!;

test("the recording keeps where and what", () => {
  expect(record(loadInput().list, demonstration)).toEqual([
    { do: "selectSection", at: 0, label: "inbox" },
    { do: "selectItem", at: 1, text: "book the room" },
    { do: "cut" },
    { do: "selectSection", at: 1, label: "today" },
    { do: "pasteAtEnd" },
  ]);
});

test("counts by level", () => {
  expect(counts()).toEqual({
    a: { right: 3, wrong: 0, refusals: 3, rightNoOp: 0, person: 3 },
    b: { right: 3, wrong: 1, refusals: 2, rightNoOp: 0, person: 3 },
    c: { right: 2, wrong: 0, refusals: 4, rightNoOp: 0, person: 4 },
    d: { right: 2, wrong: 0, refusals: 3, rightNoOp: 1, person: 3 },
  });
});

test("level b loses the item when the target section was renamed", () => {
  const r = outcome("b", "renamed");
  expect(r.outcome).toBe("wrong edit");
  expect(r.result.list[0]?.items).toEqual(["reply to dana"]);
  expect(JSON.stringify(r.result.list)).not.toContain("book the room");
});

test("level c never changes a list it refuses", () => {
  for (const r of runAll().find((l) => l.level === "c")!.rows) {
    if (r.result.said === "could not") expect(r.result.list).toEqual(r.variant.list);
  }
});

test("only level d knows the move was done already", () => {
  expect(outcome("c", "target moved already").outcome).toBe("refusal");
  expect(outcome("d", "target moved already").outcome).toBe("right no-op");
});

test("outside the input: position replay moves the wrong item when the first section has two", () => {
  const rec = record(loadInput().list, demonstration);
  const list: List = [
    { label: "later", items: ["clean the desk", "call home"] },
    { label: "today", items: ["write the report"] },
    { label: "inbox", items: ["book the room", "reply to dana"] },
  ];
  const r = replay("a", rec, list);
  expect(r.said).toBe("done");
  expect(r.list[1]?.items).toEqual(["write the report", "call home"]);
});
