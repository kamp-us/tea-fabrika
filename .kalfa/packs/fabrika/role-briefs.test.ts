// A2 of ticket 4442: the three role briefs of this pack are ones a project can use, so a bad one stops its own pull request. Their words are a
// person's to choose, so no law reads them.
import { expect, it } from "@effect/vitest";

const files = Object.entries(
  import.meta.glob(["./role-briefs/**"], { query: "?raw", import: "default" }),
);

// Plants: empty `builder.md`; save `planner.md` in another encoding; add a file for a role that no program has.
it("A2 the pack has one role brief for the planner, the builder and the reviewer, each of them plain text with words in it", async () => {
  expect(files.map(([path]) => path).toSorted()).toEqual([
    "./role-briefs/builder.md",
    "./role-briefs/planner.md",
    "./role-briefs/reviewer.md",
  ]);
  for (const [path, load] of files) {
    const text = await load();
    expect(text.trim(), path).not.toBe("");
    // What a reader puts in the place of bytes that are no UTF-8.
    expect(text, path).not.toContain("\uFFFD");
  }
});
