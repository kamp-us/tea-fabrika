# Thirty late probes: what they found

25 December 2026, 07:36 to 07:50 UTC, after the owner extended the window to 07:58 UTC. The engineering chief's ten
questions, three workers each: one example on the lab's code, one plain control with no lab code, one
counterexample. One brief, [`BRIEF.md`](./BRIEF.md). Each worker committed its guess before it ran anything. These
probes are apart from the scored study. I ran every test again from the merged tree.

## The answer

**Of the ten wanted behaviors, the lab's code has two whole, four in part, and lacks four. Every plain control got
its behavior in a few lines with no lab code.** That shows each behavior is cheap in the plain. It does not show
that it is cheap in the kernel, with its replay and its saved record. Ten reviewers then checked each row against
its probes. All ten say the row stands, each with a change, and the table below has those changes in it.

| N   | The wanted behavior                                                            | The example, on the lab's code                                                                                                                                                               | The plain control                                                                   | The smallest counterexample                                                                                                                                                                                                                           |
| --- | ------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A lost Brief reply sent again after a note was edited keeps the count of notes | **Holds, weakly shown.** The spec has no edit, so a second save stood in. On the rival it holds only because that save changes the count                                                     | A map of replies by message id: holds, with a real edit                             | With an edit added to the rival's host: the count stays, and the resend is **refused**. The host names Brief's `hear` message by the count of notes. The host rule was copied into the test by hand. Candidate 2 was read, not run                    |
| 2   | The first version opens again after the new one only read a new default        | **Holds** on candidate 2: after a read through the port the first version opens again                                                                                                        | A default filled in by the reader and never written: holds                          | **A step that reads the new state and writes another closes the way back.** `claim` then `cancel` with nobody waiting: refused. A read, one `claim`, or a `wait` that fails before the read: fine. A step that reads and writes nothing was not tried |
| 3   | Two tasks with the same words are told apart after a move                      | **Lacks.** A task is a bare string. The code can refuse to choose, and after a move nothing says which one it was                                                                            | An id given when the task is made: holds                                            | Level d of the taught move says "already done" for the twin that still waits                                                                                                                                                                          |
| 4   | A reworded decision is not confused with its copy                              | **Lacks.** The pointer by quote, with or without neighbors, picks the copy and is sure. The pointer by position is wrong too: it lands on another line                                       | An id on each paragraph: holds. A search for the old words finds only the copy      | The same, with one rewording                                                                                                                                                                                                                          |
| 5   | Work sent by a rejected preview stays local                                    | **Lacks, on the path tried.** The outside call was a plain effect inside the step, and the recorder saw 1. The lab's declared door for outside work (`w-outside`) was not tried in a preview | The sender handed in as an argument, a local one for the preview: 0                 | One save in a preview, on an empty folder                                                                                                                                                                                                             |
| 6   | Who sent a message is known after a forward                                    | **Lacks.** The lab has no forward. When a test plays one by hand, the one name in the saved message is whatever door the test opened                                                         | A field copied by hand: works, and a forwarder that lies is believed the same way   | One forward by hand. A name copied into the body is not read                                                                                                                                                                                          |
| 7   | A read for a missing note answers a typed `NoNote`                             | **In part.** Typed at the host, `null` inside the program. The tag is a plain string in the host                                                                                             | One function that answers `ok` or `NoNote`, and the compiler stops an unchecked use | The same finding as the example, asked of the program and not the host                                                                                                                                                                                |
| 8   | Undo never says it took back work that ran outside                             | **In part.** For the step that asked for the work: `Blocked, asked`, never `undone`                                                                                                          | Steps marked local or outside, 81 scripts: never `undone` for outside work          | A result of that work typed in by hand, while the worker was held, can be undone: `undone`. The job reading `running` again and the second `ended` were printed, not asserted                                                                         |
| 9   | A still-good Undo is still good after an upgrade                               | **In part.** Same state name and layout: `undone`. A changed layout: `changed`                                                                                                               | The undo kept as data in a file, read by wholly new code: holds                     | **A rename of the state alone**, with `renamedFrom`: the held Undo answers `changed`. That nothing was undone is seen in the notes and not asserted                                                                                                   |
| 10  | The count of real switches in the reservations client                          | 40 of 41 rounds open the new program, on candidate 2. The last round opens it 0 times                                                                                                        | The same count by two plain loops                                                   | By the director, since the worker never started: the switch at point 0 comes before any move. **39 switches carry work from the old program to the new one**                                                                                          |

## What the ten reviewers said

One reviewer for each question, each alone, with its own guess written first. Each guessed that a probe had copied
its expected value from what the code did, and that my row said more than the probes show. On the first, most found
no copying that hides anything. On the second, all ten found a word or a clause to change, and those changes are
made above. The ones that matter most:

- **Question 6 has no real forward.** No program in the lab forwards a message. The tests played one by hand. So
  "the sender is lost on a forward" is a fact about the saved message having one name, and no more.
