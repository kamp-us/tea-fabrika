# Review of question 5

**Answer: the row stands, with one change.** "Lacks" is right for the path tested, but the row should say the
outside call was a raw `Effect.sync` inside the step, and that the lab's declared door for outside work
(`lab/findings/v1/w-outside/`) was not tried in a preview.

What I expected to find wrong, written first: the probes' expected values were copied from what the code did, and
the row claims more than three single tests show. The first half was wrong. The second half holds in part.

## Each probe

- **`q5-example`: sound, with a limit.** The expected value follows from the brief's row, not from the code:
  `expect(real.length).toBe(0)` at `preview.test.ts:59`, and the test is red, as the note says. The input does ask
  the question: an original, a copied folder, proposed code, one save, then stop and delete
  (`preview.test.ts:41-52`). The limit is `preview.test.ts:31`. The outside call is a plain `Effect.sync` push
  that the worker wrote into the step. No host could hold that back, so the test shows "a raw side effect in a
  step escapes", not "the lab has no way to keep preview work local". The note says this itself (`NOTE.md:30-31`).
  One small thing: the test asks the original nothing while the preview is open, so `kept` at line 58 only shows
  that two folders are two folders.
- **`q5-control`: sound, but thin.** It uses the study's `input.json` and passes the sender as an argument
  (`control.test.ts:15-18`, `:32`). It checks the outbox held 1 before the reject (`:34`) and that the recorder
  can count (`:45-46`), so the 0 is not empty. It shares no code with the lab, and the note says so
  (`NOTE.md:26-27`). The row's words for it ("handed in as an argument, a local one for the preview: 0") match.
  It only shows the idea works in 47 lines of plain code. It does not show what it would cost in candidate 2.
- **`q5-counter`: weak.** The expected value is what the code did: `toEqual(["pay rent"])` at
  `counter.test.ts:26`. The brief allows a counter to assert the break, so that is fair, but then it is the same
  finding as the example, not a new one. It is weaker as a preview: there is no original and no copy
  (`counter.test.ts:18-20`), so it is "run proposal B once and delete the folder". Proposal B calls the recorder
  directly (`study/futures/two-futures/skeptic/proposalB.ts:145`), so the result was sure before the run. The
  note's first guess (a fork, a captured sender, work started before the reject, `NOTE.md:4`) was never tried,
  because the plain path already broke.

## The director's row

The row's three cells match the probes: 1, 0, and "one save in a preview, on an empty folder". It does not say
more than the numbers. It says less than the notes on one point. All three probes, and the study they lean on,
reach the recorder the same way. The study's own report says candidate 2 "may have a better door" and that
`w-outside` was not read (`study/futures/two-futures/builder/REPORT.md:82-86`). So example and counter are one
observation, seen twice, of one path. "Lacks" should read "Lacks, for a call made straight from the step".

## What I ran

Not run. I had seven minutes and read the six files, `proposalB.ts` and the study's report. The red and green
results above are the workers' own words, not mine.

## What this review cannot show

It cannot show whether a preview of a program that sends its outside work through the `w-outside` door would keep
the recorder at 0, because nobody wrote that test and I ran none.
