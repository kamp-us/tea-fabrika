# One bad week in the life of a notebook

**The first wrong answer.** After Notes is replaced by a **copy** (a new record filled from what the old one shows),
the retry of a lost `archive` message archives the wrong note. Client 2 archived milk (note 1) and never saw the reply.
The copy is filled through `save`, which hands out ids itself, and milk is not shown any more. So eggs becomes note 1.
The retry says "archive note 1" under its old message id, the new record never saw that id, runs it as new, and
answers `{"id":1,"text":"eggs b.ts","archived":true}`. This happens in all 6 orders. The caller cannot see that its
retry was run as a new message.

**The one change.** Fill the new record with the old record's inputs, in order, under their own message ids, in place
of saving what the old one shows (one block in [`week.test.ts`](./week.test.ts), marked `THE ONE CHANGE`). Then milk
is note 1 again and archived, the retry gets its saved answer, and all 6 orders go right. It costs a read of the
record file: the public contract cannot do it (see below). Fairly sure for this week, not sure beyond it.

**The command**, from `lab/` after the setup in [`../REPORT.md`](../REPORT.md):

```sh
npx vitest run findings/v1/w-week/
```

It prints each move with what was expected and what came, then `THE FIRST WRONG ANSWER` or `THE WEEK WENT RIGHT`, and
writes one trace for each run to [`results/`](./results/) (`<way>-<order>.txt`). 28 tests pass, and
`npx tsc --noEmit -p findings/v1` is clean. To see the week go right, read `copy-fixed-*.txt` beside `copy-*.txt`.
Revision: `e23b495` plus this folder. Predictions were frozen in [`LOG.md`](./LOG.md) before each run.

**The upgrade in place went right** in all 6 orders (same record, new code, a new state that takes over the old list
at the first write). So did the control. The week did not break candidate 2 itself: it broke the copy.

## The week

Two notebooks, A and B, each in its own store folder, both with the process id `p`. The client is fixed for the whole
week: typed inputs sent by message id (`send`), and reads of outputs. Programs: candidate 2's Notes
([`../candidate2/pages.ts`](../candidate2/pages.ts)), the joined Watch with a fake worktree, and a Brief and a second
Notes layout in [`programs.ts`](./programs.ts).

| Move  | What                                                              | Expected                    |
| ----- | ----------------------------------------------------------------- | --------------------------- |
| 1     | A: client 1 saves milk, and keeps the Undo button                 | note 1                      |
| 2     | B: saves bread, under the same message id as move 1               | note 1 in B                 |
| 3     | A: client 1 saves eggs                                            | note 2                      |
| 4, 5  | Brief is connected late and Watch is started. A: saves tea        | note 3, Brief hears 3 alone |
|       | Watch is asked to scan two files. The outside answer is held back |                             |
| 6, 7  | A: client 2 archives milk. The reply is dropped                   | A shows eggs and tea        |
| 8     | The layout change, then everything is killed and opened again     | A shows eggs and tea        |
| 9..17 | U, R and S in one of 6 orders. A and B are read after each        | see below                   |
| 18    | A's record holds each `saved` event once                          | one each                    |
| 19    | Brief heard no save twice                                         | 3 alone                     |

- **U**, the old Undo click: `changed`, because the archive wrote over the save it names.
- **R**, the retry of the lost archive, same message id: the first answer again, and nothing changes.
- **S**, the late scan answer: Brief reads A then, and says which notes are about each file (`a.ts`: none, `b.ts`: eggs).

## Each order and its result

| Way                              | URS   | USR   | RUS   | RSU   | SUR   | SRU   |
| -------------------------------- | ----- | ----- | ----- | ----- | ----- | ----- |
| control (no layout change)       | right | right | right | right | right | right |
| in place (same record, layout B) | right | right | right | right | right | right |
| copy, filled from what is shown  | wrong | wrong | wrong | wrong | wrong | wrong |
| copy, filled with the inputs     | right | right | right | right | right | right |

