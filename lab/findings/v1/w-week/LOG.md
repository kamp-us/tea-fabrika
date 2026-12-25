# The week: log

Revision at the start: `e23b495`. Commands are run from `lab/`.

## Prediction 1, frozen before the first run (06:53 UTC)

- **Control** (no layout change, no lost reply made late): every order goes right. The old Undo click says `changed`,
  because the other client's archive wrote over the save.
- **Copy** (a new record filled from what the old one shows): the first wrong answer is the retry of the lost archive.
  The copy can only be filled through `save`, and `save` hands out ids itself. Milk was archived, so it is not shown
  and not copied. Eggs becomes note 1 in the copy. The retry says "archive note 1" under its old message id. The new
  record never saw that id, so it runs as new and archives eggs. Wrong note, in every order.
- **Upgrade in place** (same record, new code, a new state that takes over from the old one at the first write): the
  retry gets its saved answer. Less sure about the old Undo click: I expect `changed`, but Undo is now over a state
  the old edit never touched, so it may throw or take back nothing and say `undone`. If anything is wrong here it is
  the Undo click, in the orders where it comes first.
- A caller cannot tell a replayed answer from a new one in any way of the week: the answer has no mark.

## Run 1 (06:53 UTC), 30 runs

Command: `npx vitest run findings/v1/w-week/`. Control: right in 6 of 6 orders. In place: right in 6 of 6. Copy: wrong
in 6 of 6, first at the retry of the lost archive, which archived eggs. Prediction 1 held for control and copy. The
doubt about Undo in place did not come true: the click said `changed` in every order.

Two failed attempts before this run. Brief first read the notebook inside its handler: the step never ended, in the
control too. A read of another program has to be asked for as outside work (`Command`). And layout B did not open on
the old record until it named the two old library states as gone (`State.retire`).

## Prediction 2, frozen before the run of the one change (06:56 UTC)

The copy is filled by sending the old record's inputs again, in order, under their own message ids, in place of saving
what the old one shows. Then milk is note 1 again and is archived, and the retry finds its message id answered and gets
the saved answer. I expect all 6 orders to go right. Risk: the old Undo button may now name a real edit in the copy and
say `undone`, if the name of an edit does not depend on the record.

## Run 2 (06:54 UTC), 25 tests

Command: `npx vitest run findings/v1/w-week/`. 25 pass: control 6, in place 6, copy 6 (each asserts the wrong answer),
the copy with the one change 6, the smallest trace 1. Prediction 2 held: all 6 orders go right, and the old Undo click
says `changed` in the copy too. `npx tsc --noEmit -p findings/v1` is clean. Revision under test: `e23b495` plus this
folder. No seeds: nothing in the week is random but the store's folder names and the history mark in the button.

## Prediction 3, frozen before the run (06:56 UTC): a button that is still good at the layout change

One notebook: save milk, save eggs, keep the button (it names the save of eggs), change the layout, reopen, click.
Right is `undone` with milk alone left, or a plain refusal with both notes left. I expect a refusal both ways: in
place, because Undo is now over a state the old edit never touched; in the copy filled with the inputs, because the
history mark in the button belongs to the old record. So the upgrade loses the user's last Undo, and says so. Wrong
would be `undone` with eggs still shown, or another note gone.

## Run 3 (06:57 UTC), 3 tests

Command: `npx vitest run findings/v1/w-week/ -t "still good"`. Prediction 3 held. Control: `undone`, milk left. In
place and the copy filled with the inputs: `changed`, both notes left. In place the notebook offers no Undo after the
upgrade (`Empty`). The whole folder: 28 tests pass.
