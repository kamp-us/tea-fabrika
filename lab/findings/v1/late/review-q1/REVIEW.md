# Review of question 1

Expected before reading: at least one probe's expected value was copied from what the code did, and the director's
row claims more than three probes show.

**Answer: the row stands with two changes. Its example cell should say the rival holds only because the stand-in
save changes the count, and its counter cell should say the host rule was copied by hand and candidate 2 was read,
not run.**

## The probes

- **q1-example: weak.** The input does not ask the question. The "edit" is a second save
  (`q1-example/NOTE.md`, "The gap"), and a save raises the count from 1 to 2. The rival names its `hear` message by
  the count, so a save gives it a fresh id and the one case that breaks it is never reached. The expected values
  do follow from the wanted behavior (`resend.test.ts:35` same reply, `:42` a new id sees `[1, 2]`), not from the
  code. The count check at `:36-37` compares after the save with after the resend, so it only shows the resend
  adds nothing.
- **q1-control: sound, for what it is.** It has a real edit (`control.test.ts:71`), a resend before and after a
  reopen (`:73`, `:75`), and a new id that proves the reply was kept (`:79`). The expected values follow from the
  question. It tests the worker's own notebook, so it says nothing about either lab build. The note says so.
- **q1-counter: sound finding, weak ground.** The expected values are the wanted ones (`counter.test.ts:73-75`),
  and the test fails, so nothing was copied from the code. But the host rule is one line written by hand in the
  test (`counter.test.ts:58`, `hear:${all.length}`), and the notebook is a copy with an added `edit`
  (`:33`). The real `study/notes/rival/open.ts` is not run. `expect(count).toBe(1)` at `:73` can not fail: an
  edit never adds a note and Brief never writes one.

## The director's row

- "Holds on both APIs" is true of the run, and the row does say a save stood in. It leaves out that the stand-in
  hides the rival's weak spot. Add that.
- "With an edit added to the rival's host" says more than the probe shows. The edit was added to a copy of the
  notebook, and the host rule was retyped. Say "in a hand copy of the host rule".
- The row is silent on candidate 2 under a real edit. The counter note says it was read, not run. Say that, or the
  reader takes the refusal as a rival-only fault that was tested on both.
- "The count stays" in the counter cell is true but shows nothing, for the reason above.

## What I ran

No test run. I read the code the probes name. `study/notes/rival/open.ts:42-45` does name the `hear` message
`hear:${notes.length}`, with the comment that notes are only added, so the hand copy at `counter.test.ts:58`
matches the real rule. `study/notes/SPEC.md` has no edit input, as all three notes say. Candidate 2's host writes
the handed notes to a file (`study/notes/c2/open.ts:44`); I did not trace it far enough to confirm it survives an
edit.

This review cannot show that the real rival host refuses the resend when run, that candidate 2 survives a real
edit, or that any of the three tests gives the result its note reports.
