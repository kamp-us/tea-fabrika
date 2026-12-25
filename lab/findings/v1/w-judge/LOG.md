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
