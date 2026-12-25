# Review of question 10

Expectation before reading: the tests record what the code did, not what the spec says, and the director's row
claims more than three probes show.

## The answer

The row stands on the number (40 of 41 points open the new program), but change two things: say the example ran on
candidate 2 only, and say that point 0 switches before any move, so only 39 switches carry work from the old
program to the new one. The study's own report still says "works, at all 41 switch points"
(`../study/reservations/maintainer/REPORT.md` lines 7 and 8), and the row should name that as the line to fix.

My expectation was half right. The control does copy the code. The example does not, and the row does not
overclaim the count.

## Each probe

**q10-example: sound.** `switches.test.ts` calls the real `playAcross` and wraps the second `open` in a counter
(lines 17 to 20), so it measures opens and does not copy the condition. The result follows from the code:
`../study/reservations/client/run.ts` switches only at `if (i === at)` inside `for (let i = 0; i < script.length; i++)`,
so `at = 40` never matches. I read that loop and it agrees. Two limits. It runs candidate 2 only, as its note says;
the rival's `change.test.ts` line 12 has the same loop, and `playAcross` does not look at which program it gets, so
the count should be the same there, but no probe ran it. And the worker guessed 39, saw 40, and then wrote 40 into
the test (lines 26 to 28), so the test now records what the code did. That is fair here, because the question is
about what the code does, and there is no spec for the count.

**q10-control: weak.** `control.test.ts` lines 10 to 15 ask whether `n` is in `0..39` for `n` in `0..40`. That is
40 by arithmetic, whatever `run.ts` does. It would stay green if `playAcross` changed. The note says so in its last
line. It only adds that `script.length` is 40 (line 17). The row's "the same count by two plain loops" is true but
reads as a second witness, and it is not one.

**q10-counter: missing.** The row says so. Nothing to check.

## What the row leaves out

- Point 0 closes the old program before it played any move. Whether the old program writes anything on a bare open
  and close is not shown by either probe. So "40 real switches" is 40 opens of the new program, of which 39 come
  after at least one old move.
- Point 40 is a plain run of the old program. `client.test.ts` or `play` likely covers that already, so the 41st
  run adds nothing. The example's note says this is not shown.

## What I ran

Not run. `node_modules` is absent at the root and in `lab/`, and the install would not fit before the stop. I read
`run.ts`, both test files, both notes and line 12 of both `change.test.ts` files.

## What this review cannot show

It cannot show that the example test passes today, or what the old program leaves in the folder at point 0.
