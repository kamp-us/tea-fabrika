# Races: the log

Hypotheses were written before each run. Results are added under each one.

## Reading of the code, before any run

- A step's handler runs under `atOnce` (`Process.ts`): it must finish without waiting. Its writes go to a draft and
  the whole step is one appended row. A read takes the same lock as a step (`confirm`).

## 1. A read during a step

Hypothesis: a handler that waits between two writes cannot be built: the kernel refuses or stops it. A handler that
spins the CPU between two writes blocks every read, so no read sees a half step. With Notes, a `find` taken after an
`active` never shows fewer notes than that `active`.

## 2. Two callers at once

Hypothesis: 50 saves give ids 1 to 50 once each, each answer carries its caller's own text, events follow the
record. Two clicks on one Undo button give one `undone` and one `changed`, never two `undone`. An Undo racing a save
gives `undone` when it is first in the record and `changed` when the save is first.

## 3. Two copies of one process on one record

Hypothesis: one message id gets one answer through both copies. Both can accept messages, only one writes a given
step (the append of `step:N` is kept once). Nothing is kept twice. A read through the loser is fresh, since `confirm`
reads on, or it fails with `TakenOver`.

## 4. A kill at every point of a save on the Notes page

Hypothesis: after any kill and the same message id again: one note, one event, one history act, one audit line, the
same answer.

## 5. Outside work racing its cancel

Not run: no time. See the report.

## 6. Starvation

Hypothesis: the record is first in, first out. One message behind 1,000 waits for all 1,000. A read waits behind at
most one step, not behind the queue.

## Results of the first run (07:03 UTC)

All 10 tests passed. 1: the waiting handler STOPPED the whole process (`Stopped`), and every later read failed with
`Stopped`. That is stronger than my hypothesis and is a hazard of its own, so 7 below follows it up. 2: 300 double
clicks gave `changed+undone` 300 times. Undo against a save: `undone` 150 times when sent first, `changed` 150 times
when sent second. 3: the older copy is `TakenOver`; its senders still got true answers; its read is refused. 4: a save
is 2 committed writes and 17 statements; every kill point gave the same record. 6: the one waited for all 1,000
(18 s); the read came back in 0.1 s.

## 5. Outside work racing its cancel (second run)

Hypothesis: with the worker's answer and the cancel sent in the same moment, in both orders, each job ends once: one
`ended` event, and the status matches that event. Either `done` or `canceled` may win. A reopen does not change it.

## 7. A handler that waits: is its message poison?

Hypothesis: the message is in the record before the step runs. So a reopen with the same code stops again, each
time. A reopen with mended code answers it once.

## 8. A kill at every statement of a save on the guarded page (Vault, two middlewares)

Hypothesis: the same as 4: one note, one counted line, the same answer, Undo works.

## Results of the second run (07:05 UTC)

5: cancel won all 1,000 races, in both orders. So the answer never landed first: sent in the same turn, the cancel's
message reaches the record before the worker's answer does. One `ended` event per job, the same after a reopen.
7: as guessed. The process stopped on the first send, on each of 3 reopens with the same code, and answered both
messages once the code was mended (count 4). 8: 19 kills fired, every one gave the same record.

## 5b. Give the answer a head start

Hypothesis: with 0 to 7 turns of the event loop between the answer and the cancel, the answer wins for the larger
gaps: the job ends `done` and cancel says `Ended`. Still one event per job.

Result (07:05 UTC): as guessed. Gap 0: cancel won 64 of 64. Gaps 1 to 7: the answer won 436 of 436, the job ended
`done` and cancel said `Ended`. One `ended` event per job in all 1,000, the same after a reopen.
