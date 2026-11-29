
Plancheck-Version: 3

```ts
// A sketch: the whole idea. CI measures each test file's seconds, so CI keeps them.
//
// SAVE (scheduled.yaml, the report job, on refs/heads/main only, after the verdict said green):
//   previous = restore("shard-times-")                     // the newest table, or none
//   table    = merge(previous, the run's Vitest reports)   // the reports' rows win, one decimal
//   save(`shard-times-${run_id}-${run_attempt}`, table)
//
// RESTORE (check.yaml):
//   changes job: restore("shard-times-")  -> output shard-times = the matched key, or ""
//   size step (legs.ts) and every next leg (Shards) read one table, by that one key:
//     rowsAt("full") = decode(cache) ?? { ...vitest.shards.json, ...vitest.shards.full.json }
//   a file with no row counts unmeasured(table) = the mean of the table's rows, not the median
//
// vitest.shards.json and vitest.shards.full.json stay, as the seed for a cold cache. No rule
// asks anyone to edit them again.
```

# CI keeps its own test timings in the Actions cache, never in git

Today's version: CI tooling (`.github/ci`, `.github/workflows`, and the root `vitest.shards.ts`).
Ticket: [issue 2479](https://github.com/kamp-us/tea-fabrika/issues/2479). The lead approves it.

## Doubts at the top

- **D3 (70%): green-only saves may be rare.** The brief and the ticket both say a timing is saved
  only from a green run on main. On 2026-11-26 to 2026-11-28 only 2 of the 23 scheduled full runs on
  main that ran tests were green (46124683233 and the run of 2026-11-27 11:33 UTC); 21 ended
  `failure`. At that rate the table refreshes about once a day. The plan keeps green-only, as asked.
  The doubt is whether once a day is often enough. What settles it: the lead reads, for a week after
  merge, the key each pull request run restores (the run id in it names the run that saved it). If
  most restored tables are older than a day, a follow-up takes the rows of files that **passed** in a
  red full run too (about 10 lines in `merge`, and the save's `if` reads the merge step, not the
  verdict). The trust question does not change: a red full run on main runs main's code.
- **D6 (80%): the mean for a file with no row.** Argued under "Calls taken".

## The answer first

- **D1 is settled: yes.** A `merge_group` run restores a cache that a `push` run saved on main.
  GitHub's docs say so ("Restrictions for accessing a cache"): "Workflow runs can restore caches
  created in either the current branch or the default branch (usually `main`)." A merge queue run's
  ref, `gh-readonly-queue/main/pr-...`, is a branch, and main is the default branch. This repo shows
  it happening: push run 46202421752 (ref main) saved `tsc-Linux-0e3b6e4d...-3b12f8a8...` at
  2026-11-28 23:37:51 UTC (job 141157495123: "Cache saved with key"), and merge queue run 46202579305
  (ref `gh-readonly-queue/main/pr-2453-f336b76a...`) restored that same key 93 s later (job
  141157976618: "Cache restored from key: tsc-Linux-0e3b6e4d...-3b12f8a8..."). Merge queue run
  46203675650 did the same with the key main's push at d353e5a6 saved. Sure: 97%. The docs settle the
  rule; the logs prove it holds for merge queue refs here.
- **The save goes in scheduled.yaml's full run, not in check.yaml's push run.** check.yaml's push to
  main skips the next job whenever the merge queue already tested the change (`changes.mjs`'s
  `tested`): 9 of the last 10 push runs skipped it. A push run that does test runs only the files its
  change reaches, and never a tooling file. The scheduled full run on main runs every file at full
  depth, the depth every check.yaml leg runs at, and its event is `push` or `schedule` (or a hand
  start) on main: all trusted triggers in GitHub's list.
- **Both sides read one table.** The changes job restores the newest table by prefix and prints its
  key; every next leg restores that exact key, and fails loudly if it cannot. A table saved between
  the size step and a leg can never make two legs split differently, which would drop a file or run
  it twice.
- **The seed stays in git.** At a cold cache (no entry yet, or an evicted one) the seed is today's
  split, so nothing is worse than today. Deleting it would make a cold cache split by file count,
  which is how the incident of 2026-11-28 happened. The rules that made editing it a task go: the
  `shard rows` lint (L1), the two "names only files that are in the repo" tests, and the
  `shard times` advice step.
- **A file with no row counts the table's mean**, about 17 s on today's seed, not its median, 0.4 s.

## Calls taken

1. **Save in scheduled.yaml's report job, after the `report` step** (90%). The report step fails
   unless the run is green, so a step after it with `success()` runs only on a green run. No new
   job: SC6 allows only the gate, select, the report and the two test matrices. The three new steps
   (restore, merge, save) each carry `if: github.ref == 'refs/heads/main' && ...`, so a branch's
   proof run never saves. All three trusted events on main save (`push`, `schedule`,
   `workflow_dispatch`), not only `push`: each runs main's own workflow file, GitHub lists all three
   as triggers that may write the default branch's cache, and the hourly catch-up is half the full
   runs.
2. **The key is `shard-times-<run_id>-<run_attempt>`** (85%). The brief says `shard-times-<run_id>`.
   The attempt is added because a rerun of a run that saved would hit the same key, and a save of a
   key that exists fails with a warning. The restore prefix stays `shard-times-`.
3. **One fixed path, `${{ runner.temp }}/shard-times/table.json`, and no new env variable** (85%).
   `vitest.shards.ts` reads `$RUNNER_TEMP/shard-times/table.json` when it exists. The runner sets
   `RUNNER_TEMP` in every step, so the size step and the vitest steps need no new env, and the env
   pins of next-job.ts (E11) and changes.ts (S1) stay as they are. A laptop has no `RUNNER_TEMP`, and
   a CI job that restored nothing has no file, so both read the seed. The constant lives once, in
   `shard-cache.mjs`, and lint C5 holds every cache step's path to it. GitHub-hosted ubuntu runners
   have the same `runner.temp`, so the save's and the restores' cache versions match.
4. **The cache is the whole table, not rows laid over the seed** (85%). A green full run on main runs
   every next/, kalfa/ and tooling file, so a warm table has a row for every file the merge line can
   select, except files added since. Laying it over the seed would only bring back stale rows.
   Today's version's rows (`restLoads`, the lane step) are never in the cache and still read the seed
   through `measured`, unchanged.
5. **The merge lays the run's rows over the previous table** (80%). A green run has all nine
   reports, so the rows it writes replace the old ones. Keeping the previous rows guards against a
   report that did not download (that step is `continue-on-error`). The cost: a deleted test file's
   row stays in the cache. It is never read (the split looks up only selected files) and is a few
   bytes.
6. **The mean of the table's rows for a file with no row** (80%). Sizing asks "how many seconds do
   these files take in all". For a file whose time we do not know, the expected value is the mean;
   the median of a right-skewed table (today: median 0.4 s, mean 17.1 s, 75th percentile 7.5 s, over
   the 769 rows of `{ ...measured, ...full }`) counts an unknown file as almost free, which is how
   kalfa's unrowed files piled onto one leg on 2026-11-28. A percentile would be a number with no
   reason behind it. The cost: a pull request that adds many tiny test files may start one leg more
   than it needs, until the next green full run gives them rows. With a warm cache, only the files a
   pull request adds have no row. `assign`'s own default, used by today's lane code and pinned by L17,
   stays the median; the two live call sites (`Shards` and `legs.ts`) pass the mean.
7. **`shard-cache.mjs` is plain Node, with no install** (90%). The report job runs the runner's own
   Node with no install, as `scheduled.mjs` does. So the merge cannot use Effect or Schema, and it
   reads reports with `scheduled.mjs`'s `readReports`, exported for it. The table decoder lives in
   this one file, and `vitest.shards.ts` imports it, so the size step, the legs and the save share
   one decoder. Like `legs.ts` importing `changes.mjs`, a TypeScript file imports a `.mjs` here.
8. **The `shard times` advice step and `shard-times.ts` are deleted** (80%). The step prints "shard
   table differs by more than 60 s" with a row line to paste into `vitest.shards.json`: an invitation
   to edit by hand, which the ticket ends. The cache now takes in each drift at the next green run.
   Its law T1 (the time table and `reportRows` read the same seconds) moves to `shard-cache.test.ts`,
   as the agreement between `merge`'s rows and `time-table.ts`'s `readFiles`.
9. **The rules that forced seed edits go** (85%): `shard-rows.ts`'s stale-row check (L1, run by
   `pnpm lint`) and `vitest.shards.test.ts`'s two "names only files that are in the repo" tests. Each
   one turned a renamed test file into a seed edit. A stale seed row is harmless: it is read only at
   a cold cache, and then only for a file of that exact path. `shard-rows.ts` keeps `nextFiles` and
   `visualFiles`, which tests use.
