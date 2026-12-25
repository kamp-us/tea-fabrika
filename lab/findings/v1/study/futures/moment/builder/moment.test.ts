import { readFileSync } from "node:fs";

import { expect, test } from "vitest";

import {
  answers,
  count,
  type Input,
  judgeAt,
  laterRevisions,
  makeHandles,
  resolve,
} from "./moment.ts";

const input: Input = JSON.parse(readFileSync(new URL("../input.json", import.meta.url), "utf8"));
const handles = makeHandles(input);
const later = laterRevisions(input);
const all = [...input.revisions, ...later];

test("the three questions are answered from the handles", () => {
  const a = answers(handles, 6);
  expect(a.storageAccepted).toBe("revision 3, by ben, step 1");
  expect(a.undoState).toBe("suggestion");
  expect(a.open).toHaveLength(1);
  expect(a.open[0]).toContain("Undo: keep the last 50 edits.");
});

test("the later revisions are built from the words in the input", () => {
  expect(later.map((r) => r.paragraphs.length)).toEqual([4, 6, 4]);
  expect(later[0]?.paragraphs.at(-1)).toBe("Storage: keep one file for each note.");
});

test("quote with context never points wrong, and says so when the paragraph is there twice", () => {
  expect(count(handles, all, "quote+context")["wrong and confident"]).toBe(0);
  const accepted = handles[1];
  const eight = later[1];
  if (accepted === undefined || eight === undefined) throw new Error("missing");
  expect(resolve(accepted, eight, "quote+context")).toEqual({
    say: "cannot tell",
    candidates: [3, 5],
  });
  expect(judgeAt(accepted, eight, "quote")).toBe("wrong and confident");
});

test("a position alone goes wrong as soon as a paragraph moves", () => {
  expect(count(handles, all, "position")["wrong and confident"]).toBeGreaterThan(0);
});
