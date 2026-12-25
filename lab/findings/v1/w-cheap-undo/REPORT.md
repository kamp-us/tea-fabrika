# Cheap Undo: the history as one small state for each edit

## The answer

**The target is met, by a small margin, with the same history kept.** At 10,000 notes one save costs about 26 ms
plain. With the copy of the library that keeps one small state for each edit (`lib/Keyed.ts`) it costs 47 to 50 ms
at depth 0, 1,000 and 10,000: 1.7 to 1.9 times plain. The original costs about 78 ms at depth 1,000 (2.8 times
plain) and, on the line through its measured points, about 300 ms at depth 10,000 (not measured, see below).

- **The guess was right.** The cost of the original follows the depth of the history, about 0.025 ms for each
  edit kept, at every notebook size. The copy is flat in depth: 3.1, 2.0 and 2.5 ms a save at 100 notes at depth
  100, 1,000 and 10,000.
- **Nothing was dropped.** Every edit is still kept and still goes back. The library's own 96 tests pass against
  the copy with no test changed. 200 undos, a reopen and 200 redos give the same answers and the same list as the
  original.
- **The bill did not move to reopen.** The copy reopens in about 300 ms at depth 10,000. The original took 45 ms
  at depth 1,000 and 105 ms at depth 3,000, which is the same line. Reopen grows with depth in both.
- **What it costs.** 152 new lines in the library (555 against 472). About 8 percent more bytes for each save
  (625 against 578) and 1.5 percent more in the whole record at 10,000 notes and depth 1,000. One meaning-neutral
  but visible change: the saved state `edits/log` is now a small index, and the edits are in the families
  `edits/done` and `edits/gone`. A record written by the original cannot be read by the copy without a migration.
- **How sure.** Sure that the copy is flat in depth and that the original is not: every run shows it. Less sure
  of "within 2 times": the margin is small, single medians moved by 20 to 30 percent between rounds, and the
  depth 10,000 cell at 10,000 notes ran once, beside other jobs.

**What is left is not the history.** At 10,000 notes and depth 0 the original and the copy both cost about 20 ms
more than plain. That part follows the size of the notebook. Timed alone on a list of 10,000 notes
(`results/left-10000.json`), about 14 of those 20 ms are:

- **The library's, 8.8 ms:** two marks of the whole list at every step (4.4 ms each: one `JSON.stringify` and a
  walk over its 528,000 characters), to see a change that was made without the library.
- **The kernel's, 5.2 ms:** the watcher reads the list, and the kernel decodes and freezes the whole list a
  second time for that read, since the step has just written it.
- Putting the undo change on the list costs nothing (0.01 ms).

One run of the copy with the marks off gave 41.8 ms and another 47.4 ms a save, so the grid is too noisy to show
the 8.8 ms on its own. A mark kept up by the change and not by the whole list, and a kernel that keeps the value
a step has just written, would bring a save near plain. Neither is built here.

## How the two sizes were set apart

- **Seeding.** The plain page writes all the notes in one step (`seed`): 49 ms for 10,000 notes. Then the page
  under test opens that record. The library was not there for the seed, so the history starts at depth 0 at any
  size. Opening a plain record with the Undo page works: the library has no marks yet and takes the list as it is.
- **Depth.** `flip` changes one note and leaves the size alone. Each flip is one edit in the history.
- **Each cell.** 15 saves, 15 flips, 5 undos, 5 redos, then a kill, a reopen with a first read, and two steps.
  So the depth at the end of a cell is the named depth plus 32.
- **Not run: the original at depth 10,000.** Each step there costs about a quarter of a second, and building it
  step by step takes most of an hour. It was measured at depth 1,000 everywhere and 3,000 at 100 notes (88.2 ms a
  save). "About 300 ms at depth 10,000" is a straight line through those, not a measurement.

## The dominant cost in the original

At 1,000 notes and depth 1,015 the history is one state of 224 KB, and a step took 24.5 ms. The kernel's own
passes over that state, timed alone on the real saved value (`results/parts-1000-1000.json`):

