# Follow-up on question 8

Guess, written before any run: both hold. After Undo of the hand-typed `report` the job reads `running` again, and
after the worker's late answer there are exactly 2 `ended` events for the one run of outside work.

## What ran

Command, from `lab/`: `npx vitest run findings/v1/late/follow-q8/`

Not run. The hard stop came about 3 minutes after the start, before the setup steps (`pnpm install`, `npm install`,
the four `setup.mjs` scripts) could finish. So [`follow.test.ts`](./follow.test.ts) is unrun, and whether the two
things hold is still open: the guess above is only a guess.

The test finds `ended` events by looking for the word `ended` anywhere in each flattened event. That match is loose
and was not checked against real output, so the counts (1 after `report`, 2 at the end) may need a tighter filter.

What it cannot show, even once run: it is one ordering (worker held, hand-typed `report`, Undo, late answer) in one
layer (`resend`), so it says nothing about other orderings or other layers.
