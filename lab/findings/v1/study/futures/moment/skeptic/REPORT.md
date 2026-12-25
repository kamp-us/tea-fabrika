# Skeptic report: the plain handoff as the control

## The answer

A plain written handoff already hands over the exact moment of the decision. A link that is a revision number and a
paragraph number never moves, because a past revision does not change. On this input the control gets all five
history answers right at every revision (20 of 20). It loses only on one thing: "where is that line on the board
now", after the board has changed. There it scores 3 honest misses and no wrong answer, if the note quotes the
words and the reader checks them. Total: 21 of 24.

So the pointer has at most 3 points to win, all on "now" at revisions 7, 8 and 9. Find in page, by hand, wins 2 of
those 3. That leaves ONE answer where a machine pointer can show something no plain control shows: revision 8, the
line appears twice, and the pointer says which one is the decided line and why.

## Counts

Six answers at each of revisions 6, 7, 8 and 9: 24 answers. Right +1, honest miss 0, wrong and confident -3. The
test was fixed first, in [`TEST-FIRST.md`](./TEST-FIRST.md), in its own commit before any code.

| Control                                           | Right | Honest miss | Wrong and confident | Total |
| ------------------------------------------------- | ----- | ----------- | ------------------- | ----- |
| Handoff, reader checks the quoted words (control) | 21    | 3           | 0                   | 21    |
| Same handoff, reader trusts the paragraph number  | 21    | 0           | 3                   | 12    |
| Same handoff, reader uses find in page for "now"  | 23    | 1           | 0                   | 23    |

Every miss and every wrong answer is on "now". Per case:

| "Now" at               | Checks words | Trusts number                | Find in page                    |
| ---------------------- | ------------ | ---------------------------- | ------------------------------- |
| Revision 6             | right        | right                        | right                           |
| Revision 7, MOVES      | honest miss  | wrong (lands on Review line) | right (paragraph 4)             |
| Revision 8, TWICE      | honest miss  | wrong (lands on Review line) | honest miss (two hits, 4 and 6) |
| Revision 9, DISAPPEARS | honest miss  | wrong (lands on Review line) | right (gone)                    |

Run it: from `lab/`, `node findings/v1/study/futures/moment/skeptic/replay.ts` (saved in
[`replay-output.txt`](./replay-output.txt)) and `npx vitest run findings/v1/study/futures/moment/skeptic/` (7 tests
pass). The handoff is [`HANDOFF.md`](./HANDOFF.md); the reader is [`resolver.ts`](./resolver.ts).

## The two smallest cases

**Plain handoff, wrong and confident.** The note says "now at paragraph 3". The board is at revision 7. Paragraph 3
of revision 7 is "Review: ada reviews the release." A reader who trusts the number takes the review line for the
storage decision. One move, one link, one false belief. The fix costs nothing: quote the words in the note and
check them. Then the same case is an honest miss.

**Plain handoff right, quote alone not.** "Storage: keep one file for each note." is on the board in every revision
from 2 to 8. At revision 2 it is ada's suggestion; at revision 3 it is ben's accepted change. Same words. A pointer
that is only a quote cannot say which revision is the moment; one that picks the first match answers "revision 2",
which is wrong and confident. "Revision 3, paragraph 2" is right. The moment is a place in time, and the words do
not carry the time.

## What result of the builder's would beat the control, and what would not

Beats it:

- Total above 23 (the better plain control), with zero wrong and confident answers. In practice that means 24 of
  24: at revision 8 it picks paragraph 4, names paragraph 6 as a copy, and shows a reason a reader can check (for
  example the paragraph's own history from revision 2). And at revision 9 it says "gone", it does not land anywhere.
- It tells suggestion from accepted out of the log itself, not out of words a person typed into the pointer.
  The control's "accepted by ben" is a person's sentence; if the pointer reads it from the log, that is a real gain
  this test does not score (see below).

Does not beat it:

- 21, 22 or 23 with gains only at revisions 7 and 9: find in page does that by hand.
- Any wrong and confident answer, at any total. In particular: a quote selector that takes the first of two
  matches at revision 8, or a position selector that lands on a paragraph at revision 9.
- Right at revision 8 with no reason shown. By the test that is luck and counts as an honest miss.
- Being right on answers 1 to 5. The control is already 20 of 20 there.

## Notes on what I decided

- The handoff is written at revision 6, by a careful person, and is not updated after. A handoff that someone
  rewrites at each revision would score 24, at the cost of a person's time at every change. I did not run that.
- "Appendix" is one paragraph of its own in revisions 8 and 9.
- Formatting removed one space at a line end in `TEST-FIRST.md` after its first commit. No rule or number in it changed.
- The reader's rules are code I wrote, so the "careful" and "trusting" readers are my scripts, not people.

## What this cannot tell us

- Which reader real people are. The gap between 21 and 12 is one habit (check the quoted words). Scripted actors
  cannot show how often people skip it, or whether they would read a pointer's warning at all.
- What people prefer, or how long each way takes them.
- The cost of writing the handoff. Someone has to write it, and write it right. I scored reading only. A pointer
  made by the machine at the moment of the decision may win on that, and this test does not measure it.
- Anything about a bigger board. One decision, four paragraphs, exact repeats. Near repeats (a line reworded) would
  hurt find in page and quote pointers alike, and are not in this input.
- The weight of -3 is my judgment, fixed before the run. At -1 the trusting reader totals 18, still under the
  control; no weight flips the order here.
