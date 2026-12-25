import { expect, test } from "vitest";
import { resolve as before } from "../../study/futures/moment/builder/moment.ts";
import { type Handle, resolve as after } from "./moment-mended.ts";

const S = "Storage: keep one file for each note.";
const handle: Handle = { exact: S, prefix: "A", suffix: "B", position: 1, rev: 6, kind: "accepted", by: "x", step: 0 };

test("reworded line, copy kept: the mend says cannot tell, not here at the copy", () => {
  const revision = { rev: 8, paragraphs: ["A", "Storage: one file per note.", "B", "Appendix", S] };
  expect(before(handle, revision, "quote+context")).toEqual({ say: "here", at: 4 });
  expect(after(handle, revision, "quote+context")).toEqual({ say: "cannot tell", candidates: [4] });
});

test("worse: the line stays, a neighbor is reworded, and the mend no longer finds it", () => {
  const revision = { rev: 7, paragraphs: ["A, reworded", S, "B"] };
  expect(before(handle, revision, "quote+context")).toEqual({ say: "here", at: 1 });
  expect(after(handle, revision, "quote+context")).toEqual({ say: "cannot tell", candidates: [1] });
});
