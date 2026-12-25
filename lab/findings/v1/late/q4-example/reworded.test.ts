/**
 * Question 4, example. Revision 8 has the storage decision line and its copy under "Appendix". Here the decision
 * line is reworded and the copy keeps the old words. Wanted: the pointer does not pick the copy.
 */
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import {
  laterRevisions,
  makeHandles,
  resolve,
  type Input,
  type Revision,
  type Strategy,
} from "../../study/futures/moment/builder/moment.ts";

const input: Input = JSON.parse(
  readFileSync(new URL("../../study/futures/moment/input.json", import.meta.url), "utf8"),
);
const OLD = "Storage: keep one file for each note.";
const NEW = "Storage: each note gets a file of its own.";

const eight = laterRevisions(input).find((revision) => revision.rev === 8)!;
const line = eight.paragraphs.findIndex(
  (p, i) => p === OLD && eight.paragraphs[i - 1] !== "Appendix",
);
const copy = eight.paragraphs.findIndex(
  (p, i) => p === OLD && eight.paragraphs[i - 1] === "Appendix",
);
const reworded: Revision = {
  rev: 10,
  paragraphs: eight.paragraphs.map((p, i) => (i === line ? NEW : p)),
};
// The handle for the moment the decision was accepted (log step 1, revision 3).
const handle = makeHandles(input).find((h) => h.exact === OLD && h.kind === "accepted")!;
const strategies: ReadonlyArray<Strategy> = ["position", "quote", "quote+context"];

it("the made-up revision is what the question describes", () => {
  expect(line).toBeGreaterThanOrEqual(0);
  expect(copy).toBeGreaterThan(line);
  expect(reworded.paragraphs[line]).toBe(NEW);
  expect(reworded.paragraphs[copy]).toBe(OLD);
});

it.each(strategies)("wanted: the %s pointer does not pick the appendix copy", (strategy) => {
  const answer = resolve(handle, reworded, strategy);
  console.log(strategy, JSON.stringify(answer), { line, copy });
  expect(answer).not.toEqual({ say: "here", at: copy });
});
