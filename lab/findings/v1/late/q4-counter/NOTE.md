# q4-counter

Prediction: a pointer that finds a decision's line by its words will pick the appendix copy once the line is
reworded, because the copy is then the only exact match. A pointer held by position or id will not.

## What ran

Command, from `lab/`: `npx vitest run findings/v1/late/q4-counter`. Result: 1 file, 3 tests, all pass.

The counter is found. The input is the study's revision 8 (the storage line, then "Appendix" and its copy) with one
change: the line is reworded to "Storage: one file per note." and the copy is left as it was.

- `quote` and `quote+context` in `study/futures/moment/builder/moment.ts` both answer `here` at the appendix copy.
  The builder's own `truth` says the line is not on the board, so `judge` scores it "wrong and confident".
- The cause: `resolve` returns the match when there is exactly one, before it looks at `prefix` and `suffix`. With
  the line reworded the copy is the only exact match, so the context check never runs.
- `position` does not pick the copy here. It points at the old place, which holds other words now, and it does not
  check them. That is luck of place, not a guard.

The test asserts the break as seen, so it passes while the gap is open and fails once the pointer is fixed.

## What this cannot show

It is one made-up board and one rewording. It does not show how often this happens on real boards, and it does not
test any fix (for example checking the context on a single match too).
