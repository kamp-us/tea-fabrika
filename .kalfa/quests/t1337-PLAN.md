Approved by the lead agent, builds the rows, legs.ts on full-depth rows and the no-row-first order; body 6f82c3b610ad
Plancheck-Version: 3

```ts
// A sketch: the whole idea. Today's CI only (.github/ and the vitest.shards files), no next/ code.
// 1. vitest.shards.full.json gets 42 rows from three full runs on main: 41 files that had no row
//    (36 of them kalfa/), and QuotaRunner.test.ts refreshed from 524 s to 131.5 s.
// 2. legs.ts sizes the next job with the rows its legs really run at (every leg is full depth):
export const split = (files: readonly string[], count: number, table = rowsAt("full")): string[][] => /* as today */;
// 3. Shards counts a file with no row at the median of the rows it reads, the same rule legs.ts uses,
//    and starts every file with no row before any file that has one, so an unmeasured heavy file
//    can never start late on its leg:
const unmeasured = median(Object.values(this.rows)); // was the merge-line table's median, always
sorted.toSorted((a, b) =>
  rank(a) - rank(b) ||                          // vitest's pools, as today
  Number(failed(b)) - Number(failed(a)) ||      // failed first, as today
  Number(this.rowOf(path(b)) === undefined) - Number(this.rowOf(path(a)) === undefined) || // new: no row first
  seconds(b) - seconds(a));                     // then the heaviest row, as today
```

# Ticket 1337: balance the next job's legs by measured full-depth seconds

Today's version: CI tooling only (`.github/ci/legs.ts`, `.github/ci/shard-rows.ts`, a comment in
`.github/workflows/check.yaml`, and the root `vitest.shards.ts`, `vitest.shards.full.json` and
`vitest.shards.test.ts`). No `next/` file changes. Ticket 1337, branch `fabrikalfa/ci-shard-balance`
from origin/main cb097b5. The next job's `timeout-minutes: 17` stays as it is. One pull request.

## Doubts at the top

- **Files with no row start first on their leg (75%).** This is the one new design call. It fixes the
  class, not just this file: this is the second time a heavy file with no row started late and ran
  into the limit (`watch.laws.integration.test.ts` on scheduled runs 43723335863 and 43771306886,
  then `kalfa/git/src/MemoryRepository.test.ts` here). The cost: when many new files arrive at once
  with no rows, the leg's heaviest measured file waits behind them, about their seconds over three
  workers. On leg 2 of this run that would have been about 260 s ahead of a 36 s file, so harmless
  here, but a new package of slow files could delay a known 400 s file the same way. What would
  settle it: the time tables of the next full runs after this lands. The other way to fix the class,
  a lint that refuses a test file with no row, was tried and taken back out (see Calls taken, 2).
- **One CI run proves one runner (80%).** MemoryRepository alone took 137 to 427 s on main's full
  runs and 265 to more than 581 s on this pull request's run. One green run under the limit shows
  the split works; it cannot show the slowest runner we will ever get. The lead reruns the next legs
  once (see Proof run).

## The answer first: what really went wrong, with the numbers

