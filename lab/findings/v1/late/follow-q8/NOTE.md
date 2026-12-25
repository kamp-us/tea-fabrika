# Follow-up on question 8

Guess, written before any run: both hold. After Undo of the hand-typed `report` the job reads `running` again, and
after the worker's late answer there are exactly 2 `ended` events for the one run of outside work.

## What ran

Command, from `lab/`, after the setup steps: `npx vitest run findings/v1/late/follow-q8/`

Saw: 1 test file passed, 1 test passed, at 07:51 UTC, run once. So both hold in [`follow.test.ts`](./follow.test.ts):
Undo of the hand-typed `report` answers `undone` and the job reads `running` again, and after the worker's late
answer the job is `done`, the worker ran once, and there are exactly 2 `ended` events (1 before the Undo).

Weak spot: the test finds `ended` events by looking for the word `ended` anywhere in each flattened event. The
printed events were not read by eye in this run, so the match could count an event that only mentions the word.

What it cannot show: it is one ordering (worker held, hand-typed `report`, Undo, late answer) in one layer
(`resend`), run once, so it says nothing about other orderings, other layers or flakiness.
