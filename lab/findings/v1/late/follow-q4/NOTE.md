# follow-q4

Guess: checking `prefix` and `suffix` on a single match too will stop the wrong `here` at the appendix copy, keep
revisions 6 to 9 as they were, and get worse when the right line stays but a neighbor paragraph changes.

## What ran

Command, from `lab/`, after `npm install`: `npx vitest run findings/v1/late/follow-q4/`. Result: 1 file, 2 tests,
both pass.

The mend is in `moment-mended.ts`, a copy of the builder's `moment.ts` with one line changed: a single match no
longer returns `here` before the neighbor check. Both tests use one hand-made handle for the storage line (neighbors
"A" and "B"), not the builder's input.

- Reworded line, copy kept: before the mend `quote+context` says `here` at the appendix copy. After it says
  "cannot tell". Wanted, and seen.
- Worse case, found: the line stays in place and the paragraph above it is reworded. Before the mend the answer is
  `here` at the right place. After it is "cannot tell". A right answer became an honest miss.
- Revisions 6 to 9 of the builder's replay: not run. The hard stop at 07:54 UTC left no time to load the builder's
  input. By reading only: at revision 7 the storage line moves to the end, so its neighbors change and the mend would
  likely turn that "right" into "cannot tell". That is a guess, not a result.

## What this cannot show

Two made-up boards with one handle. It does not show whether the builder's revisions 6 to 9 keep their answers, nor
how often a neighbor changes on a real board, which is what decides if the mend costs more than it saves.