| pass over the history state                                    | ms  | how often in a step |
| -------------------------------------------------------------- | --- | ------------------- |
| decode (`Schema.decodeUnknownSync`), when the library reads it | 7.7 | once                |
| encode (`toSaved`), when the library writes it                 | 7.2 | once                |
| `Patch.between` (kept value against the new one)               | 2.1 | once                |
| one deep copy (what applying a patch costs)                    | 2.7 | once, in the store  |

The same passes over the list of 1,000 notes cost 0.5, 0.5 and 0.3 ms. So about 20 of the 24.5 ms are the kernel
decoding, encoding and comparing the history state, and three quarters of that is decode and encode. The write to
the store is small: a step saves 570 bytes at any depth, because the kernel saves a patch.

**Whose cost is it.** The kernel charges for the whole of any state a step touches. The library chose to keep a
value that grows without end in one state. Either side can cure it. The library's cure is measured here.

## The cures

| cure                                                      | built               | result at equal depth                                                                                                                                                                                                                                                     |
| --------------------------------------------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| (a) a family, one member for each edit, and a small index | yes, `lib/Keyed.ts` | flat in depth; target met; tables below                                                                                                                                                                                                                                   |
| (b) chunks                                                | no                  | not built. The original at depth 100 is one chunk of 100: it costs 3 to 4 ms more a save than (a) at 100 notes (6.8 against 3.1) and 2 ms more at 1,000 (6.9 against 4.8). So chunks would be flat too, and dearer than (a) by the size of a chunk.                       |
| (c) edits kept as patches only                            | nothing to do       | the original already keeps each edit as two patches (redo and undo), never a whole value, unless a step rewrote most of a state. A flip adds about 1.1 KB to the record at any notebook size.                                                                             |
| (d) an append-only state in the kernel                    | no                  | not built. From the parts table: a kernel that kept the decoded value and skipped the compare would save decode and compare (about 10 of 20 ms at depth 1,000) and still encode the whole history, so it stays linear in depth unless encode is also made to grow by one. |

How (a) works: `edits/log` holds `top`, `base`, `holes`, the keys of the edits taken back, the marks and the
origin. A new edit writes one member of `edits/done` and the index. Undo reads edits from the top down until one
is in its scope, moves it to `edits/gone`, and the top comes down. Its known slow cases, not measured:

- Two commands over different states: a command reads past every newer edit of the other, one small state each.
- Redo reads every edit that was taken back (200 of them: 4.7 to 5.2 ms a redo at 1,000 notes).
- When the history is let go (a change made without the library, or `keep`), old members stay in the record as
  `null`. The original dropped them from its one state.

## Tests that changed

None. `npx vitest run -c findings/v1/w-cheap-undo/vitest.config.ts` from `lab/` runs
`findings/edits/test/*.test.ts`, `findings/v1/test/notes.test.ts` and `identity.test.ts` unchanged, with every
import of the original library sent to the copy: 5 files, 96 tests pass. The same one unhandled error
(`Service not found: CurrentStep`, from `edits.test.ts`) shows with the original too. One test in `edits.test.ts` sizes the history by
reading `edits/log`. With the copy that state is the small index, so the size it sees is smaller than the real
history. It still passes, and it is the one place where the tests look at the shape the copy changed.

## Grid, one run each, four jobs at once on four cores (median of 15 saves, lowest to highest)

| notes | depth | plain save ms       | original save ms    | keyed save ms        |
| ----- | ----- | ------------------- | ------------------- | -------------------- |
| 100   | 0     | 6.1 (2.5 to 15.6)   | 7.4 (2.8 to 17.1)   | 9 (2.3 to 12.2)      |
| 100   | 100   |                     | 6.8 (5.9 to 13.2)   | 3.1 (2 to 5.3)       |
| 100   | 1000  |                     | 28.6 (22.4 to 44.1) | 2 (1.7 to 2.7)       |
| 100   | 10000 |                     | not run             | 2.5 (1.6 to 16.4)    |
| 1000  | 0     | 5 (3.5 to 21.8)     | 4.7 (4.1 to 5.9)    | 5.6 (4.1 to 11.2)    |
| 1000  | 100   |                     | 6.9 (6.1 to 8.3)    | 4.8 (3.9 to 8.8)     |
| 1000  | 1000  |                     | 39.6 (24.9 to 75.3) | 4.9 (4 to 13)        |
| 1000  | 10000 |                     | not run             | 4.8 (4.2 to 39)      |
| 10000 | 0     | 40.2 (37.8 to 86.1) | 34.6 (32.7 to 93.8) | 47.5 (35.5 to 130.2) |
| 10000 | 100   |                     | 37.1 (34.5 to 47.9) | 37.1 (33.6 to 107.4) |
| 10000 | 1000  |                     | 83 (58.3 to 142.1)  | 37.7 (35.2 to 63.5)  |
| 10000 | 10000 |                     | not run             | 49.1 (37.9 to 71.7)  |