- **Question 8's counterexample is narrower than I wrote.** The result that was undone was typed in by a caller
  while the worker was held. It is a real gap, and it is not "Undo claims outside work" in the plain case.
- **Question 2's rule is narrower than I wrote.** What closes the way back, as shown, is a step that reads the new
  state and writes another one.
- **Question 7:** nothing shows that a read that can fail is a small change in the kernel.
- **Question 10:** the reservations maintainer's own report still says 41 switch points
  (`../study/reservations/maintainer/REPORT.md`). I left that worker's file as it was. The results of the study
  carry the corrected count.

Each review is in `review-q<N>/REVIEW.md`, with every probe marked sound, weak or wrong and the reason.

## Six follow-ups on what the reviewers left open

One worker each, started 07:50 UTC with a hard stop at 07:54. Three ran out of time before their setup was done.
I ran every test file that was pushed.

| Open point                                                         | Result                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 8: are the job reading `running` again and the second `ended` real | **Both hold, asserted.** After Undo of the typed-in result the job reads `running`, and after the worker's late answer there are exactly 2 `ended` events for one run. The worker ran it once and so did I. Its weak spot: it finds `ended` by the word                                                                                             |
| 9: does a held Undo after a rename really change nothing           | **Holds, on the four outputs the program shows.** The worker pushed a draft it never ran. I ran it: it passes. It does not read the saved files or the announcements                                                                                                                                                                                |
| 4: the smallest mend of the pointer, in a copy                     | **The mend works and costs something.** Checking the neighbors on a single match too turns the wrong "here" at the copy into "cannot tell". It also turns one right answer into an honest miss, when the line stays and the paragraph above it is reworded. The builder's revisions 6 to 9 were not rerun on the mend                               |
| 2: a step that reads the new state and writes nothing              | **Cannot be asked through this program.** No input reads the waiting list from its default without a write. The nearest case, the same person waiting twice, is refused, and it cannot tell the two readings apart                                                                                                                                  |
| 1: the edit on candidate 2, run and not read                       | Not run: time                                                                                                                                                                                                                                                                                                                                       |
| 5: outside work through the declared door, in a preview            | Not run: time. By the director's reading, not a run: `w-outside/Deploys.ts` imports `submit` and `stop` from one worker held in a module (lines 14, and `worker.ts` line 36). So the outside work is named in the program, and the one who does it is fixed by an import. A preview in the same process shares that worker and cannot bring its own |

## My guesses, written before any report

Six right (3, 4, 5, 6, 7, 10). One right on the count and wrong on the reason (1). Three wrong:

- **2.** I wrote in the study's results that candidate 2 closes the way back once the new code has "merely read"
  its new state. That was loose. After a read through the port the first version opens again. What closes it, as
  shown, is a step that reads the new state and writes another. The results file now says so.
- **8.** I guessed Undo would say "undone" for the step whose outside work ran. It does not: that step is blocked.
  The break is one step further, in the input that records the work's result.
- **9.** I guessed an Undo survives an upgrade in place. It does when nothing about the state changes. A rename
  alone ends it, safely.

The workers' own guesses are in their notes. Six say plainly that theirs was wrong: the examples for questions 3,
4, 5 and 6, and both workers of question 10 on the number.

## What to keep in mind

- **Seven tests are red on purpose.** They state the wanted behavior and show the gap: `q1-counter`, `q2-counter`,
  `q3-example`, `q4-example` (2), `q5-example`, `q8-counter`. From `lab/`:
  `npx vitest run findings/v1/late/ --maxWorkers=2` gives 51 passed, 8 failed, 2 expected to fail with the follow-ups in. The eighth red test is the nearest case of
  follow-up 2, red because its worker guessed the other way.
- **The brief's setup was one step short.** Several workers had to add a package for `kalfa/ledger` by hand before
  any test would load. They say so in their notes.
- **The spec has no edit.** Question 1 asks about an edited note, and the Notes spec only saves. Each worker for
  question 1 says how it stood in for the edit.

## Counts

30 probe sessions created, 29 started at once at 07:36 to 07:37 UTC. The thirtieth, the counterexample for question
10, was refused by the platform for a limit. It was asked once to start at 07:42 and never did, so the director ran
that probe. All 29 pushed a guess, a test and a note within about six minutes. Two were archived while their last
step was still under way (`q6-counter`, `q8-counter`): both notes hold their result. Ten reviewers started at 07:45
UTC, one for each question, and six follow-ups at 07:50. Costs are in [`../../COSTS.md`](../../COSTS.md).

## What this cannot tell us

- Each probe is one tiny input, written and run in about five minutes by one worker. A hold on one input is no
  proof, and a gap on one input is a fact only about that input.
- The controls use no lab code. They show that the behavior is cheap in the plain, and nothing about how it fits
  the kernel's replay and its saved record.
- The reviewers read and judged in about three minutes each. Few of them ran a test. I read each note and ran each
  test, and I did not check each test's input by hand.
