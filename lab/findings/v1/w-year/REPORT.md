# What does a year cost?

**The answer.** The record's age costs disk and nothing else we could measure. What costs time is the size of the state
now. A process with a small state opens in about 20 ms after 40,000 steps, the same as after 1,000, and in 8 ms after
100,000. A retry of an old message
id takes 2.2 ms at 100 steps and at 40,000 (4.5 to 5.1 ms at 100,000, on a busy machine). A read never waits. What
grows with age is the disk: 340 to 2,000 bytes of
file for each step, so 0.2 to 1 GB for a year of one save a minute.

**What would hurt first in a real year: Undo, even with `keep: 50`.** On the keyed page with 10,000 notes it takes
56 ms a save, 4.3 seconds to open, and 9.2 seconds to answer the last of 100 saves sent at once. The same page with no
Undo takes 1 ms, 0.1 seconds and 0.04 seconds. At one save a minute that size comes in the first week. We did not find
out why (another worker has Undo).

**Next:** one state that holds a list that only grows. The plain page (all notes in one
list) pays 3 ms for a save at 1,000 notes and 20 ms at 10,000, and 100 saves sent at once then take 2.5 seconds. A
fold that keeps an index in one state is worse: it opens in 26 ms at 1,000 notes and 584 ms at 4,000. Neither is
the kernel's age. Both are a whole state checked, written or read for each step. The keyed page (one state for each
note) has the same notes and stays at 1 ms a save to 30,000.

This was one pass of 25 minutes. The largest record is 100,000 steps, and only for the small state. Three of the seven
questions did not
run. See the end.

## The numbers

Medians. Open is the median of 5 (min to max in brackets). Each machine run had one core of four.
"Steps" is the count of real `save` messages on record. "File" is the size of the ledger file divided by the steps.

| Page                              | Steps  | Save, ms | Open + first read, ms  | Read one note, ms | 100 at once: last answer, ms | File, bytes a step |
| --------------------------------- | ------ | -------- | ---------------------- | ----------------- | ---------------------------- | ------------------ |
| keyed (one state a note)          | 100    | 2.5      | 19 (9 to 34)           | 0.12              | 104                          | 614                |
| keyed                             | 1,000  | 1.6      | 26 (13 to 32)          | 0.09              | 85                           | 639                |
| keyed                             | 10,000 | 1.0      | 102 (84 to 121)        | 0.12              | 41                           | 806                |
| keyed                             | 30,000 | 1.0      | 232 (221 to 310)       | 0.06              | 55                           | 855                |
| plain (one list)                  | 100    | 3.1      | 21 (17 to 24)          | 0.11              | 292                          | 614                |
| plain                             | 1,000  | 3.1      | 17 (16 to 30)          | 0.17              | 351                          | 610                |
| plain                             | 4,000  | 8.4      | 33 (30 to 44)          | 0.17              | 958                          | 766                |
| plain                             | 10,000 | 19.9     | 62 (60 to 74)          | 0.30              | 2,552                        | 815                |
| fold (a word index over the list) | 100    | 4.1      | 25 (21 to 37)          | 0.11              | 262                          | 860                |
| fold                              | 1,000  | 6.5      | 26 (22 to 28)          | 0.11              | 853                          | 1,085              |
| fold                              | 2,000  | 9.4      | 39 (30 to 49)          | 0.12              | 1,632                        | 1,243              |
| fold                              | 3,000  | 23.9     | 262 (252 to 265)       | 0.13              | 2,253                        | 1,289              |
| fold                              | 4,000  | 24.1     | 584 (572 to 792)       | 0.18              | 3,098                        | 1,291              |
| keyed with Undo, `keep: 50`       | 100    | 5.7      | 28 (23 to 44)          | 0.13              | 396                          | 1,065              |
| keyed with Undo, `keep: 50`       | 1,000  | 8.7      | 25 (21 to 41)          | 0.07              | 1,109                        | 1,806              |
| keyed with Undo, `keep: 50`       | 10,000 | 56.4     | 4,257 (4,120 to 4,989) | 0.06              | 9,178                        | 1,999              |

