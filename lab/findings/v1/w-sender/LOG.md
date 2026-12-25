# Log: who sent this message?

Started 06:55 UTC, limit 07:22. Hypotheses are written before each run.

## 1. Where can the sender ride?

Hypothesis, before running: the kernel saves `{ input, payload }` for a message and nothing else. So a sender that
rides outside the payload (an Rpc header) is lost on a reopen, and a sender inside the payload the caller types is
forged. A sender that the host puts in the saved message, and that the caller's door cannot set, is both saved and
honest. I expect to build it with no kernel line, as an envelope `{ from, body }` made by the wiring.

## 2. Who vouches?

Hypothesis: the host. A door made for one caller stamps `from`. A message with no sender (no door, a timer, an
answer of outside work) reads as "nobody", and a member check refuses it.

## 3. Undo of your own

Hypothesis: Undo is by whole state and newest first. So "your own" needs one saved thing: who made each edit on the
stack. A held button then works only for its maker, and Undo can stand under the member check. "Skip others' edits"
breaks newest-only: I expect to show it by argument, not by a changed library, in this time.

## 4. Room

Hypothesis: `who` leaves four payloads, `unsay` goes, and the payload cast in the member check goes.

## 5. Cost to the model

Hypothesis: it is one field of the message, next to the id, not a new concept.
