# Thirty late probes: what they found

25 December 2026, 07:36 to 07:50 UTC, after the owner extended the window to 07:58 UTC. The engineering chief's ten
questions, three workers each: one example on the lab's code, one plain control with no lab code, one
counterexample. One brief, [`BRIEF.md`](./BRIEF.md). Each worker committed its guess before it ran anything. These
probes are apart from the scored study. I ran every test again from the merged tree.

## The answer

**Of the ten wanted behaviors, the lab's code has two whole, four in part, and lacks four. Every plain control got
its behavior with a few lines and no special mechanism.** So none of the ten needs a new idea. Each needs a small
thing the program or the host does not do today: an id on a thing, a sender that is a list, a read that can fail, a
sender handed in from outside.

| N   | The wanted behavior                                                            | The example, on the lab's code                                                                                                                     | The plain control                                                                   | The smallest counterexample                                                                                                                                                                                                                                          |
| --- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A lost Brief reply sent again after a note was edited keeps the count of notes | **Holds** on both APIs: the kept reply comes back, a new id gets the new answer. The spec has no edit, so a second save stood in for it            | A map of replies by message id: holds, with a real edit                             | With an edit added to the rival's host: the count stays, and the resend is **refused**. The host names Brief's `hear` message by the count of notes, an edit keeps the count, so the same id is sent with other content. Brief hears nothing more until another save |
| 2   | The first version opens again after the new one only read a new default        | **Holds** on candidate 2: a read through the port writes nothing                                                                                   | A default filled in by the reader and never written: holds                          | **A step that reads the new state closes the way back.** `claim` then `cancel` with nobody waiting: refused. A read, one `claim`, or a `wait` that fails before the read: fine                                                                                       |
| 3   | Two tasks with the same words are told apart after a move                      | **Lacks.** A task is a bare string. The code can refuse to choose, and after a move nothing says which one it was                                  | An id given when the task is made: holds                                            | The best taught move says "already done" for the twin that still waits                                                                                                                                                                                               |
| 4   | A reworded decision is not confused with its copy                              | **Lacks.** The pointer by quote, with or without neighbors, picks the copy and is sure. It returns a single match before it looks at the neighbors | An id on each paragraph: holds. A search for the old words finds only the copy      | The same: one rewording, scored "wrong and confident" by the builder's own judge                                                                                                                                                                                     |
| 5   | Work sent by a rejected preview stays local                                    | **Lacks.** The recorder of real requests saw 1                                                                                                     | The sender handed in as an argument, a local one for the preview: 0                 | One save in a preview, on an empty folder                                                                                                                                                                                                                            |
| 6   | Who sent a message is known after a forward                                    | **Lacks.** The second program sees the forwarder. The saved message holds one name, set by the last host                                           | A field copied by hand: works, and a forwarder that lies is believed the same way   | One forward. Copying the name into the body does not help: the body is not read                                                                                                                                                                                      |
| 7   | A read for a missing note answers a typed `NoNote`                             | **In part.** Typed at the host, `null` inside the program. The tag is a plain string in the host                                                   | One function that answers `ok` or `NoNote`, and the compiler stops an unchecked use | Ask the program and not the host: `null`                                                                                                                                                                                                                             |
| 8   | Undo never says it took back work that ran outside                             | **In part.** For the step that asked for the work: `Blocked, asked`, never `undone`                                                                | Steps marked local or outside, 81 scripts: never `undone` for outside work          | **A plain input that writes the result of that work can be undone.** Undo says `undone`, the job reads `running` again, and the worker's late answer then gives a second `ended` for one run                                                                         |
| 9   | A still-good Undo is still good after an upgrade                               | **In part.** Same state name and layout: `undone`. A changed layout: `changed`, and nothing is undone                                              | The undo kept as data in a file, read by wholly new code: holds                     | **A rename of the state alone**, with `renamedFrom`: the held Undo answers `changed`. It fails safe                                                                                                                                                                  |
| 10  | The count of real switches in the reservations client                          | 40. The script has 40 moves, the loop has 41 points, the last opens the new program 0 times                                                        | The same count by two plain loops                                                   | Not run in time: see below                                                                                                                                                                                                                                           |

## My guesses, written before any report

Six right (3, 4, 5, 6, 7, 10). One right on the count and wrong on the reason (1). Three wrong:

- **2.** I wrote in the study's results that candidate 2 closes the way back once the new code has "merely read"
  its new state. That was loose. A read through the port writes nothing. A step that reads the state saves its
  default, and that closes it. The results file now says so.
- **8.** I guessed Undo would say "undone" for the step whose outside work ran. It does not: that step is blocked.
  The break is one step further, in the input that records the work's result.
- **9.** I guessed an Undo survives an upgrade in place. It does when nothing about the state changes. A rename
  alone ends it, safely.

The workers' own guesses are in their notes. Six say plainly that theirs was wrong: the examples for questions 3,
4, 5 and 6, and both workers of question 10 on the number.

## What to keep in mind

- **Seven tests are red on purpose.** They state the wanted behavior and show the gap: `q1-counter`, `q2-counter`,
  `q3-example`, `q4-example` (2), `q5-example`, `q8-counter`. From `lab/`:
  `npx vitest run findings/v1/late/ --maxWorkers=2` gives 46 passed, 7 failed, 2 expected to fail.
- **The brief's setup was one step short.** Several workers had to add a package for `kalfa/ledger` by hand before
  any test would load. They say so in their notes.
- **The spec has no edit.** Question 1 asks about an edited note, and the Notes spec only saves. Each worker for
  question 1 says how it stood in for the edit.

## Counts

30 sessions created, 29 started at once at 07:36 to 07:37 UTC. The thirtieth, the counterexample for question 10,
was refused by the platform for a limit. It was asked to start once when slots were free. No reviewers were
started. Costs are in [`../../COSTS.md`](../../COSTS.md).

## What this cannot tell us

- Each probe is one tiny input, written and run in about five minutes by one worker. A hold on one input is no
  proof, and a gap on one input is a fact only about that input.
- The controls use no lab code. They show that the behavior is cheap in the plain, and nothing about how it fits
  the kernel's replay and its saved record.
- Nobody reviewed the probes against the spec. I read each note and ran each test. I did not check each test's
  input by hand.
