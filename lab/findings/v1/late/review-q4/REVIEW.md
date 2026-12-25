# Review of question 4

First guess, written before reading: at least one probe's expected value was copied from what the code did, and the
RESULTS row claims more than the three probes show.

## The answer

The row stands ("Lacks"), with two changes: say that the `position` pointer is also wrong (it answers `here` at
place 1, the Undo line), and drop "scored wrong and confident by the builder's own judge" as proof, because that
judge cannot see a reworded line at all.

The first guess was half right. No expected value was copied from the code in a way that hides anything. The row
does lean on one weak score.

## Each probe

**q4-example: sound.** `reworded.test.ts:31-34` rewords only the line at place 3 of revision 8 and leaves the copy
at place 5, which is the question. The expected result at line 49 (`not` the copy) comes from the wanted behavior,
not from the code, so the two failures are the finding. One weak spot: for `position` the same line passes while
the pointer is wrong. It says `here` at place 1, which holds another line. The NOTE says so (lines 27 to 29), the
test does not assert it.

**q4-control: sound, but it shows little.** `control.test.ts:35` looks up by the id the test itself gave, and line
29 rewords by that same id, so test 1 is true by how it is built. It shows an id works if the id lives through the
reword. It does not show that an editor keeps the id. The NOTE says this in its last part. Test 2 (lines 42 to 48)
is the control's own exact-match search, not the lab's code; the row's words "a search for the old words finds only
the copy" are fair for that. The prediction named line number and section, the build used an id; the NOTE owns up
to the switch.

**q4-counter: sound on the pick, weak on the score.** The input test (lines 35 to 40) proves the case. The
`toEqual({ say: "here", at: copy })` at line 47 is what the code did, and the NOTE says so, but it also follows
from the code: `moment.ts:80` returns on `found.length === 1` before the neighbor check at lines 81 to 85. I read
that line and the row's "returns a single match before it looks at the neighbors" is true. The weak part is lines
44 and 48. `truth` (`moment.ts:108-112`) finds the line by its exact old words, so for a reworded line it gives
`null`. Then `judge` (`moment.ts:119`) calls any `here` wrong, even one at place 3, the right line. So "wrong and
confident" here says nothing a correct pointer could escape. The pick of place 5 is the proof, not the score. The
`position` test (lines 53 to 58) only asserts "not the copy", which a wrong answer passes.

## The director's row

- "Picks the copy and is sure", for quote with or without neighbors: shown by both the example and the counter.
- "Returns a single match before it looks at the neighbors": true, `moment.ts:80`.
- Missing: the `position` pointer is wrong too. No strategy in the lab's code finds the reworded line.
- The counter cell rests on the judge. Say "picks place 5, the copy" and leave the score out, or note that the
  judge's truth is also by exact words.
- The summary's "needs a small thing: an id" is a step past the probes. No probe put an id into `moment.ts`, and
  no probe tried the other small fix (check the neighbors on a single match too).

## What I ran

From `lab/`, after `npm install` only (the tests need no setup script):
`npx vitest run findings/v1/late/q4-counter findings/v1/late/q4-example`, vitest 5.1.2, at 07:46 UTC.
Saw: counter 3 of 3 pass; example 2 pass, 2 fail (`quote` and `quote+context` both `{"say":"here","at":5}`, with
line 3 and copy 5). This matches both NOTEs. The control was not run.

## What this review cannot show

It cannot show that an id or a neighbor check on a single match would close the gap in the lab's code, since nobody
built either there, and it rests on one made-up board with one rewording.
