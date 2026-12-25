# Review of question 7

Expected before reading: at least one probe's expected result copies what the code did, and the director's row
claims more than three single tests show.

## The answer

**The row stands.** One change: the counterexample cell should say it is the same finding as the example, not a
second one, and the summary's "a read that can fail" is not shown to be a small thing.

## Each probe

- **q7-example: sound.** The input asks the question: `read("words", { id: 99 })` after one saved note
  (`q7-example/nonote.test.ts` line 23). The host result follows from the wanted behavior. The second test expects
  `null` (line 33), which is what the code did, but the note calls it the gap and does not pass it off as wanted.
  It matches the code: `study/notes/maintainer/c2/notebook.ts` lines 33 to 34 declare `NullOr(Array(String))`, and
  `open.ts` line 63 makes `NoNote` by hand. Limits: one missing id, and the program read goes through an `as any`
  cast (line 32), so the types say nothing there.
- **q7-counter: weak.** The test asserts one thing at the host, the answer for id 99 (`counter.test.ts` line 38).
  The other ten rows of the note's table are printed, not asserted, so a rerun cannot fail on them. The
  `__proto__` row is lost, as the note says. The "smallest counterexample" (line 47) is the example's second test
  again, word for word in effect. It is not a new break. The edge it predicted (odd ids) did not break; the note
  says so, which is honest.
- **q7-control: sound, but narrow.** The input asks the question (`control.test.ts` line 23) and the compiler check
  is real (line 34, `@ts-expect-error`, plus the `tsc` run in the note). Two gaps from the lab's shape: its
  `NoNote` carries an `id` where the lab's carries `data: {}`, and its ids are strings where the lab's payload is a
  number. Neither changes the answer. It never crosses a program boundary, as its note says.

## The director's row

"In part. Typed at the host, `null` inside the program. The tag is a plain string in the host": all three parts
are shown by the example and by `open.ts` line 63. The control cell is shown. The counterexample cell is true but
repeats the example cell.

The summary above the table says more than the probes show. It says each behavior "needs a small thing", here "a
read that can fail". No probe tested that. The example dropped its one try at it. And
`study/notes/maintainer/c2/NOTES.md` lines 14 to 21 record that a declared error on a read was tried and the API
would not take it. So the gap is in `candidate2/kalfa.ts`, and its size is not known from these probes.

## What I ran

Not run. Seven minutes were left, less than the setup takes. Every claim above is from reading the test files and
the code they name.

## What this review cannot show

It cannot show that the tests pass as the notes say, or how hard it is to let a read on `candidate2/kalfa.ts` carry
a declared error.
