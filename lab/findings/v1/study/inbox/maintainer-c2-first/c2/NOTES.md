# Notes: the change on candidate 2's version

## The answer

- The unchanged client works at every point of its script: 41 switches (after 0 to 40 moves), 41 pass.
- `changeChecks`: 65 of 65. That is 9 checks of the change and the 56 starting checks after a switch.
- `startChecks` on my version alone: 56 of 56.
- Tries: 1. The first run passed everything, 162 of 162. `tsc` was clean too. That state is the commit
  `first attempt, c2`. The code did not change after it.
- I had read the tester's checks before I wrote the code. So "first try" is weaker than for someone who had not.

## My first wrong assumption

I expected saved data and saved messages to be the hard part. I thought that a new field on `result` could make the
old message `r1`, sent again, look like another message under the same id. It does not. The kernel reads the first
message with today's schema and then compares. I found this by reading `accept` in `Process.ts`, not by a red check.

## Size

- Lines, the author's folder against mine: `contract.ts` +20 -4, `program.ts` +48 -6, `open.ts` +3 -3.
- Of these, 7 lines on each side are only paths, since my folder is one level deeper: 2 in `contract.ts`, 2 in
  `program.ts` and all 3 in `open.ts`. The change itself is +64 -6 in two files.
- Files the change needs: 2, `contract.ts` and `program.ts`.
- Touched outside the program: nothing. `open.ts` has new paths only. No library, no API.

## What I did

- A second saved value, `earlier`, holds the outcomes of the attempts before the newest one. The newest attempt's
  number is the length of that list plus 1. A folder from before the change has no `earlier`, so it reads as empty
  and every old build is at attempt 1. There is no migration.
- I did not put the attempts in `Build`. `Build` is both the saved shape and the answer of the question `build`, so a
  new field there would show in an old question.
- `result` picks `taken` or `ready` from `by`.
- An `attempt` above the newest, or one that is not a whole number of 1 or more, is `Stale`. The change says "not the
  newest is `Stale`", and that covers them.
- A `waiting` build that someone holds can be closed only by that person. The starting table says so (`NotYours`), and
  the change keeps the person. No tester's check looks at this, so I added one test for it in `change.test.ts`, after the
  first attempt. It passed with no change to the program. My runs now show 163 tests.

## What I read outside the author's folder, and why

- `SPEC.md`, `CHANGE.md`, `port.ts`, `client/run.ts`, `tester/checks.ts` (most of it) and
  `tester/controls.test.ts`: the task.
- `candidate2/kalfa.ts` and `candidate2/pages.ts`: the API and its examples.
- `lab/findings/v1/test/kit.ts`: `open.ts` uses it.
- `lab/findings/author/kalfa.ts`: candidate 2 is a thin layer on it, and I wanted to see what a new input does to the
  record.
- `lab/candidates/joined/kalfa/State.ts`: does a new saved value need a migration? No.
- `lab/candidates/joined/kalfa/Process.ts`, about 40 lines: is an old message id still the same message after its
  payload got a field? Yes.

## What the author did

- Helped: the comment on top of `contract.ts` says how to add an input, a question and an announcement. It was right.
- Helped: `open.ts` knows no rule of the inbox. It says that a new input needs no change there. That was right.
- Helped: the note that the order of the `if` lines is the order of the failure table. I put `Stale` in its place.
- Helped: failures come before every write, and one `find` and one `put` serve every handler.
- Hurt a little: one schema, `Build`, for what is saved and what is answered. See above.
- Hurt a little: `result` wrote the state `ready` as a fixed word. That was right before the change.

## Four kinds of trouble

- A missing feature of the API: none for this change.
- An awkward API: nothing in candidate 2's own files says what happens to saved data and to old message ids when a
  program changes. I had to go two layers down to learn that both are safe.
- An author's mistake: none found.
- A wrong check: none found. One gap: no check closes a build that is waiting again and still held.

## What this cannot tell

- It does not test a change that must rewrite saved data. Mine only adds.
- Two saved values per build are kept in step by one handler (`again`). Nothing but that handler guards it.
