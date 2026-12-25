/**
 * The director's replay of the engineering chief's run: "where is the storage line now" at revisions 6 to 9, by the
 * builder's best handle and by the skeptic's reader who uses find in page.
 */
import { readFileSync } from "node:fs";

import { expect, it } from "vitest";

import { judgeAt, laterRevisions, makeHandles, type Input } from "./builder/moment.ts";
import { runAll, STORAGE } from "./skeptic/resolver.ts";

const input: Input = JSON.parse(readFileSync(new URL("./input.json", import.meta.url), "utf8"));

it("the pointer and find in page tie on the four current places", () => {
  const six = input.revisions.find((revision) => revision.rev === 6)!;
  const revisions = [six, ...laterRevisions(input)];
  const handles = makeHandles(input).filter((handle) => handle.exact === STORAGE);
  expect(handles.length).toBeGreaterThan(0);
  for (const handle of handles) {
    const pointer = revisions.map((revision) => judgeAt(handle, revision, "quote+context"));
    expect(pointer).toEqual(["right", "right", "honest miss", "right"]);
  }
  const search = runAll("find-in-page")
    .filter((answer) => answer.question === "now")
    .sort((a, b) => a.rev - b.rev)
    .map((answer) => answer.score.toLowerCase());
  expect(search).toEqual(["right", "right", "honest miss", "right"]);
});
