# The control: a plain copy and a diff

**Answer.** On this input, a copy and a diff cannot get all four counts right. The best a person can do today
(option b) keeps cy's 2 edits and ends with the right notebook, but it costs 10 steps by hand, does the pin a
second time, and has already sent 1 real request to the spell checker that nobody can take back. The other two
options are worse: (a) loses cy's 2 edits with no warning, and (c) cannot be done by a person at all, because the
saved record is one binary file. So the control can be beaten. It is beaten only by the counts in
[`TEST-FIRST.md`](./TEST-FIRST.md), which was committed alone before any code.

Run it from `lab/`: `npx vitest run findings/v1/study/futures/two-futures/skeptic/`. It prints each move and each
count. A saved run is in [`replay-output.txt`](./replay-output.txt). The test kit needs Vitest, so the replay is a
test file, not a bare script. The code: [`play.ts`](./play.ts), [`proposalA.ts`](./proposalA.ts),
[`proposalB.ts`](./proposalB.ts), [`replay.test.ts`](./replay.test.ts).

## The three ways to adopt A, scored by the test

| Count (right answer)                      | (a) keep copy A, drop the original | (b) A's code on the original, pin again | (c) diff and merge the records |
| ----------------------------------------- | ---------------------------------- | --------------------------------------- | ------------------------------ |
| 1. Cy's edits kept (2)                    | 0 of 2                             | 2 of 2                                  | cannot be done                 |
| 2. Moves done again by hand (0)           | 0                                  | 1 (the pin)                             | cannot be done                 |
| 3. Real requests the recorder saw (0)     | 1                                  | 1                                       | 1                              |
| 4. Left of B after the restart (0)        | 0 folders, after 1 `rm` by hand    | 0 folders, after 1 `rm` by hand         | the same                       |
| 5. Steps by hand                          | 9                                  | 10                                      | no person can finish it        |
| 6. Silent wrong answers on this input (0) | 1 (cy's edits vanish, no warning)  | 0 here, 1 in each near case below       | not reached                    |
| Final notebook right?                     | no                                 | yes                                     | no                             |

Where the numbers come from:

- **(a)** After the swap the notebook reads `2:call the plumber (pinned), 1:buy milk`. Note 3 "water the plants" is
  gone and note 1 is active again. Nothing warned. Steps: 2 copies, 2 starts, stop the original, move copy A over
  it, start, remove copy B, restart.
- **(b)** After the restart the notebook reads `2:call the plumber (pinned), 3:water the plants`. That is right. The
  steps: 2 copies, 2 starts, stop the original, start A's code on its folder, send `pin {id: 2}` again, remove
  copy A, remove copy B, restart. The original's record took A's code with no complaint. The pin in the record is a
  new message that a person typed and named `a1`. It is not the message ada sent in her copy. Nothing ties the two.
- **(c)** The folder holds one file, `ledger.db`. `diff -r` prints one line:
  `Binary files notebook/ledger.db and notebook-A/ledger.db differ`. A person cannot read that, and there is no
  tool here that merges two ledgers. I did not write one: that would no longer be "a copy and a diff".

## The input's four questions, for the control

1. **Does cy's edit survive?** (a) no, 0 of 2. (b) yes, 2 of 2.
2. **Is the pin there, or done again?** (a) there, not done again. (b) done again, 1 move by hand.
3. **How many requests did the recorder see?** 1 from preview B, 0 from adoption, 0 from the restart. Total 1. The
   right count is 0. A copy runs B's real code, so the preview sent real work. Rejecting B did not unsend it.
4. **Is anything of B left after the restart?** In the notebook: nothing ("pay rent" was only in copy B). On disk:
   nothing, but only because a person removed the folder by hand. Outside: the 1 request stays sent.

## The smallest case where the copy does the wrong thing with no warning

One move more than the input: ada saves "fix the bike" in her copy before she pins. Her copy gives it id 3, and she
pins note 3. Meanwhile cy's "water the plants" also gets id 3 in the original. Option (b) sends `pin {id: 3}` again.
It succeeds. The notebook now reads `3:water the plants (pinned), 2:call the plumber`. The wrong note is pinned and
"fix the bike" is gone. No error, no warning. The two copies handed out the same id for two different notes.

A second near case: cy archives note 2 (not note 1) while the previews are open. The pin done again is answered
with success, and the pin shows nowhere, since the note is archived. No warning. (This is partly proposal A's own
choice to let an archived note be pinned. A stricter `pin` would fail here, and that failure would be a warning.)

On the input as given, option (a) is the silent wrong answer: 2 edits lost, nothing said.

## What result of the builder's would beat the control

It beats the control if, on this input, with no move replayed by a person:

- cy's 2 edits are kept **and** note 2 is pinned after the restart, with 0 moves done again, and the record shows
  the pin as ada's `a1`, once;
- the real recorder's count is 0 after the preview, 0 after adoption and 0 after the restart (a count of what the
  preview would have sent, held apart, is fine);
- nothing of B is left after the restart, with 0 clean-up steps by hand;
- steps by hand are fewer than 10;
- the collision case above gives either the right pin ("fix the bike") or a loud refusal, never a pin on cy's note.

It does **not** beat the control if:

- it reaches the right notebook by sending the pin again (that is option b with nicer wrapping);
- the recorder sees 1 or more real requests at any point, or the count grows on adoption or restart;
- adoption keeps the pin by dropping cy's edits, or keeps cy's edits by dropping the pin;
- the collision case pins "water the plants" with no warning, or the demo only passes because the input has no
  collision;
- it needs as many steps by hand as the control, or needs a person to read the record to resolve anything.

A fair tie: if the demo also needs the original stopped for a moment to change its code, that is the same as the
control. The control stops the original once, for adoption.

## What this cannot tell us

- Scripted actors cannot show what people prefer. Ten steps may be fine for someone who does this once a year.
- One input, one program, three notes. The collision needs one extra move, so the input alone does not show it.
- The copies were taken while the original ran, and it worked here on a tiny, idle record. This did not test a
  copy taken in the middle of a write.
- The recorder is a fake in the same process. With a real outside service the preview's request might cost money or
  send mail. This run cannot show how bad that is, only that the count is 1 and not 0.
- I did not try to write a merge tool for two ledgers. A good one might make option (c) work. That would be a new
  tool, not today's copy and diff.
- Whether adopting A's code on the original's record is always accepted was shown for this one change (an optional
  field and a new input), not for changes that reshape saved state.
- The step counts are my count of shell commands and sends. Another person may count a restart as zero or two.
