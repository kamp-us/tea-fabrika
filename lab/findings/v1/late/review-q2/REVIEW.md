# Review of question 2

Expectation before reading: at least one probe wrote down what the code did, not what the spec says, and the
director's row claims more than the probes show.

## The answer

The row stands with two words changed: the example shows "the first version opens again", not "writes nothing", and
the counterexample shows "a step that reads the new state **and writes another state** closes the way back", not any
step that reads it.

My expectation was half right. No probe copied the code's answer. The row does say a little more than the probes show.

## Each probe

**q2-example: sound, one gap.** The input asks the question: the first version claims, the changed version only
reads `waiting` and `holder`, the first version opens again (`q2-example/example.test.ts` lines 18 to 46). The
expected result is the wanted behavior from `BRIEF.md` row 2, set before the run, so it does not come from the code.
The gap: the test never looks at the saved files. It shows the first version opens, not that the read wrote nothing.
`RESULTS.md` row 2 says "a read through the port writes nothing". Only the control checks bytes
(`q2-control/control.test.ts` line 63). Say "the first version opens again" in the row.

**q2-control: sound, but narrow.** The test asks the question on a hand-made file and checks the bytes are the same
(lines 57 to 68). The first version's refusal rule is written by the worker (line 25), so the pass is by
construction, as the note says. The control's new version has no step that reads the default and writes another
field. Its only write, `wait`, saves `{ holds, line }` together (line 48). A `cancel` built the same way would save
`line` too and the first version would refuse it. So "the plain control holds" is true only for pure reads. It does
not show that the counterexample's case comes for free.

**q2-counter: the finding is sound, the test is weak.** The inputs are right. Try B is `claim` then `cancel` by the
same person (lines 17 to 20). I read `study/reservations/maintainer/c2/program.ts` lines 105 to 122: with nobody
waiting, `cancel` calls `State.get(waits)` at line 109 and never `State.update(waits)`. So the refusal comes after a
read alone of the new state, inside a step that writes `holds`. That matches the note. The expected result (every
try opens) is the wanted behavior, not the code's answer. Three weak points:

- The test has one loose check for all six tries (line 54). Which tries open and which are refused lives only in the
  console log and the note's table. A change that flipped A or D to refused would look the same: 1 failed.
- The comment at line 53 says the check covers tries that never wrote a value other than the default. Try E wrote
  one (`wait` at line 30). E is a different question: a state that was used and then emptied. It should not count
  toward row 2.
- No try reads the new state in a step that writes nothing. The note says so. Try C fails at `Free` before it
  reaches `waits` (`program.ts` line 86). So the probes cannot tell "a read in a step saves the state" from "a read
  in a step that also writes saves the state". The row's bold sentence picks the first. The note's own words are the
  second: "a read inside an input that writes something else".

## The director's row

- Example cell: says more than shown, see above.
- Control cell: fine, with the limit above.
- Counter cell: the list of tries matches the note (B refused; A, A2, C, D fine). The bold sentence is wider than
  the proof. A2 also fits the narrow reading: `claim` writes `holds` and never reads `waits`, and it opens.
- The header says every test was run again from the merged tree. I could not check that.

## What I ran

Not run. The clone had no `node_modules` and the hard stop left about five minutes. I read the three notes, the
three tests, and `program.ts` lines 84 to 122.

## What this review cannot show

It cannot show that the tests give the results the notes report, nor why the kernel saves a state that a step only
read, since I ran nothing and did not read the kernel.
