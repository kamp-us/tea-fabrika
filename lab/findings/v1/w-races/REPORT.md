# What happens when things happen at once

**Nothing broke.** Over about 13,000 seeded reads, 2,900 racing messages and 134 kill points, candidate 2 never
showed a half step, never handed out an id twice, never answered one message two ways and never kept anything twice.
The claim that a read sees only whole steps now rests on tests, and on one fact of the kernel that the tests made
plain: a handler is not allowed to wait at all.

That fact is also the one hazard found. **A handler that waits once stops the whole process, and its message is
poison**: the process stops again on every reopen until the code is mended (experiment 7). It fails every time, with
no race needed.

Run from `lab/`: `npx vitest run findings/v1/w-races/` (14 tests, about 80 seconds). The hypotheses, written before
each run, are in [`LOG.md`](./LOG.md). The code is [`races.test.ts`](./races.test.ts) and
[`races2.test.ts`](./races2.test.ts).

## Every race

| #   | Race                                                                                            | Result                                                                                                                              | Schedules                                           |
| --- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| 1a  | A handler waits between two writes, reads run meanwhile                                         | Cannot be built. The step is not kept, the process ends `Stopped`, every later read fails `Stopped`. No read sees one write alone   | fails every time                                    |
| 1b  | A handler spins the CPU 2 ms between two writes, reads at seeded moments                        | Held: both states equal in every read                                                                                               | 20 seeds, 200 steps, 2,000 reads                    |
| 1c  | Notes with Undo, Audit fold, Search fold: `active`, `find`, `nextUndo`, `trail` during 20 saves | Held: `find` never showed fewer notes than the `active` read before it, the trail never fewer than `find`                           | 30 seeds, 600 saves, 1,800 groups of 4 reads        |
| 2a  | 50 saves from two callers sent together                                                         | Held: ids 1 to 50 once each, each answer its caller's own text, events in the record's order                                        | 20 seeds, 1,000 saves                               |
| 2b  | Two callers click one held Undo button under two message ids                                    | Held: one `undone` and one `changed`, 300 of 300. Never two `undone`                                                                | 300 rounds                                          |
| 2c  | Undo racing a save                                                                              | Held: Undo sent first gave `undone` 150 of 150, sent second gave `changed` 150 of 150. The list agreed with the answer each time    | 300 rounds, both orders                             |
| 3   | Two copies of one process on one record, both sent messages together                            | Held: the same message id got the same answer through both, 40 of 40. 120 saves answered, 120 notes, 120 events, no step row twice  | 40 rounds, 120 saves                                |
| 3   | A read through the losing copy                                                                  | Refused with `TakenOver`. Never stale. The newer copy read all 120                                                                  | 1 read each                                         |
| 4   | A kill at every point of a `save` on Notes, then the same message id again                      | Held: one note, one event, one audit line, `find` right, the same answer, and Undo then took it back                                | 68 kill points, 19 fired (2 commits, 17 statements) |
| 8   | The same on the guarded page (Vault: two middleware checks, Undo, a fold)                       | Held: one note, one counted line, the same answer, Undo worked                                                                      | 66 kill points, 19 fired                            |
| 5   | The outside worker's answer and `cancel` in the same moment, then a reopen                      | Held: one `ended` event per job, the status matched it, before and after a reopen. Cancel won 564, the answer won 436               | 1,000 jobs, two kinds of worker, both orders        |
| 6   | One caller sends 1,000 saves, another sends one                                                 | First in, first out: the one got id 1001 and waited for all 1,000, 18.2 s. A read sent with them came back in 0.1 s                 | 1 run                                               |
| 7   | A handler that waits, then reopens                                                              | **Hazard.** Stopped on the send, stopped on each of 3 reopens with the same code. With mended code both messages were answered once | fails every time                                    |

No race gave a failing schedule, so there is no seed to shrink. The one failure (7) needs no timing.

## What the tests say about why

- **A step is one row.** A handler runs to its end without waiting, its writes sit in a draft, and the handler's
  write, the fold's write, the event and the answer go to the record as one row. The kill sweeps agree: a `save` on
  the full Notes page is 2 committed writes (the message, then the step), and a kill between them reruns the step
  from the kept message.
- **A read takes the same lock as a step**, so it waits behind at most one step, not behind the queue (6). I never
  needed `fresh` to close a gap between `active` and `find`: there was no gap to close in one process.
- **The older of two copies loses, and says so.** Its senders still get true answers, read from the newer copy's
  rows. Its reads are refused, not stale. Both copies can accept messages; only one writes each step.
- **Cancel against the answer is decided by who reaches the record first.** Sent in the same turn of the event
  loop, cancel won 564 of 564. With one turn of head start the answer won 436 of 436, and cancel then answered
  `Ended`.

## The hazard, in full

A page author who writes `yield* Effect.sleep(...)`, or any call that waits, inside a handler gets no type error.
At run time the first message to that handler stops the process. The message is already in the record, so every
reopen runs it again and stops again. Reads fail with `Stopped` the whole time. Only new code brings the page back,
and then the message is answered once (the count was 4 after two messages of two writes each). The smallest case is
the `Waiter` page in `races2.test.ts`: one state, one input, one `Effect.sleep`.

How sure: certain for `Effect.sleep`. I did not try other waiting calls. What a fix would cost was not studied; a
step that is refused and recorded as refused, as a too-big step already is, would keep the page alive.

## Also seen

- A save on Notes took 18 ms each over 1,000 notes, far more than on a short list. The notes list and the search
  index are rewritten whole on each save. This is a cost finding, not a race, and I measured it once.

## What this cannot tell us

- **Everything ran in one operating system process, on one thread.** "At once" here means messages and reads
  interleaved at the points where the code waits. Two real processes on one file, and a real `SIGKILL`, were not run
  on candidate 2's pages. The two copies of experiment 3 shared one thread.
- **A race test that passes proves little.** The counts above are all the schedules tried. Timing came from a seeded
  random wait of 0 to 25 ms, so schedules are spread, not listed one by one. No tool here picks every interleaving.
- Experiment 3 ran 40 rounds, saves only. Two copies were not raced on Undo, and neither copy was killed.
- The kill sweeps cover `save` only. A kill inside an `undo` step, an `archive`, or a step that asks for outside work
  was not swept on these pages. Kills land on storage calls, not between two lines of a handler; since a handler
  cannot wait, there is no storage call inside one.
- In experiment 5 the worker's answer was released by the test, not by a real network. Only gaps of 0 to 7 turns
  were tried. A kill in the same moment as the cancel and the answer was not tried, only a reopen after both.
- The kills seen 19 times of 68 mean 49 kill points fell after the step was done and killed nothing.
- Starvation was measured once, on one machine, with one page. It says first in, first out; it says nothing about a
  fair share between callers, because there is none.