Run [46189661115](https://github.com/kamp-us/tea-fabrika/actions/runs/46189661115), pull request
2401, which touched `.oxlintrc.json`, a rerun trigger, so every file of the `next` project was
selected: 376 files. Three things together, each checked against the logs, not taken from the brief:

1. **The size step and the legs split by different rows.** The legs run at `FABRIKA_TEST_DEPTH:
   full`, so `Shards` splits by `rowsAt("full")` (the full-depth rows over the merge-line rows).
   `legs.ts` sizes with `measured` alone, the merge-line rows. Its header says "this split is the one
   `Shards` makes on each leg"; that is false whenever a file has a full row. Here legs.ts split the
   files 1 / 177 / 198 and the legs ran 1 / 205 / 170 (the second matches the jobs exactly).
2. **A stale full row emptied leg 1.** `next/packages/libfabrika/src/node/QuotaRunner.test.ts` has
   a full row of 524 s (the larger of two old samples, 524.0 and 259.0). It took 82 s here and 116
   to 136 s on main's last three full runs. Being the heaviest row, it got a leg to itself: leg 1 ran
   one file in 84 s and idled.
3. **Files with no row weigh 0.4 s.** The lead's count is right for `vitest.shards.json`: 224 of the
   376 files have no row there (145 of the 147 `kalfa/` files, 79 `next/` files). At full depth, the
   rows the legs read, 191 have none (145 `kalfa/`, 46 `next/`). Each counts the median of the
   merge-line rows, which is 0.4 s. And `Shards.sort` puts them after every file with a row heavier
   than 0.4 s, so the heaviest of them start late. MemoryRepository started 7.0 min into leg 2's
   vitest step on attempt 1 (21:05:20 to 21:12:17), still ran at 21:21:58, and the job hit 17 min.
   On attempt 2 it started 3.8 min in and took 265 s.

| Leg | legs.ts's split (merge-line rows) | Shards' split (full-depth rows) | No-row files: counted, then real   | Real test seconds                                   | vitest step                                  |
| --- | --------------------------------- | ------------------------------- | ---------------------------------- | --------------------------------------------------- | -------------------------------------------- |
| 1   | 1 file, 346 s                     | 1 file, 524 s                   | none                               | 82 s                                                | 84 s                                         |
| 2   | 177 files, 299 s                  | 205 files, 467 s                | 96 files: 38 s counted, 780 s real | 1050 s (attempt 2); 2073 s in what ran of attempt 1 | 489 s; attempt 1 canceled at the job's limit |
| 3   | 198 files, 298 s                  | 170 files, 467 s                | 95 files: 38 s counted, 549 s real | 1025 s                                              | 383 s                                        |

"Real test seconds" is the sum of each test's time as the verbose reporter printed it, a little
under each file's own wall time. Jobs: leg 1
[141117490920](https://github.com/kamp-us/tea-fabrika/actions/runs/46189661115/job/141117490920),
leg 2 attempt 1 [141117491003](https://github.com/kamp-us/tea-fabrika/actions/runs/46189661115/job/141117491003),
leg 2 attempt 2 [141122626342](https://github.com/kamp-us/tea-fabrika/actions/runs/46189661115/job/141122626342),
leg 3 [141117490917](https://github.com/kamp-us/tea-fabrika/actions/runs/46189661115/job/141117490917).
Attempt 1's runner was about twice as slow on every file (2073 s against 1050 s of tests for the
same files), so the late start and the slow runner together crossed the limit.

**After this change** (estimated with the new rows, which come from the same runs, so in-sample):
legs.ts sizes the same 376 files to the full five legs (no count fits the 240 s budget, and five
gives the shortest longest leg), each about 500 s of rows, heaviest file 267.5 s. Put through the
seconds this run really measured, the five legs get 372, 512, 397, 411 and 466 s of tests, against
1050 s on today's worst leg. On a runner twice as slow, a leg's step is about 1000 s of tests over
three workers with MemoryRepository started first: about 10 to 11 min with setup, under 17.

## Calls taken

1. **New rows plus two code changes; no extra leg** (85%). Rows alone leave legs.ts sizing by the
   wrong table (three legs of about 840 s each here, tighter but likely under the limit), and leave
   the next heavy file with no row starting late again. One more leg alone does nothing: the full
   matrix is five legs already, legs.ts chose three, and a sixth leg changes check.yaml's matrix,
   scheduled.yaml's matrix and the lints that tie them, while MemoryRepository would still start
   late. Cost of the choice: about 75 lines of product code and data, and about 260 of tests.
2. **No law that fails on a file with no row** (80%). The repo had one: pull request 1104 (T890)
   made `pnpm lint` print `no shard row: <path>`, and `.github/ci/shard-rows.ts` now says in its L1
   note that "the old check, which refused a file with no row" was replaced by the fallback, and that
   a file with no row is not listed. That was decided on purpose, so a lint is not brought back here.
   A pull request that adds a test file cannot measure its full-depth seconds before CI runs it, so a
   required row would be a guess, which is worse than the fallback. The class is held instead by
   call 3 and by the rows the tests already hold to their samples (F3).
3. **A file with no row starts first** (75%, the doubt above). Unknown length, start early: the plain
   scheduling answer when a job's length is unknown, since a late start is what turns an unknown
   long file into a timeout, and an early one costs only the files that wait behind it.
4. **Shards counts a file with no row at the median of the rows it reads** (90%). legs.ts already
   does this (`median(Rec.values(table))`); Shards used the merge-line median at every depth. At fast
   depth the two are the same number, so nothing changes there (L15, L17). At full depth the median
   is 0.5 s instead of 0.4 s, and the two splits become one.
5. **Rows only for the `next` project's files** (80%). The tests the merge line runs are the ticket.
   The `next-integration` rows that the schedule reads are stale too (Findings, 2); refreshing them
   changes laws L6, F2 and the integration sample tables and is its own pull request.
6. **Which rows** (85%): every `next`-project file in the three runs' per-file lines whose median is
   5 s or more and that has no row at full depth (41 files), and every full row more than 60 s from
   its new median (QuotaRunner alone). 60 s is `shard-times.ts`'s `LIMIT`, the repo's own line for a
   row worth changing. Under 5 s a file is within ten times the 0.5 s fallback and moves no leg; 4
   files the size step listed are in no run (Findings, 5) and keep the fallback.
7. **The samples come from each leg's per-file lines** (85%). Main's full runs print, for every file,
   `✓ next <path> (<n> tests) <ms>ms` (the default reporter). That is the same number the time table
   prints: job 140918939943 shows MemoryRepository as `426840ms` and `426.8` s. The `results-next-N`
   reports would be the exact source, but they expire after 7 days and their download host is refused
   from these sessions. Each sample is the ms over 1000, to one decimal; a row is the repo's `row`
   rule (the median of three, else the larger in hand). Only files that passed give a sample.

## How others do it

- **Vitest** splits `--shard` by file count and orders by its results cache, which CI does not keep
  (`BaseSequencer` in the installed vitest 5.1.2). That is why the repo keeps its own rows.
- **Timing-based splitting** (CircleCI's `tests split --split-by=timings`, Knapsack Pro) keeps
  per-file times from past runs and gives the heaviest first to the least loaded machine (longest
  processing time first, Graham 1969). For files with no timing data, Knapsack Pro's answer is its
  queue mode, which hands files out while the run goes; Vitest has no queue across machines, so
  starting unknown files first on each machine is the nearest thing inside one. Not fetched this
  session; from the tools' public docs as known.
- **This repo's rule** (the `full` doc comment in `vitest.shards.ts`, law F3, and the approved plan
  `.kalfa/quests/ci-weight-rows-PLAN.md`): rows are the median of three run samples, or the larger
  in hand, to one decimal, written from the logs by a script kept out of the repo, with each
  sample's run, leg and job id in `fullSamples`. This plan follows it as written. That plan also
  noted that legs.ts still read `measured`; this plan closes that.

## The shape

```ts
// vitest.shards.ts, Shards. A sketch: only the two changed lines and their neighbors.
override async shard(files: TestSpecification[]): Promise<TestSpecification[]> {
  // ...as today, then:
  const machines = assign(
    files.map((spec) => ({ path: relative(root, spec.moduleId), seconds: this.rowOf(relative(root, spec.moduleId)) })),
    shard.count,
    files.every((spec) => inLaneStep(relative(root, spec.moduleId))) ? restLoads(shard.count) : [],
    median(Object.values(this.rows)), // new: the median of the rows this run reads, as legs.ts counts
  );
  return files.filter((_, i) => machines[i] === shard.index - 1);
}
// sort: the comparator in the opening block. `seconds` keeps its `?? guess` for files with a row
// only; a file with no row is placed by the new key before `seconds` is read.
```

```ts
// In .github/ci/legs.ts, a sketch: the default table of every sizing function becomes the full rows.
import { assign, median, rowsAt } from "../../vitest.shards.ts";
/** The rows the next job's legs split by: every leg runs at FABRIKA_TEST_DEPTH full. */
export const rows = rowsAt("full");
export const split = (files: readonly string[], count: number, table = rows) => /* unchanged body */;
export const fewest = (files: readonly string[], most: number, limit: number, table = rows) => /* unchanged */;
export const size = (run: Run, selected: Selected, full: Legs, limit: Limits, table = rows): Legs => /* unchanged */;
// main's note prints `seconds(selected.vitest, rows)` and `seconds(selected.e2e, rows)`.
```

```ts
// .github/ci/shard-rows.ts: one export, so a law can read the `next` project alone, which is what
// the size step lists on a pull request (`--project next`). nextFiles keeps both projects.
export const projectFiles = (root: string, name: string) => Effect.runPromise(selected(root, name));
```

```ts
// vitest.shards.test.ts, a sketch of the new samples. Generated from the job logs, never typed.
//   D: run 46124683233, scheduled.yaml on main at ed8f6af (a push), all five next legs green.
//   E: run 45991514997, scheduled.yaml on main at 4ea3051 (a push), all five green.
//   F: run 46169525856, scheduled.yaml on main at d195c81 (a push), legs 2 to 5 green, leg 1 red:
//      a file that passed on leg 1 still gives its sample.
type Run = "A" | "B" | "C" | "D" | "E" | "F";
// jobs.D: tests-1 140918939943, tests-2 140916607434, tests-3 140916607387, tests-4 140919274621, tests-5 140916607401
// jobs.E: tests-1 140484863774, tests-2 140480579831, tests-3 140480579745, tests-4 140486255406, tests-5 140480579787
// jobs.F: tests-1 141060112266, tests-2 141057333155, tests-3 141057333230, tests-4 141060174066, tests-5 141057333175
// QuotaRunner's entry becomes D, E and F only; its old B and C samples go, as a refreshed file's do.
```

The 42 rows, as the logs give them (leg and seconds per run; `none` is a run where the file did
not pass or did not run):

| Test file                                                            | Full row now | D             | E             | F             | New full row |
| -------------------------------------------------------------------- | -----------: | ------------- | ------------- | ------------- | -----------: |
| `kalfa/cli/src/run.test.ts`                                          |         none | tests-1 30.1  | tests-1 30.8  | tests-1 23.9  |         30.1 |
| `kalfa/config/src/App.test.ts`                                       |         none | tests-3 6.0   | tests-3 6.3   | tests-3 7.5   |          6.3 |
| `kalfa/config/src/Cli.refusals.test.ts`                              |         none | tests-2 10.4  | tests-2 10.7  | tests-2 10.5  |         10.5 |
| `kalfa/config/src/Cli.test.ts`                                       |         none | tests-4 51.2  | tests-4 40.5  | tests-4 32.8  |         40.5 |
| `kalfa/config/src/SettingGroup.cleanup.test.ts`                      |         none | tests-4 13.7  | none          | tests-4 8.1   |         13.7 |
| `kalfa/config/src/SettingGroup.disk.test.ts`                         |         none | tests-1 297.1 | tests-4 193.2 | tests-1 267.5 |        267.5 |
| `kalfa/config/src/SettingGroup.edit.test.ts`                         |         none | tests-2 39.8  | tests-1 52.5  | tests-2 39.1  |         39.8 |
| `kalfa/config/src/SettingGroup.fileOnly.test.ts`                     |         none | tests-4 8.1   | tests-3 6.4   | tests-4 4.3   |          6.4 |
| `kalfa/config/src/SettingGroup.flags.test.ts`                        |         none | tests-5 8.4   | tests-2 8.6   | tests-5 8.5   |          8.5 |
| `kalfa/config/src/SettingGroup.fromSnapshots.test.ts`                |         none | tests-3 6.3   | tests-5 6.9   | tests-3 7.7   |          6.9 |
| `kalfa/config/src/SettingGroup.live.test.ts`                         |         none | tests-3 53.5  | tests-5 55.1  | tests-3 63.2  |         55.1 |
| `kalfa/config/src/SettingGroup.record.test.ts`                       |         none | tests-4 17.4  | tests-3 11.5  | tests-4 10.6  |         11.5 |
| `kalfa/config/src/SettingGroup.snapshot.test.ts`                     |         none | tests-5 11.8  | tests-2 11.4  | tests-5 11.3  |         11.4 |
| `kalfa/config/src/SettingGroup.test.ts`                              |         none | tests-1 10.4  | tests-4 7.6   | tests-1 9.7   |          9.7 |
| `kalfa/config/src/SettingGroup.text.test.ts`                         |         none | tests-3 8.0   | tests-5 9.1   | tests-3 9.5   |          9.1 |
| `kalfa/diagnostics/src/Diagnostic.test.ts`                           |         none | tests-1 24.2  | tests-4 12.7  | tests-1 16.8  |         16.8 |
| `kalfa/diagnostics/src/Diagnostics.test.ts`                          |         none | tests-3 15.6  | tests-5 22.7  | tests-3 21.8  |         21.8 |
| `kalfa/git/src/CommitEdit.test.ts`                                   |         none | tests-2 20.0  | tests-1 28.1  | tests-2 16.0  |         20.0 |
| `kalfa/git/src/Fetch.test.ts`                                        |         none | tests-4 33.2  | none          | tests-4 18.8  |         33.2 |
| `kalfa/git/src/MemoryRepository.test.ts`                             |         none | tests-1 426.8 | tests-3 136.7 | tests-3 263.9 |        263.9 |
| `kalfa/git/src/MergeCommit.test.ts`                                  |         none | tests-3 10.6  | tests-2 15.3  | tests-2 10.8  |         10.8 |
| `kalfa/git/src/ProcessRepository.test.ts`                            |         none | tests-1 50.2  | tests-1 52.8  | tests-3 34.8  |         50.2 |
| `kalfa/git/src/Values.test.ts`                                       |         none | tests-5 11.6  | tests-2 11.0  | tests-3 11.9  |         11.6 |
| `kalfa/github/src/GitHub.test.ts`                                    |         none | tests-4 18.7  | tests-3 8.6   | tests-1 13.3  |         13.3 |
| `kalfa/github/src/GitHubLive.test.ts`                                |         none | tests-3 16.0  | tests-5 15.7  | tests-4 12.0  |         15.7 |
| `kalfa/markdown/src/Frontmatter.set.test.ts`                         |         none | tests-2 71.9  | tests-1 104.6 | tests-5 73.5  |         73.5 |
| `kalfa/markdown/src/Frontmatter.test.ts`                             |         none | tests-4 105.6 | tests-3 63.2  | tests-1 92.6  |         92.6 |
| `kalfa/markdown/src/Markdown.test.ts`                                |         none | tests-1 70.2  | tests-4 44.3  | tests-2 46.6  |         46.6 |
| `kalfa/secrets/src/FetchLeak.test.ts`                                |         none | tests-2 22.9  | tests-4 21.6  | tests-2 23.2  |         22.9 |
| `kalfa/secrets/src/Leak.test.ts`                                     |         none | tests-4 17.3  | tests-5 13.0  | tests-4 9.9   |         13.0 |
| `kalfa/transport/src/Connect.test.ts`                                |         none | tests-5 37.4  | tests-1 55.4  | tests-5 39.5  |         39.5 |
| `kalfa/transport/src/Format.test.ts`                                 |         none | tests-3 6.4   | tests-2 7.7   | tests-3 7.9   |          7.7 |
| `kalfa/transport/src/Handover.test.ts`                               |         none | tests-2 8.5   | tests-4 8.8   | tests-2 8.6   |          8.6 |
| `kalfa/transport/src/Leak.test.ts`                                   |         none | tests-5 9.4   | tests-1 13.3  | tests-5 9.5   |          9.5 |
| `kalfa/transport/src/Spans.test.ts`                                  |         none | tests-5 7.3   | tests-1 9.9   | tests-5 7.1   |          7.3 |
| `kalfa/transport/src/Trace.test.ts`                                  |         none | tests-1 7.2   | tests-3 4.5   | tests-1 6.0   |          6.0 |
| `next/packages/libfabrika/src/cloudflare/call-spans.laws.test.ts`    |         none | tests-2 5.7   | tests-4 5.1   | tests-2 5.8   |          5.7 |
| `next/packages/libfabrika/src/mcp/Tools.test.ts`                     |         none | tests-3 75.7  | tests-2 83.3  | tests-3 88.6  |         83.3 |
| `next/packages/libfabrika/src/node/QuotaRunner.test.ts`              |          524 | tests-1 131.5 | tests-1 135.7 | tests-1 115.6 |        131.5 |
| `next/packages/libfabrika/src/node/Quotas.test.ts`                   |         none | tests-1 30.5  | tests-3 18.2  | tests-1 26.6  |         26.6 |
| `next/packages/libfabrika/src/node/RunnerLifecycle.test.ts`          |         none | tests-3 11.9  | tests-2 12.8  | tests-3 13.3  |         12.8 |
| `next/packages/libfabrika/src/node/client/HandsSecrets.laws.test.ts` |         none | tests-4 12.3  | tests-5 10.8  | tests-4 9.3   |         10.8 |

The tests step regenerates this table from the three runs' job logs with a script in its own
scratch folder (`gh api repos/kamp-us/tea-fabrika/actions/jobs/<id>/logs`, then each passed file's
per-file line), writes `fullSamples`' new entries from it, and checks it equals the table above. The
build writes the 42 rows into `vitest.shards.full.json` from `fullSamples` the same way. No number is
typed by hand.

## One value traced through

`kalfa/git/src/MemoryRepository.test.ts` on a pull request that selects every `next` file:

1. The size step lists it with the other files of `--project next`.
2. legs.ts reads `rowsAt("full")`: its row is 263.9 s, where today it had none and counted 0.4 s.
   No count from 1 to 5 fits the 240 s budget, so `fewest` takes five, the shortest longest leg.
3. `assign`, heaviest first, gives `SettingGroup.disk.test.ts` (267.5) leg 1 and MemoryRepository
   (263.9) leg 2; each later file goes to the least loaded leg, so leg 2 ends near 500 s like the rest.
4. On leg 2, `Shards.shard` runs the same `assign` over the same rows with the same fallback (0.5 s),
   so it keeps exactly the files legs.ts gave leg 2.
5. `Shards.sort` puts the files with no row on leg 2 first (the few the refresh left, each counted
   0.5 s), then MemoryRepository, the heaviest row. It starts within the first seconds of the step,
   on one of three workers, and ends after about 265 s (or about 580 s on a runner like attempt 1's),
   while the other two workers run the rest of the leg.

## Generators

- (r) a file the run selects that has no row in the table the split reads
- (m) a table whose median is not the merge-line table's median (0.4 s), as at full depth
- (w) on the same leg as a file with no row, a file with a row heavier than the table's median
- (f) a file vitest's results cache marks failed, which runs first today and must keep doing so

## Laws

| Law                                                                                                                                                                                                                                                                                                                            | Kind | Generator                                                                                                                                                                                                                                                                         | Plant that must fail                                                                                                                                                                                                      | Law lives in                                   | Runs                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------- | ----------------------------------------------------------------- |
| S1: for any rows over the real `next` files, legs.ts's `split` for n legs gives leg k exactly the files a `Shards` over the same rows keeps for shard k/n, for every k and every n from 1 to 5                                                                                                                                 | test | fc.record: rows from fc.dictionary over an fc.subarray of the real `next` files with fc.double seconds 0 to 600, so files with no row (r) and a median far from 0.4 s (m) both occur; one real Vitest per shard, rows swapped per case through `shardsOver`; seed 119120, 20 runs | `Shards.shard` passes no fallback, so `assign` counts a file with no row at the merge-line median while `split` counts its table's: (r) and (m) red                                                                       | `vitest.shards.test.ts`                        | the merge line (this file imports vitest.shards.ts), the full run |
| S2: a pull request that selects the whole `next` project, sized by legs.ts with its own defaults (its rows, check.yaml's BUDGET 240, next's 17 minutes), gets the full five vitest legs; each leg's files are what `Shards` keeps at full depth for it; and the longest leg's rows are at most the mean plus the heaviest file | test | scenario: the real `next` project's files from `projectFiles`, the real tables and check.yaml, as in run 46189661115                                                                                                                                                              | legs.ts's default table back to `measured`: three legs, leg 1 holding QuotaRunner.test.ts alone, red                                                                                                                      | `.github/ci/legs.test.ts`                      | the merge line, the full run                                      |
| S3: on each leg, in each of vitest's pools, every file with no row starts before every file with one; files with a row start heaviest first; a failed file still starts before both                                                                                                                                            | test | fc.record: rows over the real `next` files with fc.double seconds 0 to 600, where some files have no row (r) and a leg holds a file heavier than the median beside them (w); vitest's results cache marks one generated file failed (f), as L19 does; seed 119120, 10 runs        | `sort` counts a file with no row at the median, today's rule: the heavier row starts first, (r) and (w) red. The no-row key placed before failed-first: a failed file with a row starts after a file with no row, (f) red | `vitest.shards.test.ts`                        | the merge line, the full run                                      |
| F3, extended: each sampled file's full row is the median of its samples or the larger in hand, every sample names a leg with a job id, now with runs D, E and F                                                                                                                                                                | test | vector: the 42 files above, from runs 46124683233, 45991514997 and 46169525856                                                                                                                                                                                                    | MemoryRepository's new row left out of `vitest.shards.full.json`, red naming it; QuotaRunner kept at 524, red naming it                                                                                                   | `vitest.shards.test.ts`                        | the merge line, the full run                                      |
| P1: this pull request's own check run selects every `next` file, starts five vitest legs, and each leg's job ends under 17 minutes with its vitest step under 478 s (legs.ts's `room`: half the limit less setup)                                                                                                              | test | scenario: this pull request's check run, attempt 1 and one rerun of the next legs, read from the size step's note and each leg's time table                                                                                                                                       | Leave the `vitest.shards.ts` edit out: the size step lists only the files that import vitest.shards.ts (L20), next starts at most one leg, and the run proves nothing, so the lead sends it back                          | the pull request's check run, read by the lead | CI, before the first review                                       |

S1 and S3 build real Vitest instances, as L18, F2 and E6 do; their run counts are kept low for
that reason. The tests step may fold S3 into L18 if one law then holds all three classes.

### Laws that change

| Today                                                                                                                                                               | After                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| L19 "sort keeps vitest's pools and its failed-first, then the heaviest row, and equal rows keep vitest's order": its note says a file with no row counts the median | the same law with "then every file with no row, then the heaviest row"; the note changes with it                                            |
| F2 "at full depth the schedule's vitest legs balance by full seconds, and each starts its heaviest file first": order checked against `rows[path] ?? noRow`         | files with no row first, then rows heaviest first; the watch.laws check becomes "only files with no row start before it"; balance unchanged |
| F3's comment: "A sample is the file's seconds in its leg's time table"                                                                                              | adds runs D, E and F and says their samples are the per-file lines of the default reporter, which equal the time table's seconds (call 7)   |
| legs.test.ts "every next/ file selected, with today's table, gives exactly today's legs": "measured table"                                                          | "full-depth rows"; the expected legs are the same five                                                                                      |

## Forcing full selection on this pull request (proof run)

This pull request selects every `next` file by itself, with no extra edit:

- `vitest.config.ts` imports `vitest.shards.ts`, so Vitest's `--changed` returns every test when it
  changes: vitest 5.1.2 returns all specs when a changed file is among the config's
  `configFileDependencies` (`dependsOnConfig` in its `cli-api` chunk), and L20's note says the same.
- `.github/ci/changes.mjs` gives a root `vitest.shards.ts` the scope `all` (it is no docs, script,
  skill, today's-tree or `.github/` path), so the size step runs `vitest list --project next
  --changed=<base>`, which lists every `next` file.
- A change to `vitest.shards.json` or `vitest.shards.full.json` alone would not do it: L20 holds
  that a table edit selects only the files that import vitest.shards.ts. Nor would a change to
  `.github/` alone, which gives next the scope `none`. Touching `.oxlintrc.json` just to force it is
  not needed and not done.

The lead reads, on the pull request's check run: the size step's note
(`legs: <n> vitest files (...) on 5 legs ...`, with n near 376), each next leg's time table (job
time and the vitest step's seconds), and reruns the next legs once to see a second runner.

## Files

| File                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Change                                                                                                                                                                                                 | Product lines expected | Owner |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- | ----- |
| `vitest.shards.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         | `Shards.shard` passes `median(Object.values(this.rows))` to `assign`; `sort` adds the no-row-first key; the `measured`, `full` and `Shards` comments say both                                          | 12                     | build |
| `vitest.shards.full.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | the 42 rows above: 41 new, QuotaRunner 524 to 131.5                                                                                                                                                    | 42                     | build |
| `vitest.shards.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | `Run` gains D, E and F; `fullSamples` gains their jobs and the 42 files' entries (QuotaRunner's B and C go); S1 and S3 new; F2, F3 and L19 as in Laws that change                                      | tests                  | tests |
| `.github/ci/legs.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | `rows = rowsAt("full")` as every sizing function's default table; main's note prints seconds of `rows`; the header's "Seconds come from vitest.shards.json's table" sentence names the full-depth rows | 10                     | tests |
| `.github/ci/legs.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | S2 new; the full-selection law's comment                                                                                                                                                               | tests                  | tests |
| `.github/ci/shard-rows.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | `projectFiles` export, for S2                                                                                                                                                                          | 3                      | tests |
| `.github/workflows/check.yaml`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | the BUDGET comment (lines 209 to 214): the setting is in seconds of the full-depth rows each leg splits by, and the full `next` set gets five legs; BUDGET stays 240 and `timeout-minutes: 17` stays   | 6                      | tests |
| `vitest.config.ts`, `.github/ci/changes.mjs`, `.github/ci/shard-times.ts`, `.github/ci/workflow-lint/next-job.ts`, `.github/ci/time-table.ts`, `.oxlintrc.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | not changed: read for the selection rules, the advice step, the time table and the job's limit; `.oxlintrc.json` is the trigger pull request 2401 touched                                              | 0                      | tests |
| `.github/ci/shard-rows.test.ts`, `.github/ci/shard-times.test.ts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | not changed: run by path in Validation, since they import vitest.shards.ts                                                                                                                             | 0                      | tests |
| `.github/`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | named only: the folder the prose names; each file changed in it is its own row                                                                                                                         | 0                      | tests |
| `kalfa/cli/src/run.test.ts`, `kalfa/cli/src/store.test.ts`, `kalfa/config/src/App.test.ts`, `kalfa/config/src/Cli.places.test.ts`, `kalfa/config/src/Cli.refusals.test.ts`, `kalfa/config/src/Cli.test.ts`, `kalfa/config/src/SettingGroup.cleanup.test.ts`, `kalfa/config/src/SettingGroup.disk.test.ts`, `kalfa/config/src/SettingGroup.edit.test.ts`, `kalfa/config/src/SettingGroup.fileOnly.test.ts`, `kalfa/config/src/SettingGroup.flags.test.ts`, `kalfa/config/src/SettingGroup.fromSnapshots.test.ts`, `kalfa/config/src/SettingGroup.live.test.ts`, `kalfa/config/src/SettingGroup.record.test.ts`, `kalfa/config/src/SettingGroup.snapshot.test.ts`, `kalfa/config/src/SettingGroup.test.ts`, `kalfa/config/src/SettingGroup.text.test.ts`, `kalfa/diagnostics/src/Diagnostic.test.ts`, `kalfa/diagnostics/src/Diagnostics.test.ts`, `kalfa/git/src/CommitEdit.test.ts`, `kalfa/git/src/Fetch.test.ts`, `kalfa/git/src/FetchSweep.test.ts`, `kalfa/git/src/MemoryRepository.test.ts`, `kalfa/git/src/MergeCommit.test.ts`, `kalfa/git/src/ProcessRepository.integration.test.ts`, `kalfa/git/src/ProcessRepository.test.ts`, `kalfa/git/src/Values.test.ts`, `kalfa/github/src/GitHub.test.ts`, `kalfa/github/src/GitHubLive.test.ts`, `kalfa/ledger/src/MemoryLedger.test.ts`, `kalfa/markdown/src/Frontmatter.set.test.ts`, `kalfa/markdown/src/Frontmatter.test.ts`, `kalfa/markdown/src/Markdown.test.ts`, `kalfa/secrets/src/FetchLeak.test.ts`, `kalfa/secrets/src/Leak.test.ts`, `kalfa/transport/src/Connect.test.ts`, `kalfa/transport/src/Format.test.ts`, `kalfa/transport/src/Handover.test.ts`, `kalfa/transport/src/Leak.test.ts`, `kalfa/transport/src/Spans.test.ts`, `kalfa/transport/src/Trace.test.ts`, `next/packages/libfabrika/src/cloudflare/call-spans.laws.test.ts`, `next/packages/libfabrika/src/mcp/Tools.test.ts`, `next/packages/libfabrika/src/node/QuotaRunner.test.ts`, `next/packages/libfabrika/src/node/Quotas.test.ts`, `next/packages/libfabrika/src/node/RunnerLifecycle.test.ts`, `next/packages/libfabrika/src/node/client/HandsSecrets.laws.test.ts` | not changed: test files named only as row keys, samples or findings; their own code is untouched                                                                                                       | 0                      | tests |

## Existing tools

- `projectFiles` in `.github/ci/shard-rows.ts`: searched shard-rows.ts, legs.ts (`list`, which spawns
  `vitest list` and needs `CI=true`) and the tests' own helpers for a reader of one project's files.
  `selected` there already does it through Vitest's own globbing; the new line only exports it as a
  Promise, as `nextFiles` and `visualFiles` do.
- legs.ts `rows`: searched vitest.shards.ts; `rowsAt` is the existing reader of the rows at a depth,
  and legs.ts takes it as it is.
- The samples script stays out of the repo, as `.kalfa/quests/ci-weight-rows-PLAN.md` (call 1) did:
  searched `.github/ci/shard-times.ts` (reads a Vitest report, which expired or cannot be fetched
  here) and `.github/ci/time-table.ts` (ten slowest files only). F3 checks the numbers it writes.

## Is this a setting?

- The no-row-first order: no. It is how the sequencer handles an unknown, not a choice anyone would
  tune per run.
- The 5 s and 60 s lines for which rows to write: no. They pick the rows of this one refresh and are
  recorded in F3's comment; 60 s is `shard-times.ts`'s existing `LIMIT`.
- BUDGET stays the setting it is, at 240. Its unit table changes from the merge-line rows to the
  full-depth rows; the check.yaml comment says so.

## Records

- `fullSamples` in `vitest.shards.test.ts` keeps each new sample's run, leg and job id. The fact lost
  if this is not written now: the per-file seconds of runs D, E and F. Their `results-next-N` reports
  expire 7 days after the run and their job logs after 90.
- The pull request body records this plan's before table and the proof run's measured after, per
  leg.
- No decision record: this follows the full-row rule as written, and the no-row-first order is a
  sequencer detail recorded in its code comment and in S3.

## Validation

- The tests and build steps run their touched files by path: `nice -n 15 pnpm exec vitest run
  vitest.shards.test.ts .github/ci/legs.test.ts .github/ci/shard-rows.test.ts .github/ci/shard-times.test.ts`,
  then `pnpm lint`, which runs shard-rows.ts's stale-row check on the new rows.
- No step runs the end check by changed tests here (the lead and CI decide it): this change edits
  `vitest.shards.ts`, a config import, so that check would select every test and the laptop
  refuses it. CI runs the whole set on the pull request (P1). The typecheck is the lead's, last.

## Size

One pull request, at 80%:

1. Rows, the two sequencer changes, legs.ts's table and the comments: 73 lines of product code and
   data, and about 260 lines of tests (most of them the 42 sample entries).

The steps: tests, build, review, and one likely send-back after the proof run. Priced as this repo's
recent plans of the same size priced theirs (about $4 a step); list prices were not fetched.

Estimate: 4 steps, $16

## What this cannot tell us

- The after numbers are in-sample: the rows and the estimate come from the same three runs. The
  proof run and the next full runs' time tables are the real check.
- Runner speed varies two to three times per file (MemoryRepository 137 to 581+ s). The plan shows
  the margin on a runner twice as slow; it cannot rule out a slower one.
- Whether starting files with no row first ever costs more than it saves. It depends on how many new
  files arrive at once between row refreshes, which nothing measures yet.
- 4 files the size step listed are in none of the three runs (`kalfa/cli/src/store.test.ts`,
  `kalfa/config/src/Cli.places.test.ts`, `kalfa/git/src/FetchSweep.test.ts`,
  `kalfa/ledger/src/MemoryLedger.test.ts`): their seconds are unknown, and they keep the fallback.
- Why pull request 1104's no-row lint was taken out: the commit that did it was not found in the
  REST history of `.github/ci/shard-rows.ts` this session. Its note there is the only record read.

## Open questions

None.

## Findings

1. **`shard-times.ts` advises against the wrong table.** The next job's `shard times` step compares
   each file with `measured` and counts a file with no row as 1 s, while the leg ran at full depth.
   Its warnings and row lines are therefore off for every file with a full row (QuotaRunner: 346.2
   merge-line, 524 full, 82 real). Proof: `.github/ci/shard-times.ts`, the main block's
   `staleRows(measured, ...)`. A small fix: read `rowsAt("full")`, since every leg that runs the step
   is full depth.
2. **The schedule's integration rows are stale the same way.** From the same three runs:
   `kalfa/git/src/ProcessRepository.integration.test.ts` has no row and took 499.8 s (two samples);
   `watch.laws.integration.test.ts` 402.7 row against 262.4; `door.integration.test.ts` 175.5 against
   261.1; `RepositoriesGit.integration.test.ts` 200 against 268.6;
   `RepositoriesGit.identity.integration.test.ts` 326.4 against 176.6; `StartChild.integration.test.ts`
   287.1 against 198.1; `dev-control.laws.integration.test.ts` 122.1 against 15.0; and 10 more
   integration files of 9 to 73 s have no row. A ticket: refresh the `next-integration` rows by the
   same rule.
3. **Nothing refreshes rows.** This is the second time a heavy file with no row reached a job's
   limit. S3 bounds the damage; a job that proposes refreshed rows from main's full runs would remove
   the cause. It would be a new schedule, so it waits for the owner. A ticket.
4. **Main's full runs are often red.** Of the last 100 scheduled.yaml runs on main, 22 ran next legs, and 20
   of those ended `failure` (for example 46191499643, 46179295108 and 46167664217).
   Not read further here; if the cause is a leg's limit, findings 2 and 3 are related.
5. **Four `next`-project files are in no full run** (listed under What this cannot tell us). They
   were likely added after 2026-11-28 08:12, the last green full run read.