"Save" is the mean over the seeding of that row, so it averages the sizes below it.

The control that splits age from size (`small-state.test.ts`): 100 notes, then steps that add nothing.

| Steps on record | Open + first read, ms (5 runs, sorted) | Step bytes | Inbox bytes | Snapshot bytes (count) | File, bytes a step |
| --------------- | -------------------------------------- | ---------- | ----------- | ---------------------- | ------------------ |
| 1,000           | 37, 44, 58, 58, 69                     | 65,540     | 36,618      | 0 (0)                  | 311                |
| 10,000          | 21, 21, 23, 26, 26                     | 788,331    | 350,898     | 78,859 (11)            | 326                |
| 40,000          | 18, 18, 20, 20, 20                     | 3,279,545  | 1,398,498   | 351,281 (49)           | 338                |
| 100,000         | 7, 8, 8, 9, 22                         | 8,276,814  | 3,493,698   | 903,294 (126)          | 342                |

The 100,000 row is its own record (`results/small-state-100000.json`), made in one go while two other runs were on the
machine.

A message id sent again (`retry.test.ts`, 7 runs each, median):

| Steps on record | Retry of the first id, ms | Retry of the newest id, ms | A new message, ms |
| --------------- | ------------------------- | -------------------------- | ----------------- |
| 100             | 2.66                      | 2.47                       | 1.68              |
| 10,000          | 2.03                      | 2.16                       | 0.91              |
| 40,000          | 2.29                      | 2.27                       | 0.83              |
| 100,000         | 5.13                      | 4.51                       | 1.19              |

The 100,000 row is its own record (`results/retry-100000.json`), run next to two other runs. A new message was slower
there too (1.19 against 0.83), so part of the rise is the machine. The rest we cannot place: first and newest ids cost
the same, so it is not a scan from the start.

## Each question

1. **Open.** Linear in the size of the state now, not in the steps ever taken. The control is flat from 1,000 to 40,000
   steps. There is a snapshot already (`candidates/joined/kalfa/Store.ts`): all states at one place, taken when the
   steps since the last one weigh more than it and at least 65,536 characters. Open reads the newest snapshot and the
   steps after it. The keyed page opens in 232 ms at 30,000 notes, about 7.5 ms for each 1,000 notes of state. A replay
   of an old message id does not need the snapshot to hold anything: the answer is on the step record, and the id is in
   the inbox. Both are kept for good, which is question 2.
2. **The answered ids.** They are the inbox entries, named `in:<message id>`, and the answers are on the step records.
   Nothing is ever forgotten. Lookup is 2.2 ms to 40,000 and about 5 ms at 100,000. The inbox costs 35 to 55 bytes a step for a short
   payload (1.6 MB of rows at 30,000 saves), so about 29 MB of rows for a year. A design, not built: forgetting by age
   alone is not honest, since a sender that retries after the age is taken for new, and its note is saved twice with
   two ids. That is the smallest wrong answer, and it is the copy bug's shape. Forgetting by the caller's "I have it"
   is honest only if the caller never sends that id again. The smallest honest rule is both: drop an id when its sender
   has said it has the answer, and refuse (not accept as new) any id older than the oldest kept place. That needs
   message ids that carry their place or time, which they do not today.
3. **Events.** Not run. From the source: `Process.events` is `store.said(0)`, always from the first step, and it reads
   every step record, with or without events. The store's `said(after)` already takes a place, so "start from a place"
   is one argument on the process, not a new part. The cost of a late listener is reading all step bytes: 82 bytes a
   step with no change, 250 with a save.
4. **Reads.** A read is computed from the state in memory each time and never waits for a step. `find` by id over one
   list of 10,000 notes takes 0.30 ms. So a scan is cheap long after the save is not. The read through a fold's index
   was not measured, so there is no crossover number. What we can say: the fold cost more at every size we ran (save
   24 ms and open 584 ms at 4,000), to save a read that costs 0.3 ms at 10,000.