## 10,000 notes, alone on the machine, three rounds (median of the three medians, lowest to highest median)

| way      | depth | save ms             | flip ms             | undo ms              | redo ms               | reopen ms             | first step after reopen ms | bytes per save | record bytes | rounds |
| -------- | ----- | ------------------- | ------------------- | -------------------- | --------------------- | --------------------- | -------------------------- | -------------- | ------------ | ------ |
| plain    | 0     | 26.2 (25.9 to 27.6) | 31.8 (28.7 to 32.6) | none                 | none                  | 48.4 (45.8 to 63.8)   | 32.2 (32 to 32.2)          | 189            | 1750703      | 3      |
| plain    | 1000  | 27.3 (25.4 to 31.9) | 27.3 (22 to 30.7)   | none                 | none                  | 107.6 (84.6 to 121.5) | 40.3 (22.2 to 40.3)        | 194            | 1956581      | 3      |
| original | 0     | 52.8 (41.2 to 53.2) | 47.2 (38.3 to 56.7) | 35.9 (35.4 to 58.1)  | 35.1 (34.3 to 44.3)   | 54.9 (46.3 to 57.1)   | 42.3 (42.1 to 42.8)        | 560            | 1768539      | 3      |
| original | 1000  | 77.6 (74.5 to 91)   | 86.5 (80.8 to 95.4) | 97.3 (95.6 to 110.1) | 102.4 (97.5 to 122.6) | 58.2 (52.3 to 71.7)   | 75.5 (73.4 to 88.1)        | 578            | 3211697      | 3      |
| keyed    | 0     | 46.7 (45.7 to 52.2) | 42.9 (35.5 to 52.3) | 35.3 (35.1 to 53.6)  | 35.7 (31.7 to 41.2)   | 48.7 (43 to 50.6)     | 45.6 (38.3 to 67.7)        | 608            | 1771442      | 3      |
| keyed    | 1000  | 49.6 (37.6 to 59.7) | 39.8 (38.9 to 41.5) | 41.1 (33.8 to 55.9)  | 43.6 (36.1 to 45.3)   | 75.5 (69.7 to 77)     | 41.4 (40 to 45.6)          | 625            | 3259417      | 3      |

## Every cell, first run

