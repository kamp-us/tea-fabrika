# An independent judge for Notes with Undo and Redo

Asked for in task 2 of https://github.com/kamp-us/tea-fabrika/issues/4078#issuecomment-8058703863. Program under test:
Notes of candidate 2 (`lab/findings/v1/candidate2/pages.ts`) at revision `e23b495`. All commands run from `lab/`.

## The answer

**The judge found no proven bug in the real program. It found three places where the program does something the
contract does not say, and one of them none of the hand-written tests shows.** It caught 10 of 12 planted mistakes, each
within 12 random histories of 10 moves. It missed two: one for good, and one that only a hand-made history shows.

What it found in the real program, each a question for the author and not yet a bug:

1. **A new edit sometimes empties the redo list and sometimes does not, by a rule that took me five tries to state.**
   A save always empties it. A new archive gives up every undone edit made after an undone save, and the undone
   archive of the same note, and keeps the undone archives of other notes. Those redos then run on top of the newer
   edit. A caller cannot tell from the contract which of its undone edits are still there. Nothing broke: in every
   history run, the state after such a redo was the one a careful reading gives. But the rule is unstated, and its
   corners need 7 or 8 moves, so short hand-written tests do not reach them. The last two corners showed only at
   length 25, after 244 and 429 random histories, when 11,110 enumerated and 10,000 random histories of length 10
   had passed clean. That is the main lesson about the judge too: the earlier clean counts were not proof.
2. **A kept undo button also works as a redo button** once its edit is undone. The button is the name of the edit,
   the same text in `nextUndo` and `nextRedo`. A caller who sends a stale undo button to the wrong input does a redo.
3. **A used message id with other content is a defect**, not the saved answer. This one is stated, in
   `candidates/joined/kalfa/Process.ts` line 68. My rule was wrong, and nothing changes in the record when it happens.

What held, with no disagreement in any run: the same id again gives the saved answer with no new step and no second
event; a kill before the reply then the same id again is one move; a reopen changes nothing a caller sees; an old
button after another edit answers `changed`; an undo or redo of a save announces nothing; ids are not used again.

What it missed among the planted mistakes:

- **`I_sameOrigin`** (every record gets the same origin mark in its button text): missed in every run. Inside one
  record nothing a caller sees differs. It shows only when a button from one record is used on another, and the judge
  has no such move.
- **`F_hiddenLimit`** (the history keeps only the last 4 edits): missed by 2,000 random histories of 10 moves. It
  needs 5 edits and then 5 undos. The hand-made history of five saves and five undos in `shrunk.test.ts` shows it.
  **I did not get a clean random catch of it.** Two runs at length 25 "caught" it, at 171 and 244 histories, but both
  were the real program's own redo behavior that my model had wrong at the time (the unbroken `I_sameOrigin` copy
  stopped on the very same history). Under the final rule it was not run again at length 25: time ran out.

## The counts, each on its own line

Real program, judged by the rules as seen (`RULES=seen`). The redo rule changed twice late, so each line says which
form of it the run used. The third form and the fifth agree on every history of these runs that ran under both.

- Enumerated, every history of 1 to 4 moves over 10 moves (first form): 11,110 histories, 43,210 moves, 0 disagree.
- Random on the fast store, length 10, 20 moves to pick from, seed 2 (third form): 10,000 histories, 100,000 moves,
  0 disagree. Its first 1,500 again under the fifth form: 0 disagree.
- Random on the fast store, wider alphabet (23 moves), length 14, seed 5 (third form): 2,000 histories, 28,000
  moves, 0 disagree. Its first 700 again under the fifth form: 0 disagree.
- Random on the fast store, wider alphabet, length 25, seed 6 (third form): 1,500 histories, 37,500 moves, 0 disagree.
- Random on the fast store, length 25, seed 8 (third form): 250 histories, 1 disagrees. Fifth form: 0 of 250.
- Random on the fast store, length 25, seed 9 (fourth form): 600 histories, 1 disagrees. Fifth form: 0 of 600.
- Random on the real store with a kill and a reopen after every move, length 10, seed 3 (third form): 300
  histories, 3,000 moves, 0 disagree.
