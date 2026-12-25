# Review of question 6

Expected before reading: at least one probe's expected value was copied from what the code did, and the RESULTS row
claims more than three small tests show.

**Answer: the row's "Lacks" stands, but change "The second program sees the forwarder" to "The lab has no forward:
when a test plays one by hand, the envelope's one name is whatever door the test opened."** No probe had a program
forward anything.

## The probes

- **q6-example: weak.** The input does not quite ask the question. The test, not a program, does the forward: it
  opens `back.door("front")` (`q6-example/forward.test.ts` line 16) and so picks the name itself. `second.by` being
  `"front"` (line 29) follows from that choice, not from a forward. The `it.fails` at line 35 is honest about the
  gap, and the claim that the saved row has one `from` slot (line 30) is real evidence. The forward never tries to
  carry ada, so it cannot show the name is lost, only that nobody sent it.
- **q6-counter: sound on the part that matters, weak on the rest.** Line 46 is the best line of the three: a member's
  name in the body is not read, and the call is refused as the relay. That backs "copying the name into the body
  does not help". But hop 2 is again played by the test (`room.door("relay")`, line 44); the relay program only
  answers what it saw and sends nothing. Lines 51 and 52 then restate what the door name already fixed. The note
  says this itself in its last section. The expected values look written from the run, since the note's first
  prediction was wrong and was fixed after.
- **q6-control: sound, and small.** It is a plain object with a `by` field, 36 lines, no lab code. Both tests are
  true by construction (lines 28 and 35). It shows the plain way works when the forwarder is honest and that a
  false name is believed. That matches the row's control cell word for word.

## The director's row

- "Set by the last host": supported. `w-sender/kalfa.ts` line 18 saves `{ from, body }` with one `from`, and
  `w-sender/host.ts` line 11 sets it from the door's name. `w-talk/Peer.ts` line 13 has a `Wire` with no sender slot.
- "The body is not read": supported by one line (counter, line 46), for the `say` input of one program.
- "One forward" as the smallest breaking input: fair, but it is a forward played by hand in both probes.
- The row leaves out that both lab probes needed one setup step the brief does not list
  (`pnpm install --frozen-lockfile --filter ./kalfa/ledger`).

## What I ran

Not run. There were seven minutes from start to the hard stop. I read the three notes, the three test files and the
three code lines named above.

## What this review cannot show

Whether a real `w-talk` Peer forward inside a step loses the sender, since no probe did one and I ran nothing.