| way      | cell                     | save                 | flip                 | undo                   | redo                   | reopen ms | first read ms | first step after reopen ms | bytes per save | record bytes | ms to build the depth |
| -------- | ------------------------ | -------------------- | -------------------- | ---------------------- | ---------------------- | --------- | ------------- | -------------------------- | -------------- | ------------ | --------------------- |
| plain    | 100 notes, depth 0       | 6.1 (2.5 to 15.6)    | 4.4 (1.8 to 8.5)     | none                   | none                   | 12.8      | 0.8           | 2.2                        | 150            | 10569        | 0                     |
| plain    | 1000 notes, depth 0      | 5 (3.5 to 21.8)      | 6.3 (5.6 to 14.6)    | none                   | none                   | 14.1      | 3             | 7                          | 153            | 56517        | 0                     |
| plain    | 10000 notes, depth 0     | 40.2 (37.8 to 86.1)  | 37.3 (23.6 to 49.6)  | none                   | none                   | 62.4      | 13.2          | 25                         | 189            | 1750701      | 0                     |
| original | 100 notes, depth 0       | 7.4 (2.8 to 17.1)    | 8.5 (4 to 13.1)      | 9.9 (6.3 to 13.6)      | 8.5 (7.5 to 17.2)      | 11.9      | 0.7           | 8.8                        | 513            | 27362        | 0                     |
| original | 100 notes, depth 100     | 6.8 (5.9 to 13.2)    | 7.7 (6.3 to 11.9)    | 13.8 (12.8 to 17.4)    | 12.9 (12.5 to 18.1)    | 8.6       | 0.4           | 11.1                       | 529            | 124305       | 490                   |
| original | 100 notes, depth 1000    | 28.6 (22.4 to 44.1)  | 25.9 (22.5 to 29.5)  | 57 (49.1 to 108.4)     | 48.2 (46.1 to 68.1)    | 45.1      | 0.6           | 22.2                       | 563            | 1145146      | 14091                 |
| original | 1000 notes, depth 0      | 4.7 (4.1 to 5.9)     | 5.5 (4.6 to 10.1)    | 5.5 (5.1 to 6.1)       | 5.6 (5.2 to 6.2)       | 10        | 0.8           | 5.9                        | 520            | 141556       | 0                     |
| original | 1000 notes, depth 100    | 6.9 (6.1 to 8.3)     | 7.5 (6.3 to 11.1)    | 13.4 (11.6 to 22.1)    | 11.1 (10.3 to 12.4)    | 14.2      | 1             | 9.3                        | 565            | 204786       | 525                   |
| original | 1000 notes, depth 1000   | 39.6 (24.9 to 75.3)  | 38 (26.5 to 54.5)    | 68.7 (57.4 to 75)      | 76.6 (53.7 to 93.2)    | 35.7      | 1.1           | 25.5                       | 570            | 1420198      | 18052                 |
| original | 10000 notes, depth 0     | 34.6 (32.7 to 93.8)  | 40.5 (33.9 to 57.4)  | 36.7 (30.8 to 39.5)    | 30.9 (29.8 to 35)      | 34.8      | 9.7           | 34.8                       | 560            | 1768540      | 0                     |
| original | 10000 notes, depth 100   | 37.1 (34.5 to 47.9)  | 36.6 (34.6 to 44.3)  | 41 (38.5 to 41.8)      | 38.1 (37.2 to 49.9)    | 39.8      | 8             | 43.5                       | 571            | 1831864      | 2995                  |
| original | 10000 notes, depth 1000  | 83 (58.3 to 142.1)   | 59.8 (56.2 to 64.9)  | 88.1 (79.2 to 113.2)   | 87 (81.3 to 106.7)     | 54        | 7.9           | 56.7                       | 578            | 3216505      | 45633                 |
| original | 100 notes, depth 3000    | 88.2 (66 to 129.4)   | 76.9 (70.6 to 124.2) | 169.6 (159.9 to 208.2) | 154.5 (146.6 to 171.6) | 105       | 0.8           | 77.8                       | 564            | 3602839      | 120247                |
| keyed    | 100 notes, depth 0       | 9 (2.3 to 12.2)      | 3.4 (2.2 to 18.1)    | 4.2 (3.1 to 7)         | 7.6 (6.5 to 13.7)      | 11.9      | 0.8           | 4.2                        | 560            | 30057        | 0                     |
| keyed    | 100 notes, depth 100     | 3.1 (2 to 5.3)       | 2.3 (2 to 7.6)       | 2.8 (2.6 to 10.8)      | 4.4 (2.5 to 12)        | 18.6      | 0.5           | 2.8                        | 606            | 131691       | 270                   |
| keyed    | 100 notes, depth 1000    | 2 (1.7 to 2.7)       | 1.9 (1.8 to 4)       | 2.4 (2.2 to 4.3)       | 2 (1.9 to 2.1)         | 37.5      | 0.4           | 4.8                        | 611            | 1457407      | 2571                  |
| keyed    | 100 notes, depth 10000   | 2.5 (1.6 to 16.4)    | 1.5 (1.4 to 7.7)     | 2.7 (2 to 8.1)         | 1.7 (1.6 to 3.1)       | 307.2     | 0.7           | 4.6                        | 618            | 13496661     | 17121                 |
| keyed    | 1000 notes, depth 0      | 5.6 (4.1 to 11.2)    | 5.2 (4.3 to 17.5)    | 7.4 (7.3 to 7.5)       | 7 (4.4 to 10.8)        | 6.3       | 1             | 7.9                        | 567            | 144252       | 0                     |
| keyed    | 1000 notes, depth 100    | 4.8 (3.9 to 8.8)     | 4.4 (3.9 to 7.3)     | 6.8 (4.8 to 19.3)      | 7.4 (6.2 to 22.5)      | 11.6      | 1.6           | 8.9                        | 612            | 310744       | 399                   |
| keyed    | 1000 notes, depth 1000   | 4.9 (4 to 13)        | 6.3 (4.3 to 11.1)    | 4.2 (4.2 to 4.9)       | 4.3 (4.2 to 5.6)       | 31.1      | 0.9           | 4.4                        | 618            | 1468668      | 5504                  |
| keyed    | 1000 notes, depth 10000  | 4.8 (4.2 to 39)      | 4.7 (4.1 to 16)      | 4.4 (4.3 to 6)         | 4.4 (4 to 4.6)         | 297.8     | 0.9           | 5.9                        | 625            | 13496585     | 49421                 |
| keyed    | 10000 notes, depth 0     | 47.5 (35.5 to 130.2) | 49.6 (37.9 to 91.6)  | 51.9 (36.6 to 61.7)    | 34.7 (32.1 to 43.2)    | 65.3      | 18            | 39.2                       | 608            | 1771438      | 0                     |
| keyed    | 10000 notes, depth 100   | 37.1 (33.6 to 107.4) | 39.9 (34.9 to 48.2)  | 37.3 (33.6 to 44.2)    | 46.9 (34.9 to 63.2)    | 73.3      | 21.6          | 47                         | 618            | 1840703      | 3195                  |
| keyed    | 10000 notes, depth 1000  | 37.7 (35.2 to 63.5)  | 37.6 (34.8 to 100)   | 34 (32.5 to 37.7)      | 32.7 (31.2 to 33.7)    | 82.3      | 10.7          | 37.2                       | 625            | 3265397      | 38086                 |
| keyed    | 10000 notes, depth 10000 | 49.1 (37.9 to 71.7)  | 39.5 (36.7 to 59.7)  | 36.9 (35.3 to 37.8)    | 38.8 (36.3 to 53.7)    | 296.2     | 14.1          | 49.3                       | 633            | 17834053     | 422962                |

