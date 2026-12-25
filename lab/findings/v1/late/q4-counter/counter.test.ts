/**
 * Counter for question 4: the decision's line is reworded, its copy under "Appendix" stays.
 * Made-up data. Nothing is sent anywhere.
 */
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import {
  judge,
  laterRevisions,
  makeHandles,
  resolve,
  truth,
  type Input,
  type Revision,
} from "../../study/futures/moment/builder/moment.ts";

const input: Input = JSON.parse(
  readFileSync(new URL("../../study/futures/moment/input.json", import.meta.url), "utf8"),
);
const STORAGE = "Storage: keep one file for each note.";
const REWORDED = "Storage: one file per note.";

// Revision 8 of the study has the line and its appendix copy. Reword only the line, not the copy.
const eight = laterRevisions(input).find((revision) => revision.rev === 8)!;
const original = eight.paragraphs.findIndex((p, i) => p === STORAGE && eight.paragraphs[i - 1] !== "Appendix");
const reworded: Revision = {
  rev: 10,
  paragraphs: eight.paragraphs.map((p, i) => (i === original ? REWORDED : p)),
};
const copy = reworded.paragraphs.lastIndexOf(STORAGE);
const handles = makeHandles(input).filter((handle) => handle.exact === STORAGE);

it("the input is the wanted case: one reworded line, one copy left under Appendix", () => {
  expect(handles.length).toBeGreaterThan(0);
  expect(reworded.paragraphs[original]).toBe(REWORDED);
  expect(reworded.paragraphs[copy - 1]).toBe("Appendix");
  expect(reworded.paragraphs.filter((p) => p === STORAGE)).toHaveLength(1);
});

it("quote and quote+context pick the copy, with no doubt said", () => {
  for (const handle of handles) {
    expect(truth(handle, reworded)).toBeNull();
    for (const strategy of ["quote", "quote+context"] as const) {
      const answer = resolve(handle, reworded, strategy);
      expect(answer).toEqual({ say: "here", at: copy });
      expect(judge(answer, truth(handle, reworded))).toBe("wrong and confident");
    }
  }
});

it("position does not pick the copy, but only by luck of place", () => {
  for (const handle of handles) {
    const answer = resolve(handle, reworded, "position");
    expect(answer.say).toBe("here");
    if (answer.say === "here") expect(answer.at).not.toBe(copy);
  }
});
