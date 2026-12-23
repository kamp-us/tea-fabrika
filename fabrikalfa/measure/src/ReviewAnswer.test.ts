// A1 and A2: what a comment says as a review answer, and which commit it read. The real texts are cut to the lines that
// matter. A wrong commit makes an open pull request wait for the wrong thing, so a text that leaves a doubt gives none.
import { describe, expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Option, Schema } from "effect";

import { readAnswer } from "./ReviewAnswer.ts";

const check = { arbitrary: { runs: runsFor({ fast: 100, full: 2000 }) } };

const Hex = Schema.Literals([..."0123456789abcdef"]);
/** A commit's id, whole or cut short, with a letter in it: digits alone could be a comment's own number. */
const Commit = Schema.Tuple([
  Schema.Literals([..."abcdef"]),
  Schema.Array(Hex).check(Schema.isMinLength(6), Schema.isMaxLength(39)),
]);
const id = ([letter, rest]: typeof Commit.Type) => `${letter}${rest.join("")}`;

const commitIn = (text: string) =>
  Option.getOrUndefined(Option.flatMap(readAnswer(text), ({ commit }) => commit));
const saysIn = (text: string) =>
  Option.getOrUndefined(Option.map(readAnswer(text), ({ says }) => says));

/** Ways to say it that leave no doubt. `mine` is the commit that was read, `other` one that was not. */
const SETTLED: ReadonlyArray<(mine: string, other: string) => string> = [
  (mine) => `Reviewed head \`${mine}\` against the plan.`,
  (mine, other) => `**Reviewed head:** \`${mine}\`, from merge base \`${other}\`.`,
  (mine, other) => `Reviewed the whole diff against main at ${other}, on head ${mine}.`,
  (mine) => `Head reviewed: [${mine}](https://github.com/o/r/commit/${mine}). No plan.`,
  (mine) => `Reviewed: the last commit, ${mine}, against the text. There is no plan.`,
  (mine, other) => `Rechecked: ${mine}, the one commit after ${other}, and the text.`,
  (mine, other) => `Reviewed: ${other}..${mine}, two commits.`,
  (mine, other) => `Review of \`${mine}\`, \`${other}..${mine.slice(0, 7)}\`, part of the ticket.`,
  (mine, other) => `**Recheck at ${mine}.** I read ${other} and the merge of main.`,
];

/** Ways that name a commit, or several, without saying which one was read. */
const DOUBTFUL: ReadonlyArray<(one: string, two: string) => string> = [
  () => "I read the whole change. Departures: none.",
  (one, two) => `Reviewed heads: ${one} in full, then ${two}, which only merges main.`,
  (one, two) => `Reviewed: the whole diff from merge base ${one} to ${two}, with the merge ${one}.`,
  (one, two) => `A short look at the two joins, \`${one}\` and \`${two}\`.`,
  (one, two) => `Recheck at head ${one}, it was head ${two} before.`,
  (one) => `Reviewed the whole diff from merge base ${one}.`,
  (one) => `I reviewed the whole diff against main at \`${one}\`.`,
  (one) => `A fault remains. [The walk](https://github.com/o/r/blob/${one}/a.ts#L250) is wrong.`,
  () => "Reviewed after comment 7965765055 and run 20431234567.",
];

