# q10-example

Prediction: the client script has 40 moves and the count of real switches is below 40, because the last point stays in place.
I expect the example to pass on the code as it is, with a count of 39.

## What ran

Command, from `lab/`: `npx vitest run findings/v1/late/q10-example`

Result: 1 test file, 1 test, passed (3.3 s).

The test is `switches.test.ts`. It plays the unchanged client with `playAcross` on candidate 2, first version to
changed version, at every point `n` from 0 to 40, the same loop as `maintainer/c2/change.test.ts`. It wraps the
second `open` in a counter that sends nothing.

What I saw:

- The script has 40 moves. The loop has 41 points.
- Points 0 to 39 each open the second program once. Point 40 opens it 0 times, because `playAcross` only switches
  when `i === at` inside a loop that ends at 39.
- So the count of real switches is 40, not 41. Every one of the 41 plays had no differing move.
- Point 0 switches before any move was played, so it is a real open of the second program on an empty folder.

My prediction of 39 was wrong. The count is 40. The claim in the brief holds on the code as it is.

Setup note: the lab setup in the brief was not enough on a fresh box. The test first failed with
`Cannot find package 'fast-sha256'` from `kalfa/ledger`. It passed after `pnpm install --frozen-lockfile` at the
repo root. The existing `maintainer/c2/change.test.ts` failed the same way before that install.

What this cannot show: it counts opens on candidate 2 only, not the rival, and it does not show that point 40
tests anything the plain run without a change does not.
