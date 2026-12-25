# Log: cheap Undo

Revision at the start: e23b495. Machine: a 4 core cloud box, Node v22.24.0. Times are UTC.

## 06:49. The cure "keyed" passes the library's own tests

- `lib/Keyed.ts` is a copy of `lab/findings/edits/lib/Scoped.ts`. The history is no longer one state. Each done edit
  is a member of the family `edits/done`, each edit taken back a member of `edits/gone`, and `edits/log` is a small
  index (`top`, `base`, `holes`, `undone`, `next`, the marks and the origin).
- Command: `npx vitest run -c findings/v1/w-cheap-undo/vitest.config.ts` from `lab/`. The config sends every import
  of the original library to the copy, so the tests and their pages are the originals.
- Result: 5 files, 96 tests pass, the same as the original. Both runs show the same one unhandled error
  (`Service not found: CurrentStep`, from `edits.test.ts`), so it is not the copy's.
- Failed attempt: the first copy did not type check (`holes` was read as a list of nothing). Fixed.

## 06:52. Prediction, frozen before the grid runs

- **Question.** Does the cost of Undo follow the depth of the history or the size of the notebook?
- **I expect** the original to grow with depth at every notebook size, by about 0.04 ms for each edit kept (47 ms
  at depth 1,000 in the first run), and to add little at depth 0 whatever the size.
- **I expect** the keyed copy to be flat in depth, and at 10,000 notes to cost less than 2 times plain, because what
  is left is the two marks (two `JSON.stringify` of the list) and one `Patch.apply` over the list.
- **I expect** reopen to be slower for keyed at depth 10,000, since the record holds 10,000 more states to check.
- **I am least sure** about plain at 10,000 notes (I guess 30 to 40 ms) and about keyed's reopen.
- **Control.** The plain page, on a record seeded the same way.
- **Seeding.** The plain page writes all the notes in one step (`seed`), then the page under test opens that
  record. So the history starts at depth 0 at any size. Depth is then added with `flip`, which changes one note.
- **Not possible in the time.** The original at depth 10,000: every step there would take about half a second, and
  building it would take most of an hour. It is measured to depth 1,000 (and 3,000 at 100 notes) and the rest is
  a straight line drawn through those, said as such.

## 06:53. The grid, first run (four jobs at once on four cores)

- Commands, from `lab/`, each with `npx vitest run -c findings/v1/w-cheap-undo/grid.config.ts`:
  `WAY=original SIZES=100,1000,10000 DEPTHS=0,100,1000 RUN=1`, `WAY=keyed SIZES=100,1000 DEPTHS=0,100,1000,10000 RUN=1`,
  `WAY=keyed SIZES=10000 DEPTHS=0,100,1000,10000 RUN=big`, `WAY=plain SIZES=100,1000,10000 DEPTHS=0 RUN=1` and
  `RUN=2`, `WAY=original SIZES=100 DEPTHS=3000 RUN=deep`.
- **Prediction held:** the original grows with depth at every size, the copy does not (2 to 3 ms at 100 notes at
  depth 100, 1,000 and 10,000).
- **Prediction wrong:** I guessed 0.04 ms for each edit kept. It is 0.024 to 0.027 ms (28.6 ms at depth 1,000 and
  88.2 ms at depth 3,000, at 100 notes).
- **Prediction wrong:** I said the original adds little at depth 0. At 10,000 notes both the original and the copy
  cost about 20 ms more than plain at depth 0. That cost follows the notebook, not the history.
- **Prediction wrong:** I said the copy would reopen slower. It reopens in about 300 ms at depth 10,000; the
  original took 45 ms at depth 1,000 and 105 ms at depth 3,000, which is the same line.
- The four jobs ran at once, so these numbers are noisy (plain at 10,000 notes gave 40.2 and 25.6 ms in two runs).

## 06:53. The parts of a step

- Command: `PARTS=parts NOTES=1000 DEPTH=1000 npx vitest run -c findings/v1/w-cheap-undo/grid.config.ts`, and
  later `NOTES=10000 DEPTH=50`.
- **Failed attempt:** the first run timed `Patch.between` on two values that shared their parts, and it showed
  0.03 ms. The kernel compares a kept value with one just encoded, which share nothing. Fixed with a deep copy:
  2.06 ms.
- Result at 1,000 notes, depth 1,015: the history state is 224 KB. Decode 7.7 ms, encode 7.2 ms, compare 2.1 ms.
  The list is 50 KB: 0.5, 0.5 and 0.3 ms. The step took 24.5 ms.

## 06:55. Every edit taken back and brought back

- Command: `PARTS=oldest npx vitest run -c findings/v1/w-cheap-undo/grid.config.ts`.
- **I expected** the same answers from both, and the copy's undo to cost the same for the oldest edit as the newest.
- Result: 200 undos, a reopen at 100, then 200 redos: the same answers, the same buttons and the same list for
  both. The copy: 4.3 ms for the newest five and 4.3 ms for the oldest five. The original: 17.4 and 10.6 ms.

## 06:55 to 07:01. Three rounds at 10,000 notes, one job at a time

- Command: for `r1`, `r2`, `r3` and for plain, keyed, original: `WAY=<way> SIZES=10000 DEPTHS=0,1000 RUN=<round>`.
  Other short jobs ran beside the later rounds, so they are not quite alone.

## 07:01. What is left at 10,000 notes: is it the marks?

- **I expected** the copy with `marks: false` to cost about what plain costs, since the marks read the whole list.
- Result: 47.4 and 41.8 ms a save in two runs, against 46.7 with marks and 26.2 plain. **Prediction wrong.**
  The marks are not most of it. With marks off the library still reads the list in its watcher and still puts
  the undo change on it. I did not have the time to split this further.

## 07:02. Hand in

- The library's tests on the copy, run again at the end: 5 files, 96 tests pass.
- That test run rewrites `lab/findings/edits/results/cost.json`, which is outside this folder. I put the file back
  with `git checkout` each time, so nothing outside this folder is changed.
- `npx tsc --noEmit -p findings/v1` is clean. Files formatted with `pnpm exec oxfmt`.
- Not run: cure (b) chunks, cure (d) the kernel change, the original at depth 10,000, a step that touches many
  states. The report says what is drawn from other rows in their place.

## 07:03. What is left, timed alone

- Command: `PARTS=left npx vitest run -c findings/v1/w-cheap-undo/grid.config.ts`.
- **I expected** the second decode and the two marks to be most of the 20 ms, and the undo change on the list to
  cost a deep copy (about 4 ms).
- Result at 10,000 notes: decode and freeze 5.2 ms (8.28 less the 3.08 of a copy that only the timing needs), one
  mark 4.42 ms, the undo change 0.01 ms. **Wrong about the undo change:** applying a patch shares what it does not
  touch. So 14 of the 20 ms are named: 8.8 the library's marks, 5.2 the kernel's second decode.