In the copy the first wrong answer is always R, at move 9, 12 or 15 by where R stands in the order. After it A shows
tea alone: eggs is gone and nobody asked for that. B never changed in any run. No event was said twice in any run.

**The smallest trace** (the last test in the file, 5 messages, one notebook, no Brief, no Watch, no layout change):
save milk, save eggs, archive 1 as `m3`, copy what is shown into a new record, send `m3` again. It archives eggs.

## A button that is still good at the layout change

Asked after the week, with its own frozen prediction: save milk, save eggs, keep the button for eggs, change the
layout, reopen, click. Traces: `results/button-*.txt`.

| Way                          | The button the notebook offers after | The old click | Shows after |
| ---------------------------- | ------------------------------------ | ------------- | ----------- |
| control                      | the same one                         | `undone`      | milk        |
| in place, layout B           | none (`Empty`)                       | `changed`     | milk, eggs  |
| copy, filled with the inputs | a new one, under a new history mark  | `changed`     | milk, eggs  |

No silent undo and no wrong note. But both layout changes take the user's last Undo away, and the answer is
`changed` though nothing changed: the word for "another edit came in between" is the only refusal the contract has.
In place the notebook then offers no Undo at all until the next edit.

## What the API could not express

1. **Pin.** Candidate 2's Notes has no `pin` input. The week saves milk and does not pin it.
2. **A second client.** The API has no word for who sends. Client 2 is a prefix on a message id, and nothing else.
3. **A copy.** There is no public way to fill a new record so that note ids and answered message ids carry over.
   `save` gives a new id, archived notes are not shown, and a message id is known only to the record that saw it. The
   one change reads the old record's inbox from the store file. That is the harness reaching past the contract, and it
   is the finding: a copy that is safe for late messages needs something the contract does not give.
4. **A new answer told apart from a replay.** The retry's answer is the same bytes as the first answer, in all 18
   right runs. In the 6 wrong runs the retry was run as new, and the answer looks the same as a replay would. A caller
   has no way to ask "did you run this now, or is this the saved answer?".
5. **Brief reading the notebook.** No edge reads an output. The host hands Brief a `Notebook` service, and Brief asks
   through `Command`, as outside work. The read is new at the time of the answer and is then saved in Brief's record.
6. **Which notebook a message is for.** B got the same message id as A's first save and the same local ids, and
   stayed right, only because the client held two handles. Nothing in a message or a button names its notebook, apart
   from the history mark in the Undo button (`origin`, question 3 of the main report).

## Failed attempts

- Brief first read the notebook inside its handler. The step never ended, in the control too. Fixed by `Command`.
- Layout B did not open on the old record: `NotOpened`, until it named Audit's and Search's states as gone with
  `State.retire`. The kernel's message said exactly what to write. Layout B has no Audit and no Search after that, so
  `trail` is empty after the upgrade. The week does not check `trail`.
- A variant of layout B with Undo over both the old and the new state was built for the case where the Undo click
  went wrong in place. It never did, so the variant was removed.

## What this cannot tell us

- One week, one seed-free script, one author. The late three were tried in all 6 orders, the earlier moves in one.
- In the week the old Undo button was stale by the time it was clicked. The button that is still good was tried on
  two saves only, and only for the last edit.
- The copy is a new process id in the same store file, not a new store. A connection across two stores was not tried.
- The copy with the one change says all three `saved` events again in the new record. Brief did not hear them, because
  its connection was new and started from now. A listener that starts from the first event would hear each save twice
  across the two records. Not run.
- The one change was run with 4 inputs and no undo among them. An old `undo` input sent again to a new record names
  an edit by the old record's history mark, so it may say `changed` there and leave the copy unlike the original.
- The scan was asked of the outside twice across the reopen, and `scanned` was said once. The fake always gives the
  same answer. Two different answers were not tried.
- Whether an in-place upgrade stays right for a layout change that must rewrite the old state at open was not tried:
  this one moves lazily, at the first write.
