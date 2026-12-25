# Review of question 8: Undo never says it took back work that already ran outside

Expected before reading: at least one probe wrote down what the code did, not what the spec says, and the director's
row claims more than the three probes show.

## Answer

The row stands as "in part", but change the counter cell: the probe undoes a result the caller typed in by hand
while the worker was still held, and the `running` state and the second `ended` event are printed, not asserted.

## The probes

- **Example: sound, narrow.** [`q8-example/example.test.ts`](../q8-example/example.test.ts) lines 21 to 22 expect
  `Blocked`, of `start`, reason `asked`. That follows from the code's own stated rule in `../edits/lib/Scoped.ts`
  line 26 ("no command takes it back") and lines 213 and 298. The input does ask the question: the worker ran once
  and the job is `done` before Undo is tried (lines 16 to 18). Weak spot: lines 25 to 28 try four made-up names
  only, and `.catch(() => "refused")` would also pass on any error. The row's "never `undone`" is four names on one
  page, not "never".
- **Control: sound for what it is, and it is little.** [`q8-control/control.test.ts`](../q8-control/control.test.ts)
  imports no lab code. The worker wrote both the model and the expected answers (lines 44 to 58), so it can only
  agree with itself. It shows the rule is easy to state. It shows nothing about `Scoped.ts`. The row's control cell
  says this fairly ("steps marked local or outside"), but a reader may take "81 scripts" as 81 runs of the lab. It
  is not.
- **Counter: weak.** [`q8-counter/counter.test.ts`](../q8-counter/counter.test.ts). Three faults.
  1. The input does not quite ask the question. The worker is held (line 17) until after the Undo (lines 31 to 35).
     So at the time of the Undo the outside work has been asked for, not finished. The question says "already ran".
  2. `report` (line 28) is sent by the test, with size 5. The worker's real answer is size 100. So Undo took back a
     local note that a caller typed, not the outside work and not the worker's result. Whether that breaks "never
     says it took back work that ran outside" is a reading of the question, wider than the rule in `Scoped.ts`
     line 26, which is only about the step that asked. The NOTE says as much in its last section. The row does not.
  3. The only failing assert is line 44, `undo` is not `undone`. The job reading `running` again and the second
     `ended` event are in `console.log` output (line 41) and in the NOTE, not in an assert. The row states both as
     fact. They may be true, but the test would pass or fail the same without them.
  The double `ended` for one run is the more real finding, and it is about events, not about what Undo says. It
  belongs in its own row or question.

## The director's row

"In part" is fair. The example cell should say "four made-up names, one page". The counter cell should say: "a
caller's hand-written `report` can be undone while the worker is still held; the note reports `running` again and a
second `ended`, neither asserted".

## What I ran

Not run. The box had no `node_modules` at 07:46 UTC and the hard stop is 07:52. All of the above is from reading
the notes, the three test files and `Scoped.ts` lines 26, 100, 213 and 298.

## What this review cannot show

It cannot show that any of the three tests gives today the result its NOTE reports, or that the second `ended`
event is real, since nothing was run.
