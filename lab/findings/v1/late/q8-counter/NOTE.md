# q8-counter

Prediction: Undo reports honestly for work it knows ran outside, so the plain case holds.
I expect a break when the outside work runs through a path Undo does not record, such as a nested scope or a late effect.

## What I ran

Setup: `cd lab && npm install`, the four `setup.mjs` scripts from the brief, and one extra step the brief does not
name: `pnpm install --frozen-lockfile --filter @kalfa/ledger...` at the repo root. Without it every lab test fails on
`Cannot find package 'fast-sha256'`.

Command, from `lab/`: `npx vitest run findings/v1/late/q8-counter`

Result: 1 test, 1 failed, on purpose. The test is [`counter.test.ts`](./counter.test.ts). It asserts the wanted
behavior and the lab's code breaks it.

## The counter

The input is three moves on the `Deploys` page of `w-outside`, with the worker held so its own answer comes late:

1. `start {what: "site"}`. The step asks for outside work. `nextUndo` says `Blocked, asked`. This part holds.
2. `report {job: 1, size: 5}`. A plain input writes the result of that same work: `done`, and one `ended` event.
3. `nextUndo` now says `Ready, of: report`. `undo` answers `undone`. The job reads `running` again.

Then the worker is let go. Its answer lands, the job is `done` with size 100, and a second `ended done` event is said.
The worker ran once (executions: 1). So one piece of outside work got two `ended` events, and between them Undo told
the caller `undone` for a result of work that had already run.

Why: `Scoped.ts` marks a step `asked` only when the step itself has requests (`step.requests.length > 0`). A later
step that records the outside work's result, or says an event about it, has no request, so it goes back like any edit.
My prediction held: the plain case is blocked, and the break is on a path the block does not see.

## What this cannot show

It cannot show that a real caller reads `undone` of `report` as "the deploy was taken back". It shows one page, one
worker that remembers ids, one run, and it does not try the `refuse` policy, Redo, or a result written by the worker
itself (a `late` step).
