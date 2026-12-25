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

## Results (07:00 UTC)

1. Held. The envelope needed no kernel line. First run failed: `Sender.asEffect` is not a function in 4.2.2, a
   Reference is read with `yield*`. Second run: `Rpc.make` with no payload is `Void`, and the door sends `{}`, so
   `join` and `leave` got `payload: {}`. Design (b) was read, not built.
2. Held for inputs. Timer and outside answer not run.
3. Half wrong. I first kept `makers` outside Undo's scope and popped it by hand. The library then answered
   `Blocked: shared` for every say. With `makers` in the scope, Undo moves it itself and my pop went away.
   Skipping others' edits was argued and shown by refusal, not built.
4. Held: see the report's counts.
5. Held, and the product already does it (`kalfa/identity/README.md`).

A kill mid-step was run after the report was first written: hypothesis, the sender is in the accepted message, so
the rerun sees it. Held on the first run (`test/kill.test.ts`).

Not run: a changed copy of `Scoped.ts`, a kernel patch for `{ id, from }`.
