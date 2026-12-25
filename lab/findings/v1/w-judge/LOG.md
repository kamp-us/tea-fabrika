# w-judge: the log

Revision at start: `e23b495` on `claude/v1-judge`. All times UTC, 2026-12-25. Commands run from `lab/`.

## 06:49 The model, before reading the program

`model.ts` was written and committed (`git log -- lab/findings/v1/w-judge/model.ts`, first commit) before I read how
the page or the Undo library decide. I read only: the contract part of `candidate2/pages.ts`, `UndoContract.ts`, the
harness, and how the hand-written tests call `undo` (a button is read from `nextUndo` and sent back as `edit`).

Facts I took from the contract: Notes has `save`, `archive`, `undo {edit}`, `redo {edit}`, the read `find`, the event
`saved`, the outputs `active`, `nextUndo`, `nextRedo`, `behind`. **There is no `pin` input and no undo without a
button**, so those two moves from the task are not in the alphabet. "Plain undo" here is: read the button now, send it.

My rules for the unclear cases (each is "my rule": a disagreement is a question until checked):

1. my rule: a button works only while its edit is the next one to undo. An old button after another edit answers
   `changed` and changes nothing.
2. my rule: a button that was used, or was never given, answers `changed`.
3. my rule: a new edit (save or a successful archive) empties the redo list. A refused archive does not.
4. my rule: after undo then redo, the edit has the SAME undo button as before (`sameButtonAfterRedo`).
5. my rule: an edit undone twice shows the same redo button both times (`freshRedoButton: false`).
6. my rule: a reopen changes nothing a caller can see. Old buttons work after a reopen as before it.
7. my rule: note ids are never used again, also after an undone save.
8. my rule: an undo or redo of a save announces nothing. `saved` is said once per save.
9. my rule: the same message id again gives the saved answer, also a saved failure and a saved `changed`.
10. my rule: `blocked` never comes in Notes, and `behind` is empty after every step.
11. my rule: a kill before the reply is seen, then the same id again, is one move.

## 06:55 Prediction before the pilot (200 random histories, seed 1, real program)

- The real program: I expect disagreements on rule 4 or 5 (button identity after redo), because I guessed. I expect
  none on replies of fresh buttons, events, `active` or `find`.
- If there is a real bug, my guess is around `kill` then resend of an undo (the saved answer), or a resend adding a step.
- Planted bugs the judge will miss: `I_sameOrigin` (needs a second record), and maybe `F_hiddenLimit` (needs 5 edits
  and deep undos, rare in 10 moves) and `J_staleFind` if its trigger is not real.

(Clock note: the two times above were written from memory. By `date -u` the model commit was at 06:49 and the
prediction at 06:50.)

## 06:51 Pilot, real program, 200 random histories of 10 moves, seed 1

Command: `JUDGE=random SEED=1 N=200 npx vitest run findings/v1/w-judge/judge.test.ts --silent=false`

- A first try of 20 gave 17 false alarms: my reply reader took the cause's outer tag `Fail`, not `Missing`. My mistake,
  fixed in `driver.ts`.
- By my rules: 1 of 200 disagrees. Shrunk: `save tea, save tea, save tea, archive 2, undo, archive 3`. After the new
  archive, the program still shows `nextRedo` Ready (the undone archive of note 2). My rule 3 says Empty.
  **QUESTION 1**, not yet a bug. A hand probe (`scratch/probe.test.ts`) shows the redo then works and gives both notes
  archived, so the program keeps an edit as its change, not as a whole list.
- My rules 4 and 5 held: the prediction that they would fail was WRONG.
- To look past question 1 I added a second rule set, `asSeen` (`RULES=seen`), and changed the model to keep an edit as
  its change. Three failed tries to guess the program's rule, each from the judge's own shrunk counterexample:
  1. "the redo list always stays": 39 of 200 disagree (`save milk, undo, save milk`: the program empties it).
  2. "a save empties it if a save is undone, an archive if the same note is in it": 9 of 200
     (`save, archive 1, undo, save`: emptied).
  3. "a save always empties it": 4 of 200 (`save, save, undo, archive 1`: emptied).
  4. "the list stays only when the new edit is an archive, no undone save is in the list, and no undone edit is of
     the same note": 0 of 200. This is `asSeen`. The half about "the same note" is my guess: Notes cannot test it,
     because an archived note cannot be archived again.
     So seen from outside: a new edit sometimes empties the redo list and sometimes does not.

## 06:53 Prediction before the big runs (rules as seen)

- Enumeration to length 4 over 10 moves (11,110 histories): 0 disagreements. Length 4 is too short for anything the
  pilot did not show.
- 10,000 random of length 10: if anything, a kept redo used after a reopen or after a kill, fewer than 10 histories.
- 300 with a reopen after every move: the same as without.
- Broken copies, 2,000 random each, stop at the first: caught A, B, C, D, E, G, H, K, L within 100 histories. MISSED:
  `I_sameOrigin` (needs a second record). `F_hiddenLimit` likely missed or late (needs 5 edits then 5 undos in 10
  moves). `J_staleFind` caught only if its trigger is real. Control: 0.

## 06:53 to 07:00 The first big runs (rules as seen, first form), real program

