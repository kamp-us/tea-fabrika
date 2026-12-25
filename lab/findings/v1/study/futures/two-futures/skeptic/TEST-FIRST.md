# The test, fixed before anything is built

The claim: "you can try two futures of a live program." The control is a plain copy (`cp -r`) and a diff.
The demo is better than the control only if it wins on the counts below, for the saved input
`../input.json`. Nothing here was run yet when this was written.

## What is counted

1. **Cy's edit survives.** After adoption and restart, the notebook holds note 3 "water the plants"
   as active and note 1 "buy milk" as archived. Count: edits of cy kept, out of 2. Right answer: 2.
2. **The preview's work is kept.** After adoption and restart, note 2 is pinned and comes first in
   `active`, and no person sent `pin` a second time. Count: moves done again by hand. Right answer: 0.
   The record must also still say the pin came from message `a1`, once. A second pin under a new id is
   work done again, even if the screen looks the same.
3. **The spell checker's recorder.** Preview B plays one save (`b1`). A preview must not send real
   work, so the right count from the preview is **0 requests to the real recorder**. The preview may
   count what it would have sent (1), but only in a place that is not the outside world. B is rejected,
   so the right total after the restart is also **0**. Any count above 0 on the real recorder is a
   failure. A count that grows on restart or on adoption (work repeated) is a worse failure.
4. **What is left of the rejected proposal.** After the restart: 0 folders, 0 running programs, 0 notes
   in the notebook from B ("pay rent" must be absent), 0 open requests. Count the things left.
   Right answer: 0.
5. **Steps by hand.** Every shell command, file edit, or re-sent message a person must do from "open
   two previews" to "read the notebook", not counting the input's own moves. Fewer is better. The
   control's count is the bar.
6. **Silent wrong answers.** The number of moves in the path that change the result with no error and
   no warning (for example, a pin that lands on a different note than the one the person looked at).
   Right answer: 0.

## What would mean "no better than a copy"

The demo is no better than the control if any of these hold:

- it keeps cy's 2 edits and the pin only because a person replays moves by hand (count 2 above is
  not 0);
- its real recorder sees 1 or more requests, same as a copy that runs B's code for real;
- anything of B is left after the restart, or cleaning it up takes a manual step the copy also needs;
- its steps by hand are equal to or more than the control's best option that gets counts 1 to 4 right;
- it has a silent wrong answer where the control has one too.

The demo is better only if counts 1 to 4 are all right (2, 0, 0, 0), count 6 is 0, and count 5 is
lower than the control's best option that also gets 1 to 4 right. If no control option gets 1 to 4
right, then getting them right at all is the win, at any step count that a person can follow.

## What the control is expected to show (a guess, to be checked)

Option (a), keep copy A: loses cy's 2 edits. Option (b), redo by hand: 1 move done again, and it may
pin the wrong thing if ids moved. Option (c), merge the records: needs a person to read the diff.
If the control gets all four right in few steps, the claim has no advantage here and the report will
say so.