describe("A1, the commit an answer read is the one its text settles, or none", () => {
  it.prop(
    "a text that settles it gives that commit, whatever stands after it",
    { mine: Commit, other: Commit, later: Commit, more: Schema.Boolean },
    ({ mine, other, later, more }) => {
      const [read, base] = [id(mine), id(other)];
      // Two ids that begin alike are one commit, cut short twice.
      if (read.slice(0, 7) === base.slice(0, 7)) {
        return;
      }
      for (const say of SETTLED) {
        const after = more ? `\n\n## Findings\n\n1. Since ${id(later)} the read is slow.` : "";
        expect(commitIn(`merge-ready; findings: 0\n\n${say(read, base)}${after}`)).toBe(read);
      }
    },
    check,
  );

  it.prop(
    "a text that names several, none, or only what it was compared with gives none",
    { one: Commit, two: Commit },
    ({ one, two }) => {
      const [left, right] = [id(one), id(two)];
      if (left.slice(0, 7) === right.slice(0, 7)) {
        return;
      }
      for (const say of DOUBTFUL) {
        expect(commitIn(`changes: 1; findings: 1\n\n${say(left, right)}`)).toBeUndefined();
      }
    },
    check,
  );

  it.each([
    [
      "4317 at 14:40, two heads",
      "`merge-ready; findings: 2` (both optional)\n\nReviewed heads: 0f567abe074473cac75fc54afbe755b1e6d09d5e in full, then 67c0648c0b3fed40361e2128ce476d451e219178, which only merges main into it. Plan: [the plan](https://github.com/kamp-us/tea-fabrika/issues/4255#issuecomment-7951533799).",
      undefined,
    ],
    [
      "4306 at 13:31, a range",
      "changes: 1; findings: 6\n\n**Reviewed:** 6c408ad..d7d2e6c, two commits, before this pull request opened.\n**Departures: none recorded.**",
      "d7d2e6c",
    ],
    [
      "4306 at 13:36, a sentence that ends in bold",
      "merge-ready; findings: 4\n\n**Recheck at 93169f0.** I read a7f62ac and the merge of main (93169f0). Against main the pull request holds its own 11 files only.",
      "93169f0",
    ],
    [
      "4286 at 12:38, a merge base, then the commit and its parts",
      "changes: 3; findings: 6\n\n**Reviewed:** the whole diff from merge base 93f73b3 to c928b8a, with the `kalfa/ci` half (dbbd107, 7e9b3c3) and the merge 932a836. The branch moved to c51317e while I worked.",
      undefined,
    ],
    [
      "4066 at 12:47, a head that was not reviewed, in a later sentence",
      "changes: 3; findings: 1\n\nFresh review of the whole change at `bdf2bcef6d12aa9747a6e01998f82d6689f1a8cf` against its merge base with main, `8a0550ec8`. GitHub still showed head 8f6822439 when I read it, so this answer is for the local commit only.",
      undefined,
    ],
    [
      "digits alone, after the word head",
      "merge-ready; findings: 0\n\nReviewed head 1234567. Plan: 7965765055.",
      "1234567",
    ],
  ] as const)("pinned: %s", (_name, text, commit) => {
    expect(commitIn(text)).toBe(commit);
  });
});

describe("A2, what is a review answer", () => {
  it.each([
    ["the first words", "merge-ready; findings: 0", "merge-ready"],
    ["in bold or as code", "**`changes: 2; findings: 4`**\n\nReviewed.", "changes"],
    [
      "4168, under a heading",
      "## Review of the fix for [a ticket](https://github.com/o/r/issues/1)\n\n`changes: 1; findings: 5`\n\nHead reviewed: `01236e60fb2a40fc8b9915c5d4415ac2d2bdc4f4`.",
      "changes",
    ],
    [
      "4186, under a note",
      "Posted by the lead for the reviewer. Reviewed head: a0335ee649b1b13be97c093f89ca2ddd9c59373b. No plan (Markdown only).\n\n**merge-ready; findings: 5** (all optional).",
      "merge-ready",
    ],
    [
      "4186 with GitHub's other line ends",
      "A note.\r\n\r\nmerge-ready; findings: 5",
      "merge-ready",
    ],
    ["further down it is a quote", "A note.\n\nAnother.\n\nmerge-ready; findings: 5", undefined],
    [
      "words under a note that only begin so",
      "Fixed.\n\nmerge-ready is what I hope for",
      undefined,
    ],
    ["inside a sentence", "I think this is merge-ready; findings: 0", undefined],
    ["a count is missing", "changes: some", undefined],
  ] as const)("pinned: %s", (_name, text, says) => {
    expect(saysIn(text)).toBe(says);
  });

  it("pinned: the note above names the commit too", () => {
    expect(
      commitIn(
        "Posted by the lead. Reviewed head: a0335ee649b1b13be97c093f89ca2ddd9c59373b. No plan.\n\n**merge-ready; findings: 5**",
      ),
    ).toBe("a0335ee649b1b13be97c093f89ca2ddd9c59373b");
  });
});