- Pilot, my own rules, seed 1: 200 histories, 2,000 moves, 1 disagrees (question 1).

Not run under the fifth form: the full 10,000, the enumeration, and the 300 with real reopens. The result file of
the 10,000 run was written over by the 1,500 rerun; its numbers are in `LOG.md`.

"Fast store" and "real store" are the same thing here, and I say so plainly: the lab's kit has one store, the
product's SQLite ledger over a file with `synchronous = OFF`. The fast runs keep the file on `/dev/shm` and open the
program once for each history, with reopens only where the history asks for one (the moves `reopen` and `kill ...`).
The real-store run keeps the file in the system temp folder and kills and reopens the program after every move, then
compares everything again. There is no in-memory store behind the kit that I could call honest.

The enumeration ran before the later changes to the rules. Those changes only matter from 6 moves on, so its result
stands. The first 10,000 run under the first form is kept in `results/first-rule/`.

## Each shrunk disagreement, with its command

All of them are tests in `shrunk.test.ts`: `npx vitest run findings/v1/w-judge/shrunk.test.ts` (18 pass).

| What                      | Shrunk history                                                    | Found by                                                 | Field                                                                       |
| ------------------------- | ----------------------------------------------------------------- | -------------------------------------------------------- | --------------------------------------------------------------------------- |
| Question 1                | `save milk, save tea, archive 1, undo, archive 2`                 | pilot, seed 1, history 18 (seed value 1000020)           | `nextRedo` is Ready, my rule says Empty                                     |
| Question 1, second half   | `save tea, save tea, archive 2, save milk, undo, undo, archive 1` | wider alphabet, seed 5, history 613 (seed value 5000627) | `nextRedo` is Ready (the archive), and the undone save is gone              |
| Question 1, third corner  | `save, save, save, archive 1, archive 3, undo, undo, archive 1`   | length 25, seed 8, history 244 (seed value 8000267)      | `nextRedo` is Ready: the undone archive of note 3 stays                     |
| Question 1, fourth corner | `save, save, save, archive 2, undo, undo, archive 1`              | length 25, seed 9, history 429 (seed value 9000455)      | `nextRedo` is Empty: the undone archive of note 2 goes with the undone save |
| Question 2                | `save milk, resend other`                                         | wider alphabet, seed 5, history 4                        | reply is a defect, my rule said the saved answer                            |
| Question 3                | `save milk tea, hold A, undo, crossRedo A`                        | wider alphabet, seed 5, history 32 (seed value 5000046)  | reply `redone`, my rule said `changed`                                      |

To run one seed again: history `i` of a run with `SEED=s` is `draw(s * 1000003 + i, LENGTH, alphabet)` in
`driver.ts`. The whole run again: `JUDGE=random SEED=5 N=2000 LENGTH=14 ALPHABET=extra RULES=seen npx vitest run
findings/v1/w-judge/judge.test.ts --silent=false`. Each run writes a file in `results/`.

## The planted mistakes

Twelve broken copies and a clean control, in `mutants/`. Nine are copies of the Undo library
`findings/edits/lib/Scoped.ts` with one line changed (marked `// PLANTED:`), three are flags on a copy of the page.
Command for each: `STOP=1 TARGET=<name> JUDGE=random SEED=7 N=2000 RULES=seen npx vitest run
findings/v1/w-judge/judge.test.ts --silent=false`. "Histories" is how many random histories of 10 moves ran until the
first disagreement.

