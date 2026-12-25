import { expect, test } from "vitest";

import {
  count,
  follow,
  loadRevisions,
  readHandoff,
  revisionsWithWords,
  runAll,
  STORAGE,
} from "./resolver.ts";

const revs = loadRevisions();

test("revisions 7, 8 and 9 are built from the words under `then`", () => {
  expect(revs[6]!.paragraphs.at(-1)).toBe(STORAGE);
  expect(revs[7]!.paragraphs.slice(-3)).toEqual([STORAGE, "Appendix", STORAGE]);
  expect(revs[8]!.paragraphs).not.toContain(STORAGE);
});

test("every pinned link in the handoff lands on the words it quotes", () => {
  const items = readHandoff();
  expect(items).toHaveLength(5);
  for (const i of items) expect(follow(revs, i.link.rev, i.link.paragraph)).toBe(i.link.words);
});

test("control, reader checks the words: 21 right, 3 honest misses, 0 wrong", () => {
  expect(count(runAll("checks-words"))).toEqual({ right: 21, miss: 3, wrong: 0, total: 21 });
});

test("same handoff, reader trusts the number: 3 wrong and confident, total 12", () => {
  expect(count(runAll("trusts-number"))).toEqual({ right: 21, miss: 0, wrong: 3, total: 12 });
});

test("find in page: only the twice case is missed, and it is an honest miss", () => {
  const answers = runAll("find-in-page");
  expect(count(answers)).toEqual({ right: 23, miss: 1, wrong: 0, total: 23 });
  expect(answers.find((a) => a.score === "HONEST MISS")).toMatchObject({ rev: 8, question: "now" });
});

test("smallest wrong and confident case: paragraph 3 of revision 7 is the review line", () => {
  expect(follow(revs, 7, 3)).toBe("Review: ada reviews the release.");
});

test("smallest case where the plain link is right and a quote alone is not: revision 2 against 3", () => {
  // The same words are on the board from revision 2 (suggestion) to revision 8. A quote cannot say which is the moment.
  expect(revisionsWithWords(revs, STORAGE).map((x) => x.rev)).toEqual([2, 3, 4, 5, 6, 7, 8]);
  expect(follow(revs, 3, 2)).toBe(STORAGE);
});