## How to run it again

From `lab/`, after the set up in the brief:

```sh
npx vitest run -c findings/v1/w-cheap-undo/vitest.config.ts                                  # the library's tests on the copy
WAY=keyed SIZES=10000 DEPTHS=0,1000 RUN=x npx vitest run -c findings/v1/w-cheap-undo/grid.config.ts
PARTS=parts NOTES=1000 DEPTH=1000 npx vitest run -c findings/v1/w-cheap-undo/grid.config.ts
PARTS=oldest npx vitest run -c findings/v1/w-cheap-undo/grid.config.ts
(cd findings/v1/w-cheap-undo && python3 tables.py)                                           # the tables above
```

## What this cannot tell us

- **The original at depth 10,000.** It is a line through depth 1,000 and 3,000, not a measurement.
- **Whether "within 2 times" holds on another machine.** The margin is 1.7 to 1.9 on a shared 4 core cloud box,
  with medians that moved 20 to 30 percent between rounds. The first grid ran four jobs at once.
- **All of the last 20 ms at 10,000 notes.** 14 ms are named above from passes timed alone, not inside a step.
  The other 6 ms are not found, and the run with the marks off was too noisy to confirm the 8.8 ms.
- **Cures (b) and (d).** Not built. What is said of them is drawn from other rows.
- **A step that touches many states**, and two commands over different states with a deep history. Not measured.
- **A real notebook.** Every edit here is a flip of one note or one new note. A step that rewrites most of the
  list is kept whole in its edit, in both versions.
- **Moving an old record to the new shape.** The copy has no migration from the original's `edits/log`.