| Name                  | The mistake                                       | Random, length 10                                        | Shrunk history                          | Field                          |
| --------------------- | ------------------------------------------------- | -------------------------------------------------------- | --------------------------------------- | ------------------------------ |
| `control`             | none                                              | 2,000, 0 disagree                                        |                                         |                                |
| `A_redoKept`          | a new edit does not clear the redo list           | caught at 2 (enumeration: 141)                           | `save tea, undo, save tea`              | `nextRedo`                     |
| `B_placeButton`       | a button names only a place in the history        | caught at 11                                             | `save milk tea, hold B, undo, save tea` | kept button equals the new one |
| `C_doubleEvent`       | `saved` said twice for every third note           | caught at 7                                              | `save, save, save`                      | events                         |
| `D_forgetsOneMore`    | an undo also drops the edit before it             | caught at 9                                              | `save milk, archive 1, undo`            | `nextUndo`                     |
| `E_reopenForgetsRedo` | the redo list lives only in memory                | caught at 4                                              | `save tea, undo, reopen`                | `nextRedo`                     |
| `F_hiddenLimit`       | the history keeps only the last 4 edits           | MISSED in 2,000; no clean catch at length 25 (see above) | five saves, five undos                  | `nextUndo`                     |
| `G_staleButtonWorks`  | any button undoes the next edit                   | caught at 4                                              | `save tea, undoThe B`                   | reply                          |
| `H_redoName`          | `nextRedo.of` names the wrong edit                | caught at 12                                             | `save milk tea, archive 1, undo, undo`  | `nextRedo`                     |
| `I_sameOrigin`        | every record has the same origin mark             | MISSED in 2,000                                          |                                         |                                |
| `J_staleFind`         | the search index is not rebuilt on an undo        | caught at 2                                              | `save tea, undo`                        | `find tea`                     |
| `K_redoOrder`         | an undone edit goes to the front of the redo list | caught at 12                                             | `save milk tea, archive 1, undo, undo`  | `nextRedo`                     |
| `L_archiveReply`      | archive answers `archived: false`                 | caught at 7                                              | `save milk, archive 1`                  | reply                          |

Enumeration to 4 moves against each broken copy, stop at the first, ran for five before I stopped it for time:
`A` at 141 histories, `B` at 1,641, `C` at 111, `D` at 114, `E` at 150. The other seven were not run.

The copies were run under the third form of the redo rule. Each catch above is also a test in `shrunk.test.ts`, which
runs under the final rule and checks the control is clean on the same history.

Predictions against results (`LOG.md` has each, frozen before its run): the misses were predicted (`I` for sure, `F`
as likely). Wrong predictions: I expected the real program to break my rules on button identity after a redo (it
kept them), and I expected a used id with other content to give the saved answer (it is a defect).

## How it is built

- `model.ts` (pure, imports nothing, 170 lines): the rules as `(world, move) -> (world, reply, events)`. Its first
  commit is before I read any deciding code. It carries two rule sets: `rules` (mine, 11 rules, listed in `LOG.md`)
  and `asSeen` (the redo rule changed to what the program does, found from the judge's own counterexamples in five
  forms). I never read `Scoped.ts`. A helper built the broken copies and did read it.
- `driver.ts`: runs a history on the program and the model and compares after every move: the reply, the whole list
  of events on the record, `active`, `nextUndo` and `nextRedo` (tag and name), whether a caller's kept button is the
  same text as the one shown now, `find` for two words, `behind`, and that a resend adds no step row.
- `judge.test.ts`: the runs. `shrunk.test.ts`: the saved examples. `results/`: one file per run.

## What this cannot tell us

- **Whether question 1 is a bug.** The judge shows the rule is unstated and uneven. Only the author can say if a redo
  list that partly survives is meant. If it is, the contract should say which undone edits a new edit gives up.
- **Whether the fifth form of the redo rule is the program's rule.** It is clean on 3,050 histories. The third form
  was clean on 25,000 and still wrong. More long histories are the first thing to run next.
- **Anything across two records or two programs.** One process id, one folder. This is why `I_sameOrigin` is missed.
- **Two callers at the same time.** The two callers take turns. No two messages are in flight together, so races are
  not covered.
- **A kill in the middle of a step.** The kill comes right after the send and nearly always lands before the step is
  kept. I did not count how often the step was kept first. A kill at each storage call (the kit's `grain` switch) was
  not used.
- **Long histories.** At most 25 moves. A limit or a leak that needs hundreds of edits is not seen, as
  `F_hiddenLimit` at length 10 shows.
- **`pin` and an undo with no button.** The task named them. Notes has neither, so they are not in the alphabet.
- **Outstanding work** is checked only as "`behind` is empty". Notes has no command that waits on the outside world.
- **The model is one reading.** Where the model and the program agree, both could be wrong the same way. The model
  was bent to the program on the redo rule and on buttons across inputs, and those two are reported as questions.
- **Cost.** No paid run. About 20 minutes of machine time on 4 cores.