5. **The disk.** At the largest size run: keyed 855, plain 815, fold 1,291, small state 342, Undo `keep: 50` 1,999
   file bytes a step. The file is about 1.3 to 3 times the row bytes. Snapshots are never deleted: 49 of them at
   40,000 steps in the control, and 9.8 MB of snapshots next to 7.7 MB of steps for keyed at 30,000. Undo with all
   history was not run here.
6. **Load.** 100 messages sent at once were answered in the order sent, at every size and every page. The last one
   waits for all the steps before it: 55 ms keyed at 30,000, 2.5 s plain at 10,000, 3.1 s fold at 4,000. A read sent
   with them came back in 0.15 to 0.35 ms: it does not wait behind them.
7. **The worst case found.** The fold's open: 26 ms at 1,000 notes, 39 at 2,000, 262 at 3,000 and 584 at 4,000. It is a jump, not a
   line: 1.5 times more notes cost 6.7 times more. The 2,000 and 3,000 rows are from a second record
   (`results/fold-2000-3000.json`). A guess at the cause, not checked: open reads the newest snapshot and then every
   step after it, a fold's steps are heavy (each one carries the index's change), and a snapshot is taken only when the
   steps since the last one outweigh it, so up to one whole snapshot's weight of steps is read and applied at open.

## A year: 525,600 steps

| Page                          | Disk for the year               | Open at the end            | Save at the end          | How sure                                         |
| ----------------------------- | ------------------------------- | -------------------------- | ------------------------ | ------------------------------------------------ |
| Small state, steps add little | 0.18 GB (342 bytes a step)      | 20 ms or less              | 1 ms                     | Fairly: flat over 100x, projected 5x further     |
| keyed, a note a step          | 0.45 GB (855, still rising)     | about 4 s (7.5 ms / 1,000) | 1 ms                     | Disk fair. Open is a straight line drawn 17x out |
| plain, a note a step          | 0.43 GB or more                 | about 3 s                  | about 1 s (2 ms / 1,000) | Low: a line through four points, drawn 50x out   |
| fold                          | 0.7 GB or more                  | unknown, not a line        | unknown                  | None                                             |
| keyed with Undo, `keep: 50`   | about 1.05 GB (1,999 at 10,000) | minutes, if it is a line   | seconds, if it is a line | Low: 4.3 s and 56 ms at 10,000, shape not known  |

## What it cannot tell us

- Nothing above 100,000 steps was run, and above 30,000 only the small state. Every year number is a line drawn past the data. The bytes a step were still
  rising slowly at the largest sizes.
- The seeding is honest (every step is a real message through the front door) but it is one sender, one short payload,
  no failures, no outside work, no takeovers and no restarts while seeding.
- In `year.test.ts` the state grows with the steps, so its open numbers show state size. Only the control shows age.
- The ledger here is a local SQLite file. The product's remote ledger may have other costs for a read at open.
- The retry prediction from the source (a scan of the inbox) was wrong, and we did not find out why it is flat. An
  index on the entry id in the ledger is the likely reason. That is a guess.
- We did not find out why the fold's open is not a line, or why Undo with `keep: 50` costs 4.3 s to open at 10,000.
  Its snapshots (8.7 MB) and steps (7.3 MB, 729 bytes each) are both heavy, which fits the same guess as the fold.
- Events, a read through a fold index, Undo with all history at age, and any forgetting patch were not run.
- One run of each size. The spread shown is across 5 opens of one record, not across records or machines.

## Run it

From `lab/`, after the set up in `lab/WORKERS.md` and the four `setup.mjs` scripts:

```sh
WAY=keyed SIZES=100,1000,10000,30000 npx vitest run findings/v1/w-year/year.test.ts   # also plain, fold, keyed-undo-50
npx vitest run findings/v1/w-year/small-state.test.ts      # OUT=small-state-100000 SIZES=100000 for the big one
npx vitest run findings/v1/w-year/retry.test.ts            # OUT=retry-100000 SIZES=100000
```

Results are in `results/`. Predictions and what went wrong are in `LOG.md`. Nothing outside this folder was changed, and
the kernel was not patched.