10. **No law fails a pull request on a cache miss in the changes job** (90%). A miss there means the
    seed, everywhere, the same split. Only a leg that was told a key and cannot restore it fails
    (`fail-on-cache-miss: true`), since only that can split two legs differently.
11. **The scheduled `tests` legs, `related.ts` and `proof.ts` keep the seed** (85%). The ticket asks
    for the size step and the next legs. The scheduled legs' slot pins (SC20) are measured data that a
    new split would move, and the two sizers run in jobs that restore nothing. Each is a finding
    below, not part of this pull request.

## How others do it

- **CircleCI** splits by timings it collects itself: "timing data from the previous test run is used
  to split a test suite as evenly as possible", "The most recent timings data is always used"
  ([CircleCI, parallelism](https://circleci.com/docs/guides/optimize/parallelism-faster-jobs/), as
  quoted in `.kalfa/research/ci-shard-time-limits.md`; not fetched this session).
- **Buildkite's test engine** does the same and names the weak spot: "First runs, newly added tests,
  or large changes to the test suite may be less evenly balanced", and with no match it "uses default
  duration estimates" ([Buildkite, test-engine-client](https://github.com/buildkite/test-engine-client/blob/main/README.md),
  as quoted in the research file; not fetched this session).
- **Knapsack Pro** splits "based on the test execution time of your previous CI runs", and falls back
  to a split by name when its service cannot answer ([Knapsack Pro, overview](https://docs.knapsackpro.com/overview/),
  as quoted in the research file).
- **GitHub's own advice** for this exact shape: "ensure there is a trusted workflow that keeps the
  cache updated, for example a CI build triggered by a `push` to the default branch. Those cache
  entries can then be restored by workflows triggered by low-trust events", and "In low-trust
  workflows, switch to a restore-only cache operation such as `actions/cache/restore`" (GitHub docs,
  "Dependency caching", section "Cache access for low-trust workflow triggers", read from the
  `github/docs` source at commit 6dd875c2 of 2026-11-27, since docs.github.com was out of this
  session's network).
- **This repo's research** (`.kalfa/research/ci-shard-time-limits.md`, fix 2) recommends the same:
  the scheduled full run publishes the times, `legs.ts` reads them, both sides read the same data,
  and the repo's JSON stays as the fallback.

All three tools keep a fallback for a first run, and none keeps the timings in the code repo. This
plan follows them.

### What GitHub's docs say, quoted

From `content/actions/reference/workflows-and-actions/dependency-caching.md` in `github/docs`,
commit 6dd875c2:

- **Scope (D1):** "Workflow runs can restore caches created in either the current branch or the
  default branch (usually `main`). If a workflow run is triggered for a pull request, it can also
  restore caches created in the base branch, including base branches of forked repositories."
- **Fork reads:** "forks of a repository can create pull requests on the base branch and access
  caches on the base branch."
- **Pull request saves stay in their own scope:** "When a cache is created by a workflow run
  triggered on a pull request, the cache is created for the merge ref (`refs/pull/.../merge`). [...]
  It cannot be restored by the base branch or other pull requests targeting that base branch."
- **Across workflows:** "Multiple workflow runs in a repository can share caches. A cache created
  for a branch in a workflow run can be accessed and restored from another workflow run for the same
  repository and branch."
- **Who may write main's scope:** "only these workflow triggers can create or overwrite caches in
  the default branch's scope: `push`, `workflow_dispatch`, `repository_dispatch`, `delete`,
  `registry_package`, `page_build`, `schedule`".
- **Newest wins:** "If there are multiple partial matches for a restore key, the action returns the
  most recently created cache."
- **Eviction (D2):** "GitHub will remove any cache entries that have not been accessed in over 7
  days. [...] By default, the limit is 10 GB per repository".

`actions/cache` v6, read at its `v6` tag: `restore` outputs `cache-matched-key`, "Key of the cache
that was restored", set only when a cache was restored; on a miss with `fail-on-cache-miss` it
throws "Failed to restore cache entry. Exiting as fail-on-cache-miss is set."; on a restore it logs
"Cache restored from key: <key>", which is the job log line the ticket asks for.

## The doubts, each with its answer

| Id | Doubt | Answer | Sure | Settled by |
|---|---|---|---|---|
| D1 | Can a `merge_group` run restore main's cache? | Yes | 97% | The docs' scope sentence, and runs 46202421752 then 46202579305 |
| D2 | Eviction after 7 days unused, or at 10 GB | Every pull request run restores the table, which counts as access, so it lives while pull requests run; at 10 GB GitHub evicts the least recently used first, and the table is restored more often than any other entry. A miss falls back to the seed | 90% | The docs' eviction sentence. The repo's cache list could not be read (this session's proxy refuses the caches API), so the 10 GB margin is not measured |
| D3 | Green-only saves are rare | Keep green-only; widen later if the lead's week of keys shows tables older than a day | 70% | At the top |
| D4 | Can the report job save, with `permissions: actions: read, contents: read, issues: write`? | Yes: the cache service checks the trigger, not `permissions` (the docs' "Defaults" table: `cache-mode` omitted and a trusted trigger is `write`) | 85% | The first green full run on main after merge: its log says "Cache saved with key: shard-times-". A failed save only warns, so nothing turns red |
| D5 | Is `${{ runner.temp }}` the same in both workflows, so the cache versions match? | Yes on GitHub-hosted ubuntu runners | 90% | The first pull request run after the first save: "Cache restored from key: shard-times-" |
| D6 | The mean for a file with no row | Call 6 | 80% | The next sized runs' legs: the time table's seconds per leg against the budget |
| D7 | The report job's paths match the test legs' | The report job checks out the same repository into the same workspace, so `relative(root, name)` gives repo paths; `merge` drops a name outside the checkout, and refuses to save when no row is left | 90% | The first saved table: the merge step prints its row count and three sample paths |
| D8 | Fork pull requests | They restore main's table (the docs' fork sentence) and save nothing: check.yaml has no save step at all (lint C5a), and a fork run's save would land in `refs/pull/<n>/merge` anyway | 95% | The docs and C5a |
| D9 | An untrusted run's timings | None is ever saved: the one save step is in scheduled.yaml's report job, guarded by `github.ref == 'refs/heads/main'` after the green verdict (C5b); a pull request or merge queue run can only write its own ref's scope, which nothing else reads | 95% | C5a, C5b and the docs |
| D10 | A cold cache (no entry at all) | The changes job's restore misses, its output is empty, no leg restores, and every side reads the seed: today's split, with the mean for unrowed files | 95% | Law F-order (m), (n) and C5d |

## The owner's target: green in 1 minute after a push, merged in 2

What this change does for it:

- It removes the cause of the 2026-11-28 drop: legs sized and split by a table that did not know a
  file's seconds. A merge queue run that runs into the 17-minute limit costs a whole requeue, the
  biggest miss against "merged in 2".
- It makes the split honest, which every later speed step needs. Lowering the size step's `BUDGET`
  (240 s today) starts more, shorter legs only if the seconds it sums are real.

What it does not do:

- It does not make any run take 1 or 2 minutes. A leg still spends about 30 s on setup and install
  (`SETUP` in `legs.ts`), a leg's files may take 240 s, and the typecheck and check jobs, queue waits
  and the merge queue's own run are untouched. A run with tests stays several minutes long.
- It does not fix the full run's red rate (21 of 23), which is the sev1's work.

## The shape

### `.github/ci/shard-cache.mjs` (new, plain Node, a sketch)

```js
// Today's CI, both workflows. The table of seconds per test file that CI keeps in the Actions
// cache. No installed dependencies and no type stripping, like scheduled.mjs, so the report job
// runs it on the runner's own Node.
import { readReports, isMap } from "./scheduled.mjs";

/** Where the table lives under RUNNER_TEMP, in every job that restores or saves it. */
export const PATH = "shard-times/table.json";

/** The key prefix every restore matches; a save adds `<run_id>-<run_attempt>`. */
export const PREFIX = "shard-times-";

/**
 * A table: an object with at least one row, each an own key and a finite number of seconds, zero
 * or more. Anything else is undefined. Rows are built with Object.fromEntries, so a
 * `__proto__` key stays a row of its own.
 * @param {unknown} value
 * @returns {Readonly<Record<string, number>> | undefined}
 */
export const decode = (value) => { /* ... */ };

/** @typedef {{ readonly _tag: "merged"; readonly table: Readonly<Record<string, number>>; readonly read: number; readonly unread: number; readonly fresh: number }
 *          | { readonly _tag: "nothing"; readonly reason: "no report" | "no row" }} Merged */

/**
 * The previous table with every row of the reports laid over it: a report's row wins, one decimal,
 * a file in two reports takes the larger. A report is read whole or not at all, as time-table.ts's
 * readFiles reads it: `testResults`, each with a string `name` and finite `startTime` and `endTime`;
 * seconds are max(0, end - start) / 1000. A name outside `root` is no row.
 * @param {Readonly<Record<string, number>> | undefined} previous
 * @param {readonly unknown[]} reports
 * @param {string} root
 * @returns {Merged}
 */
export const merge = (previous, reports, root) => { /* ... */ };

// main: read $RUNNER_TEMP/shard-times/table.json (absent or broken: no previous), the reports under
// RESULTS, write the merged table back, print one line, exit 0. On `nothing`, print why, exit 1:
// the save step reads this step's outcome, so nothing is saved.
//   shard-cache: 812 rows (31 new) from 9 of 9 reports, over the previous table
//   shard-cache: nothing saved, no report could be read
```

### `vitest.shards.ts` (changed, a sketch)

```ts
import { decode, PATH } from "./.github/ci/shard-cache.mjs";

/** Where the size step and the next legs found their rows, for legs.ts's note. */
export type Source =
  | { readonly _tag: "cache"; readonly rows: number }
  | { readonly _tag: "seed"; readonly reason: "no cache" | "not a table" };

/** The cached table's text: `$RUNNER_TEMP/<PATH>` when both exist, else undefined. */
const cachedText = (env: Readonly<Record<string, string | undefined>>): string | undefined => { /* ... */ };

/**
 * The rows a run at `at` splits by, and where they came from: at full depth the cached table when
 * it decodes, else the seed, a file's full row over its merge-line row; at fast depth the merge-line
 * rows alone, since the cache holds full-depth seconds.
 */
export const tableFor = (
  at: typeof depth,
  text: string | undefined,
  seed: { readonly measured: Readonly<Record<string, number>>; readonly full: Readonly<Record<string, number>> },
): { readonly table: Readonly<Record<string, number>>; readonly source: Source } => { /* ... */ };

const cached = cachedText(process.env); // read once, at import, as the seed tables are

/** As today, with the cache first at full depth. Every caller (Shards, legs.ts, related.ts, proof.ts) keeps its call. */
export const rowsAt = (at: typeof depth) => tableFor(at, cached, { measured, full }).table;
export const sourceAt = (at: typeof depth) => tableFor(at, cached, { measured, full }).source;

/** What a file with no row counts as: the mean of the table's rows; 1 s for an empty table, as `median`. */
export const unmeasured = (table: Readonly<Record<string, number>>): number => { /* ... */ };

// Shards.shard passes unmeasured(this.rows) to assign, and Shards.sort counts a file with no row
// as unmeasured(this.rows) where it read `guess`. `assign`'s own default stays the median (L17).
```

`JSON.parse` of the cached text is wrapped, so broken text is `not a table`. An empty object is
`not a table` too: a table with no rows would count every file at 1 s and split by count.

### `.github/ci/legs.ts` (changed)

`split`, `seconds`, `fewest` and `size` take `rows = rowsAt("full")` as their default table (the
same expression pull request 2414 adds), and count a file with no row as `unmeasured(table)` where
they read `median(...)`. The note gains one line:

```text
legs: rows from the cached table, 812 rows
legs: rows from the seed (no cache)
legs: rows from the seed (the cached table is not a table)
```

### `.github/workflows/check.yaml` (changed)

```yaml
# changes job, after "install for sizing", before "size", on the size step's own guard:
      - name: restore the shard times
        id: times
        if: (steps.same.outputs.next || steps.diff.outputs.next) != 'false'
        continue-on-error: true
        uses: actions/cache/restore@v6
        with:
          path: ${{ runner.temp }}/shard-times/table.json
          key: shard-times-${{ github.run_id }}-${{ github.run_attempt }}
          restore-keys: shard-times-
# changes outputs gain:
      shard-times: ${{ steps.times.outputs.cache-matched-key }}

# next job, after its install, before the vitest step (so before both test steps):
      - name: restore the shard times
        if: needs.changes.outputs.shard-times != ''
        uses: actions/cache/restore@v6
        with:
          path: ${{ runner.temp }}/shard-times/table.json
          key: ${{ needs.changes.outputs.shard-times }}
          fail-on-cache-miss: true
# next job loses the "shard times" step.
```

The restore key in the changes job never exists (no run saves under a check run's own id), so the
prefix finds the newest saved table. The next legs take no `restore-keys`: an exact key, or a red
leg.

### `.github/workflows/scheduled.yaml` (changed, the report job)

```yaml
      # after the `report` step, which fails unless the run is green:
      - name: restore the shard times
        if: github.ref == 'refs/heads/main' && success()
        timeout-minutes: 1
        continue-on-error: true
        uses: actions/cache/restore@v6
        with:
          path: ${{ runner.temp }}/shard-times/table.json
          key: shard-times-${{ github.run_id }}-${{ github.run_attempt }}
          restore-keys: shard-times-
      - name: merge the shard times
        id: merge
        if: github.ref == 'refs/heads/main' && success()
        timeout-minutes: 1
        continue-on-error: true
        env:
          RESULTS: ${{ runner.temp }}/results
        run: node .github/ci/shard-cache.mjs
      - name: save the shard times
        if: github.ref == 'refs/heads/main' && steps.merge.outcome == 'success'
        timeout-minutes: 1
        continue-on-error: true
        uses: actions/cache/save@v6
        with:
          path: ${{ runner.temp }}/shard-times/table.json
          key: shard-times-${{ github.run_id }}-${{ github.run_attempt }}
```

Each new step is `continue-on-error`, so a cache problem never turns the verdict red. The merge step
gets no token, which SC5 holds.

### Workflow lint C5 (in `.github/ci/workflow-lint/caches.ts`)

- **C5a.** No step of check.yaml, and no workflow but scheduled.yaml, saves a key starting
  `shard-times-`.
- **C5b.** scheduled.yaml saves it only in the report job, after the `report` step, after a merge
  step that runs `node .github/ci/shard-cache.mjs` with `success()` in its `if`; the save's `if` is
  `github.ref=='refs/heads/main'&&steps.merge.outcome=='success'`, its key
  `shard-times-${{ github.run_id }}-${{ github.run_attempt }}`; restore, merge and save each start
  their `if` with the main guard and continue on error.
- **C5c.** check.yaml's changes job restores by the prefix alone, before the size step, on the size
  step's guard, continuing on error, with id `times`; the job's `shard-times` output is that step's
  `cache-matched-key`.
- **C5d.** check.yaml's next job restores exactly `needs.changes.outputs.shard-times`, with no
  `restore-keys`, with `fail-on-cache-miss: true`, only when that output is not empty, before both
  test steps.
- **C5e.** Every `shard-times` cache step's `path` is `${{ runner.temp }}/` plus `shard-cache.mjs`'s
  `PATH`.

S1 (`changes.ts`) adds `shard-times` to the outputs changes may expose. SC5 (`scheduled.ts`) lets the
report job run one more command, the merge, after the report step. next-job.ts drops the advice
command from its allowed list and its E3 ordering rule.

## One value traced through

`kalfa/git/src/MemoryRepository.test.ts`, 276 s on run 46204976169, with no row in today's
`vitest.shards.json`:

1. A green full run on main, run R, attempt 1. Leg `tests (2)` writes `results.json`; its entry for
   the file has `name` `<workspace>/kalfa/git/src/MemoryRepository.test.ts` and `endTime - startTime`
   of 276000 ms.
2. The report job: the `report` step passes (green). The restore finds the previous table,
   `shard-times-Q-1`, which has no row for the file. `merge` reads 9 of 9 reports and lays their rows
   over it: the file gets `276.0`. The step prints `shard-cache: 812 rows (31 new) from 9 of 9
   reports, over the previous table`. The save logs `Cache saved with key: shard-times-R-1`.
3. A pull request run that reaches the file. The changes job logs `Cache restored from key:
   shard-times-R-1`, and its output `shard-times` is `shard-times-R-1`. `legs.ts` reads
   `rowsAt("full")`: the cached table, source `cache`. The file counts 276 s, over half the 240 s
   budget, so it gets a leg of its own share. The note prints `legs: rows from the cached table, 812
   rows`.
4. Each next leg logs `Cache restored from key: shard-times-R-1`. `Shards.shard` places the file on
   the same leg the size step placed it on, from the same bytes, and `Shards.sort` starts it first.
5. A merge queue run of the same pull request restores the same key (D1).
6. At a cold cache instead: the changes job logs `Cache not found for input keys: ...`, the output is
   empty, no leg restores, and every side reads the seed. With pull request 2478 merged the seed has
   the file's row; without it, the file counts `unmeasured`, 17.1 s on today's seed, where today it
   counts 0.4 s.

## Generators

Inputs for `decode` and `tableFor`:

- (a) A valid table: an object of finite seconds, zero or more, at least one row.
- (b) An empty object.
- (c) A value that is no object: an array, `null`, a number, a string.
- (d) An object with one bad row: a negative number, `1e999` (which JSON reads as Infinity), a
  string, `null`.
- (e) A row whose key is `__proto__` or `constructor`.
- (f) Text that is no JSON, such as a table cut off mid-row.

Inputs for `merge`:

- (g) Report entries whose `name` is under `root`.
- (h) A `name` outside `root`: another absolute folder, or `root` itself as a prefix of a longer
  folder name (`<root>-other/x.test.ts`).
- (i) An entry with `endTime` before `startTime`, or a report with one non-finite time.
- (j) The same path in two reports.
- (k) A value that is not Vitest's JSON: no `testResults`, or a `testResults` that is no array.
- (l) A previous table with one row the reports also hold and one they lack.

Inputs for where the rows come from:

- (m) No `RUNNER_TEMP`.
- (n) `RUNNER_TEMP` set, with no table file under it.
- (o) Fast depth with a valid cached table.

Workflow variants for lint C5, each one change to a copy of the branch's workflows:

- (p) A `shard-times-` save in a check.yaml job.
- (q) scheduled.yaml's save with its main guard dropped, or the save in another job.
- (r) The next job's restore by prefix (`restore-keys` added) or by a key other than changes'
  output.
- (s) A restore after a test step in next, or after the size step in changes.
- (t) One `shard-times` step with another path.
- (u) The merge step before the `report` step, or without `success()` in its `if`.
- (v) The next job's restore without `fail-on-cache-miss`.

## Laws

| Law | Kind | Generator | Plant that must fail | Law lives in |
|---|---|---|---|---|
| F-decode: `decode` returns exactly the rows of (a) and (e), own keys; (b), (c) and (d) give undefined; `JSON.parse` of (f) is caught by the caller and gives `not a table`; 200 runs, seed 119120 | test | fc.oneof: (a) to (f) as JSON text and as values | Refuse a row of 0 seconds: (a) red. Accept `{}` as a table: (b) red. Drop the finite check: (d) red. Build the result with `table[key] = value`: (e) red. Accept an array: (c) red. Parse without a catch: (f) red | `.github/ci/shard-cache.test.ts` |
| F-merge: the result's rows are the previous table's with every report row laid over it, one decimal; a path in two reports takes the larger; a name outside `root` is no row; a report that fails the shape check gives no rows and counts as unread; the result decodes; 200 runs, seed 119120 | test | fc.record: reports of (g), (h), (i), (j), (k), and a previous table (l) | Keep absolute names, with no `relative()`: (g) red. Keep the previous row over the report's: (l) red. Add the two rows of one path: (j) red. Test `name.startsWith(root)` with no `/`: (h) red. Skip a broken entry and read the rest of its report: (i) red. Read `testResults` of a non-array: (k) red | `.github/ci/shard-cache.test.ts` |
| F-agree: on any valid Vitest report, `merge`'s rows equal `time-table.ts`'s `readFiles` rows rounded to one decimal, path by path (it replaces T1); 100 runs, seed 119120 | test | fc.record: generated reports of (g) and (i), names, start and end times in ms | Round `merge`'s seconds to whole seconds: red. Clamp a negative duration to nothing instead of 0: (i) red | `.github/ci/shard-cache.test.ts` |
| F-nothing: with no readable report, or no row inside `root`, `merge` answers `nothing` and the program exits 1 and writes no file | test | vector: an empty results folder, a folder of (k) reports, a folder of (h) reports | Write the previous table back when nothing was read: red | `.github/ci/shard-cache.test.ts` |
| F-order: `tableFor` at full depth answers the cache for (a) with source `cache`, the seed (full over merge-line rows) for (m) and (n) with `no cache`, and for (b), (c), (d), (f) with `not a table`; at fast depth (o) the merge-line rows; 100 runs, seed 119120 | test | fc.oneof: the classes (a) to (f) as file text, (m), (n), (o) | Answer `measured` alone at full depth when no file is there: (n) red. Read the cache at fast depth too: (o) red. Treat an empty table as a cache: (b) red. Lay the cache over the seed: red on a seed row the cache lacks | `.github/ci/shard-cache.test.ts` |
| F-path: `cachedText` reads `$RUNNER_TEMP/shard-times/table.json` and nothing else; no `RUNNER_TEMP` reads nothing | test | scenario: a temp folder as `RUNNER_TEMP`, with and without the file, and an env with no `RUNNER_TEMP` | Fall back to the current folder when `RUNNER_TEMP` is unset: (m) red. Read a file under another name: red | `.github/ci/shard-cache.test.ts` |
| F-mean: `unmeasured` is the mean of the table's rows, between its smallest and largest row, and 1 for an empty table; 200 runs, seed 119120 | test | fc.dictionary: paths to fc.double seconds from 0 to 600, no NaN | Return the median: red on a skewed table such as 0, 0, 0 and 300 | `.github/ci/shard-cache.test.ts` |
| F-split: with a cached table in a temp `RUNNER_TEMP`, the config's `Shards` splits every leg as `assign` over that table with `unmeasured(table)`, every file once over the legs; and `legs.ts`'s `split` gives the same legs | test | scenario: a generated table over the real `next` file list, the real config, 3 legs | Shards keeps the seed when the cache is there: red. legs.ts counts the median for unrowed files: red on a file with no row | `.github/ci/shard-cache.test.ts` |
| L-note: the size step's note names where its rows came from, one line per source | test | vector: the three sources | Print no source line: red | `.github/ci/legs.test.ts` |
| C5a: no `shard-times-` save outside scheduled.yaml, and none in check.yaml at all | lint | lint | Add a save to check.yaml's next job: (p) red | `.github/ci/workflow-lint/caches.test.ts` |
| C5b: scheduled.yaml saves only in the report job, after the `report` step and the merge step, on main, after green | lint | lint | Drop the save's main guard, or move it to the tests job: (q) red. Put the merge before the `report` step, or drop `success()` from its `if`: (u) red | `.github/ci/workflow-lint/caches.test.ts` |
| C5c: changes restores by the prefix before the size step, on its guard, continuing on error, and exposes the matched key | lint | lint | Move the restore after the size step: (s) red. Expose `cache-primary-key` instead: red | `.github/ci/workflow-lint/caches.test.ts` |
| C5d: every next leg restores exactly changes' key, with no prefix, failing on a miss, before both test steps | lint | lint | Add `restore-keys: shard-times-`: (r) red. Drop `fail-on-cache-miss`: (v) red. Put the restore after the vitest step: (s) red | `.github/ci/workflow-lint/caches.test.ts` |
| C5e: every `shard-times` cache step's path is `${{ runner.temp }}/` plus `PATH` | lint | lint | Give the next job's restore `${{ runner.temp }}/times.json`: (t) red | `.github/ci/workflow-lint/caches.test.ts` |
| S1, SC5 and E3 amended: changes may expose `shard-times`; the report job runs the report and the merge, nothing else; next runs no advice step | lint | lint | Add a second extra command to the report job: red. Bring the `shard times` step back: red | `.github/ci/workflow-lint/changes.test.ts`, `.github/ci/workflow-lint/scheduled.test.ts`, `.github/ci/workflow-lint/next-job.test.ts` |

None is host-only: no law starts launchd, Electron, a real OS process or a signal, and none is an
`.integration.` file. F-split starts Vitest in process and runs no test file, as F2 and E6 do. The
real cache service cannot run on a laptop or in a test; the post-merge reads under Validation are
its check.

Lint, type or test: C5 and the amended S1, SC5 and E3 check the workflows' shape, so they are lint
(workflow-lint, run by `pnpm lint`, its laws in its tests). The F laws read behavior, so they are
tests.

## Files

`.github/**`, `package.json` and `vitest.config.ts` are exam paths, so the tests step owns them,
the CI code under `.github/ci` included, as in this repo's earlier CI plans. The build owns
`vitest.shards.ts`.

| File | Change | Product lines expected | Owner | Slice | How judged |
|---|---|---|---|---|---|
| `vitest.shards.ts` | `tableFor`, `cachedText`, `sourceAt`, `unmeasured`; `rowsAt` reads the cache first at full depth; `readTable` uses `decode`; `Shards.shard` and `Shards.sort` count `unmeasured(this.rows)`; doc comments say the cache comes first and the tables are its seed | 35 | build | 1 | F-order, F-path, F-mean, F-split |
| `.github/ci/shard-cache.mjs` | New: `PATH`, `PREFIX`, `decode`, `merge`, and the program the report job runs | 95 | tests | 1 | F-decode, F-merge, F-agree, F-nothing |
| `.github/ci/shard-cache.test.ts` | New: the F laws | tests | tests | 1 | laws |
| `.github/ci/scheduled.mjs` | Export `readReports` and `isMap`, unchanged | 2 | tests | 1 | F-nothing |
| `.github/ci/legs.ts` | Default table `rows = rowsAt("full")`, `unmeasured` for unrowed files, the source line in the note | 12 | tests | 1 | L-note, F-split |
| `.github/ci/legs.test.ts` | L-note; any law that passed `measured` as the default table reads `rows` | tests | tests | 1 | laws |
| `.github/ci/shard-times.ts` | Deleted with `git rm` | -64 | tests | 1 | E3 amended |
| `.github/ci/shard-times.test.ts` | Deleted; T1 moves to F-agree | tests | tests | 1 | F-agree |
| `.github/ci/shard-rows.ts` | Drop `stale`, `main` and the program block (L1); keep `nextFiles`, `visualFiles` | -30 | tests | 1 | `pnpm lint` |
| `.github/ci/shard-rows.test.ts` | Drop the laws of `stale` and `main` (L1, L4 and the stale-row run); keep the file-list laws | tests | tests | 1 | laws |
| `package.json` | Drop `'node .github/ci/shard-rows.ts'` from `lint` | 1 | tests | 1 | `pnpm lint` |
| `vitest.shards.test.ts` | Drop the two "names only files that are in the repo" tests; L17 stays | tests | tests | 1 | laws |
| `.github/workflows/check.yaml` | The two restore steps, the `shard-times` output, the `shard times` step gone, comments | 30 | tests | 1 | C5a, C5c, C5d, C5e, S1, E3 |
| `.github/workflows/scheduled.yaml` | The report job's restore, merge and save steps, and a comment | 35 | tests | 1 | C5b, C5e, SC5 |
| `.github/ci/workflow-lint/caches.ts` | C5a to C5e | 70 | tests | 1 | C5 laws |
| `.github/ci/workflow-lint/caches.test.ts` | C5's laws and plants (p) to (v) | tests | tests | 1 | laws |
| `.github/ci/workflow-lint/changes.ts` | S1 lets changes expose `shard-times` | 3 | tests | 1 | S1 |
| `.github/ci/workflow-lint/changes.test.ts` | S1's amended law | tests | tests | 1 | laws |
| `.github/ci/workflow-lint/next-job.ts` | Drop the advice command and E3's ordering rule | -12 | tests | 1 | E3 |
| `.github/ci/workflow-lint/next-job.test.ts` | Drop the advice step's plants | tests | tests | 1 | laws |
| `.github/ci/workflow-lint/scheduled.ts` | SC5 allows the merge command after the report step | 6 | tests | 1 | SC5 |
| `.github/ci/workflow-lint/scheduled.test.ts` | SC5's amended law | tests | tests | 1 | laws |
| `.github/ci/workflow-lint/wiring.test-support.ts` | The generated workflows carry the new steps and lose the advice step | tests | tests | 1 | laws |
| `.github/ci/time-table.test.ts` | Its plant comment names `shard-cache.mjs` in place of `shard-times.ts` | tests | tests | 1 | laws |
| `vitest.config.ts` | No change: `vitest.shards.ts` imports `shard-cache.mjs`, so it is already in the config's import graph | tests | tests | 1 | read only |
| `.github/ci/time-table.ts`, `.github/ci/changes.mjs`, `.github/ci/related.ts`, `.github/ci/proof.ts` | No change: read, or named in Findings | tests | tests | 1 | read only |
| `.github/`, `.github/**`, `.github/ci`, `.github/workflows` | The folders this plan names as a whole; each changed file has its own row | tests | tests | 1 | read only |
| `kalfa/git/src/MemoryRepository.test.ts` | No change: the traced file | tests | tests | 1 | read only |
| `vitest.shards.json`, `vitest.shards.full.json` | No change: they stay as the seed | 0 | build | 1 | read only |
| `.kalfa/quests/ci-timings-cache-PLAN.md` | This plan | docs | lead | 1 | plancheck |

## Existing tools

- `.github/ci/shard-cache.mjs` is a new code file. Searched: the repo (`rg -n "actions/cache|cache/save|restore-keys" .github`,
  `rg -n "readReports|testResults" .github/ci`), the installed packages and npm. Found and reused:
  `actions/cache/restore` and `actions/cache/save` v6, already used by the typecheck job;
  `scheduled.mjs`'s `readReports` (exported for it) and `isMap`; `vitest.shards.ts`'s `readTable`
  check, which moves into `decode` so both sides share it. `time-table.ts`'s `readFiles` and
  `shard-times.ts`'s `reportRows` read the same reports, but both import Effect, and the report job
  runs with no install, so neither can run there; F-agree holds `merge` to `readFiles`. No npm
  package keeps a timing table in the Actions cache in a way that fits `Shards`.
- `tableFor`, `cachedText`, `sourceAt` and `unmeasured`, new functions in `vitest.shards.ts`.
  Searched: `vitest.shards.ts` (`rowsAt`, `median`, `readTable`, `guess`), `legs.ts` (`rowOf`,
  `seconds`), `related.ts` and `proof.ts` (their `rowsAt` calls). `rowsAt` keeps its name and every
  caller; `tableFor` is its pure core, so a law can hand it any text. `median` stays for `SETUP` and
  `assign`'s default.
- `C5` joins `.github/ci/workflow-lint/caches.ts`, the file of C1 to C4, and uses its `uses`,
  `steps`, `compact` and `ON_MAIN`.

## New names

`shard-cache.mjs`, `PATH`, `PREFIX`, `decode`, `merge`, `tableFor`, `cachedText`, `sourceAt`,
`unmeasured`, and the cache key prefix `shard-times-`. "Seed" is the plain word for the starting
data a cache falls back to. None is a domain word: each names a CI tooling detail, and `.kalfa/glossary`
has no CI context. No glossary file changes.

## Is this a setting?

- The key prefix, the path and the key's shape: no. They are a protocol between three steps that
  lint C5 pins equal. A person changing one would break the others.
- Green-only saves: no. It is a trust rule, and D3 says how it would change.
- The mean for a file with no row: no. It follows from what sizing sums; no install would want
  another.
- `BUDGET` stays the one setting the size step has.

## The open pull requests

- **Pull request 2478** (refreshes `vitest.shards.json`, data only). No file in common: this plan
  does not edit `vitest.shards.json`. Whichever lands first, the other merges clean. If 2478 lands
  first, the seed is fresh, so a cold cache splits well; that is its lasting value once this lands.
  This plan also drops the "names only files that are in the repo" tests, which 2478's new rows
  would otherwise have to keep passing; that removal only loosens what 2478 must meet.
- **Pull request 2414** (legs split by the rows they run at, files with no row start first). The
  overlap is real, in four places: `legs.ts`'s import and the default table of `split`, `fewest`,
  `size` and the note; `vitest.shards.ts`'s `Shards.shard` fourth argument and `Shards.sort`'s
  `seconds`; the `full` doc comment; and `vitest.shards.test.ts`. This plan takes 2414's seam as
  written: `legs.ts` reads `rows = rowsAt("full")`, the same name and expression 2414 adds. So:
  - If 2414 lands first, this branch merges main (a plain merge, no rebase, no force push), keeps
    2414's `rows` line and its no-row-first sort, and changes only `median(...)` to `unmeasured(...)`
    in the lines 2414 wrote.
  - If this lands first, 2414's merge of main keeps this plan's `rows`, `unmeasured` and `tableFor`,
    and adds only its sort rule; its `median(Object.values(this.rows))` argument becomes
    `unmeasured(this.rows)`.
  - 2414's `shard-rows.ts` addition (`projectFiles`) sits after `nextFiles`, away from the lines
    this plan removes. Its check.yaml edit is the `BUDGET` comment inside the size step; this plan's
    new step goes before the size step, a separate hunk.
  - The build reruns `legs.test.ts`, `shard-cache.test.ts` and `vitest.shards.test.ts` after that
    merge, since both pull requests' laws read the same functions.

## Records

- **What fact is lost if it is not recorded now:** each saved table's source. The key holds the run
  id, the run's `timings-*` artifacts keep each leg's files for 90 days, and its `results-*` reports
  for 7. Nothing new is lost: a table rebuilds from its run while the artifacts live, and a newer run
  replaces it anyway. The D1 evidence (runs 46202421752 and 46202579305, jobs 141157495123 and
  141157976618) is recorded in this plan, since GitHub drops job logs after 90 days.
- No decision record: the choice is reversible in one pull request, and lint C5 holds its why in a
  comment beside the rules, as `kalfa.toml`'s decisions prompt asks.
- The research file's fix 2 is the design this builds; the lead may mark it done there.

## Validation

- The tests step, narrow: `nice -n 15 pnpm exec vitest run .github/ci/shard-cache.test.ts
  .github/ci/legs.test.ts .github/ci/shard-rows.test.ts .github/ci/workflow-lint/caches.test.ts
  .github/ci/workflow-lint/changes.test.ts .github/ci/workflow-lint/next-job.test.ts
  .github/ci/workflow-lint/scheduled.test.ts vitest.shards.test.ts`, and `pnpm lint`. The F laws on
  `vitest.shards.ts`'s new functions are red until the build.
- The build: the same files, then `pnpm format` and `pnpm lint`.
- The lead, outside any box: the end check with `--changed origin/main`, which this change widens to
  every test that imports `vitest.shards.ts`, and one typecheck, then CI.
- After merge, the lead reads three logs: the first green full run on main after merge, whose
  report job prints "Cache saved with key: shard-times-" (D4); the next pull request run, whose
  changes job prints "Cache restored from key: shard-times-" and whose size step prints "legs: rows
  from the cached table" (D5); and the next merge queue run, which prints the same (D1 in practice).
  Until a green full run happens, every run reads the seed, which is today's behavior.

## Size

1. **The cache, its readers and its lint: 289 lines**, about 106 more removed, plus the tests.
   One pull request; it lands whole, since a save with no reader, or a reader with no save, proves
   nothing. About 75% sure of the size: the lint family (C5) and the amended workflow-lint laws are
   the least certain part, since their generated workflows in `wiring.test-support.ts` must carry
   every new step.

Priced at list price from earlier CI tooling plans of this size: tests about $3 (most of the code is
the tests step's), build about $1, review about $1.50, and one likely send-back on the workflow-lint
laws at about $1.50.

Estimate: 4 steps, $7

## What this cannot tell us

- Whether the cache service accepts the report job's save (D4) and whether the versions match
  across workflows (D5) shows only after merge: a branch's proof run never saves, by design.
- How often the table refreshes (D3). Two green full runs in three days is the only number in hand.
- The repo's cache use against the 10 GB limit: the caches API was out of reach in this session.
- Whether the mean is a better guess than the median on real new files (D6). The incident's file
  took 276 s, far above both.
- The full run's per-file seconds are measured with the `next-integration` project beside `next` on
  the same workers; a check.yaml leg runs `next` alone. Their seconds may differ a little.
- GitHub's docs were read from their source repository, not the rendered page; the sentences quoted
  are the same text.

## Open questions

None.

Every point above is the ticket, the brief, a settled source, or a call with its percentage. D3 is a
lean the lead can change after a week of keys; it is not a question for the owner.

## Findings

```json
{"_tag":"finding","id":"2026-11-29-related-and-proof-size-from-the-seed","date":"2026-11-29","by":"ci-timings-cache-plan","model":"claude-opus-5-5","rule":"missing_test","location":{"path":".github/ci/related.ts","line":16},"says":"In today's CI, related.ts (check.yaml's select job) and proof.ts (scheduled.yaml's select job) size their legs with rowsAt(\"full\"), and neither job restores the shard-times cache, so after this plan they keep sizing from the git seed while the next job sizes from the cache.","proof":"related.ts line 16 and proof.ts line 58 import rowsAt; check.yaml's select job and scheduled.yaml's select job have no actions/cache/restore step.","cost":"A tooling or proof leg can be sized short for a file the seed lacks, as the next legs were before this plan.","head":"origin/main","ticket":null,"pr":null}
{"_tag":"finding","id":"2026-11-29-scheduled-legs-split-by-the-seed","date":"2026-11-29","by":"ci-timings-cache-plan","model":"claude-opus-5-5","rule":"missing_test","location":{"path":".github/workflows/scheduled.yaml","line":210},"says":"In today's CI, scheduled.yaml's tests legs split all of next/ and tooling with Shards over the git seed; they could restore the shard-times cache too, but their slot pins (SC20) are measured from today's split and would need measuring again.","proof":"scheduled.yaml's tests job has no cache restore step; its concurrency map pins each leg to a slot by the start order measured in run 44155250216.","cost":"The full run's legs stay balanced by a table nobody refreshes; a new heavy file can still run a full-run leg into its 17-minute step limit.","head":"origin/main","ticket":null,"pr":null}
{"_tag":"finding","id":"2026-11-29-full-runs-mostly-red","date":"2026-11-29","by":"ci-timings-cache-plan","model":"claude-opus-5-5","rule":"observation","location":{"path":".github/workflows/scheduled.yaml","line":1},"says":"In today's CI, 21 of the 23 scheduled full runs on main that ran tests from 2026-11-26 23:50 to 2026-11-28 23:56 UTC ended failure; only 46124683233 and the run of 2026-11-27 11:33 UTC were green.","proof":"gh api repos/kamp-us/tea-fabrika/actions/workflows/scheduled.yaml/runs?branch=main, with each run's jobs counted for 'tests (' legs.","cost":"Anything that waits on a green full run, this plan's table among them, refreshes about once a day.","head":"origin/main","ticket":null,"pr":null}
```