Commands, all from `lab/`, with `JUDGE_TMP=/dev/shm` for the fast runs:

- `JUDGE=enumerate LENGTH=4 RULES=seen npx vitest run findings/v1/w-judge/judge.test.ts --silent=false`:
  11,110 histories, 43,210 moves, 133 s, 0 disagree. Prediction held.
- `JUDGE=random SEED=2 N=10000 RULES=seen ...`: 10,000 histories, 100,000 moves, 367 s, 0 disagree. Prediction held
  (and my guess of a few failures after a kill was wrong: none).
- `JUDGE=random SEED=3 N=300 REOPEN=1 RULES=seen ...` (a kill and a reopen after every move, default temp folder):
  300 histories, 3,000 moves, 30 s, 0 disagree. Prediction held.
- A slip: I started this run with `JUDGE_TMP=` (empty), which made the temp folders relative to `lab/`. They were
  removed as each history ended and none is left. Fixed to fall back to the system temp folder.
- A slip: the first loop over the broken copies died with its shell after the control. Run again in the foreground.

## 06:56 A wider alphabet (`ALPHABET=extra`): three more moves

Added, on its own alphabet so the seeds above stay good: a kept redo button sent to undo, a kept undo button sent to
redo, and the last message id sent again as a save of other text. Prediction, frozen before the run: the program gives
the saved answer for a used id, and `changed` for a button sent to the wrong input.

- `ALPHABET=extra JUDGE=random SEED=5 N=300 LENGTH=14 RULES=seen ...`: 103 of 300 disagree, all `resend other`: the
  program fails with a defect, "the message was sent before with another content". **QUESTION 2, settled against
  me**: `candidates/joined/kalfa/Process.ts` line 68 states it ("The same id with another content is a defect"). I had
  not read that file. The driver now expects the defect and checks that nothing changed.
- Run again with N=2000: 20 of 2,000 disagree, two kinds.
  - 17: `save milk tea, hold A, undo, crossRedo A` (seed 5000046). A kept undo button redoes its edit once the edit is
    undone. **QUESTION 3.** The button is the name of the edit, the same text in `nextUndo` and `nextRedo`. My rule
    said `changed`. I now follow the program (`CROSS=mine` keeps my rule) and leave it as a question for the author:
    is a button meant to say which way it goes?
  - 3: `save tea, save tea, archive 2, save milk, undo, undo, archive 1` (seed 5000627). Two edits are undone, a save
    and an archive made before it. The new archive drops the undone save and keeps the undone archive. My `asSeen`
    rule said the whole list goes. Hand probes: the kept redo works, and when the save is the one made first, the
    whole list goes. No broken state found. `asSeen` now says: a new edit gives up each undone edit it meets and all
    undone edits made after it. The first-rule results are kept in `results/first-rule/`.
    This kind needs 7 moves, which is why 11,110 enumerated and 10,000 random histories of the first alphabet's runs did
    not show it: the 10,000 run had length 10 and 20 moves to pick from.

## 07:01 Prediction before the last runs (final `asSeen`)

- Real program: 0 disagreements in 10,000 random (seed 2), in 2,000 of length 14 and 1,500 of length 25 on the wider
  alphabet, and in 300 with real reopens.
- Broken copies: as before. `F_hiddenLimit` is missed at length 10 and by enumeration to 4, caught at length 25.
  `I_sameOrigin` missed everywhere.

## 07:05 to 07:13 The last runs, and two late corners

- Third form of `asSeen`, real program: 10,000 random of length 10 (seed 2): 0 disagree, 452 s. 2,000 of length 14 on
  the wider alphabet (seed 5): 0. 1,500 of length 25 on the wider alphabet (seed 6): 0. 300 with real reopens
  (seed 3): 0. Control copy, 2,000: 0. Broken copies at length 10, seed 7: see the table in `REPORT.md`.
- **The prediction "0 disagreements" was WRONG at length 25.** `I_sameOrigin`, which is the real program inside one
  record, stopped at history 244 of seed 8 on the same history as `F_hiddenLimit`. Run on the real program:
  `JUDGE=random SEED=8 N=250 LENGTH=25 RULES=seen`: 1 of 250. `save x3, archive 1, archive 3, undo, undo, archive 1`:
  the undone archive of note 3 stays, though it was made after the undone archive of note 1 that the new edit gives
  up. So the earlier "catch" of F at length 25 (171 histories, under the first form) was a false catch too.
- Fourth form (give up each undone edit that is met, one by one): seed 8: 0 of 250. Seed 9, length 25: 1 of 600.
  `save x3, archive 2, undo, undo, archive 1`: the undone archive of note 2 goes together with the undone save.
- Fifth form (all undone edits made after an undone save go; of the rest, the archive of the same note goes): seed 8:
  0 of 250. Seed 9: 0 of 600. Seed 5 wider, first 700: 0. Seed 2, first 1,500: 0. `REDO=third` keeps the third form.
- Stopped for time: the enumeration against 7 of the 12 broken copies, and reruns of the big runs and of
  `F_hiddenLimit` at length 25 under the fifth form.
- Revision: the files of this folder on top of `e23b495`.
