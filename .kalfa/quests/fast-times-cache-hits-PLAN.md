# Fast times: leave replayed test files out of the files table

Today's CI tooling, serving both versions. Ticket https://github.com/kamp-us/tea-fabrika/issues/2555, part R2 only:
its last triage comment says R1, R3 and R7 already landed. Read at main `b89edbd`.

```text
run summaries (.turbo/runs/*.json) --+
                                     +--> pick: each report's writer task, latest run wins --> measured files -> table
Vitest reports (--files globs) ------+                                                     --> replayed tasks -> one line
```

## Problem and scope

`turbo.json` caches `.turbo/test-report.json` as the `test` task's output. On a cache HIT, turbo puts the old run's
report back on disk. check.yaml's `fast times` step reads every `**/.turbo/test-report.json`, and
`.github/ci/fast-times.ts` tables each file in it under "Measured on <this run>", counted against D3's 20 s budget.
So a replayed package's old times read as this run's. Ticket 2507 will use this table to measure the budget's false
alarm rate, so the table must hold only files this run measured.

The fix lives in `.github/ci/fast-times.ts` and its laws in `.github/ci/fast-times.repo.test.ts`. No workflow file
changes: the step already passes every input the fix needs (the run summaries sit in `.turbo/runs/`, which the program
already reads).

Out of scope: the run tables (they already show hit or miss per task), the `--files` globs, `turbo.json`, R1, R3, R7.

## How others do it

- **Turborepo** restores a task's `outputs` on a cache hit and records the hit in the run summary
  (`tasks[].cache.status`, `HIT` or `MISS`), next to the task's `directory` and its configured `outputs`. A dry run of
  the installed 2.11.13 (`turbo run test --filter=@kalfa/ledger --dry=json`) shows those fields on the test task:
  `directory: "kalfa/ledger"`, `outputs: [".turbo/test-report.json"]`. Docs: https://turborepo.com/docs/crafting-your-repository/caching
  and https://turborepo.com/docs/reference/run#--summarize.
- **Bazel** prints a cached test as `//pkg:test (cached) PASSED in 0.4s`: the result is shown, marked as cached, and
  its time is the old run's. Bazel's Build Event Protocol keeps `cached_locally` on each test result for the same
  reason (https://bazel.build/remote/bep-glossary#testresult). So the maker's default is to mark, not drop.
- **Gradle** marks a task restored from the build cache `FROM-CACHE` and does not re-run it
  (https://docs.gradle.org/current/userguide/build_cache.html). Its test report for that task is the cached one.
- **The Elm answer**, data first: the run summaries are the recorded facts; the table is a view built from them. No new
  state, no new file: derive "who wrote this report and did it run" from what turbo already wrote.

Bazel and Gradle mark rather than drop because their reports serve a person reading one build. Our table has one more
reader: 2507 counts the over-budget files as a rate. A marked row that a later script must remember to skip is a trap;
a row that is not there cannot be miscounted. The old times are not lost: the run that first measured them has them
in its own table, and the summaries (with each task's `timeSaved`) are uploaded beside this table.

**Call: leave out, and say what was left out (85% sure).** The doubt: a person scanning one PR's table loses sight of
a slow file whose package was replayed. The "Left out" line names each replayed task, so they know where to look.

## Which task wrote a report

Match on the report's path, never on its files' package. Proof that the package is the wrong key:
`.github/ci/package.json` (`@tea-fabrika/ci`) has a `test` script that excludes `*.repo.test.*`, while the job's
direct `vitest run --project repo` (into `$RUNNER_TEMP/next.json`) runs exactly those files, which `packageAt` also
names `@tea-fabrika/ci`. A HIT on `@tea-fabrika/ci#test` says nothing about the repo project's files, which this run
did measure.

The rule, one line each:

1. A task **writes** report path `p` when `p`, taken from the repo root, equals `join(task.directory, output)` for one
   of the task's `outputs`. Outputs are compared as literal paths: the test task's one output is the literal
   `.turbo/test-report.json`, which FT4 already pins. A glob output never matches; say so in a comment.
2. Of the tasks across all readable summaries that write `p`, the one that **started last** (its own
   `execution.startTime`) decides. A tie leaves the report out (when unsure, do not count it).
3. That task MISS: the report was measured this run, its files go in the table. HIT: replayed, left out.
4. No task in any readable summary writes `p`: a run turbo did not make (today, the job's direct repo-project run).
   Measured, in the table.
5. A summary that does not decode is counted as unread. The table says how many, so a reader knows the pick may have
   missed a HIT.

Why the latest task, by its own start: the label's whole-repo step runs `turbo run test --force` after the affected
run, so one package can be a HIT in the first and a MISS in the second, and the report on disk is the second's. The
program today orders summaries by `execution.startTime`, which is optional in the schema; a task's own start is
required, so ordering by it needs nothing new.

What fails safe and what does not:

- The whole-repo step times out and turbo writes no summary for it: a package it re-ran is still a HIT in the affected
  run's summary, so it is left out. Under-counts, never lies.
- Gap, local only: a stale `.turbo/test-report.json` from an earlier run with no summary on disk reads as rule 4
  (measured). On CI this cannot happen: the checkout is fresh and every turbo test run passes `--summarize`. Say this
  in the entry's comment.
- Gap: an unreadable summary that held the HIT. Rule 5's line names it.

## The shape

A sketch; names follow the file's own (`Section`, `TestFile`, `readRun`). Schemas are Effect Schema 4.1.3, as the file
already uses (`Schema.decodeUnknownResult`; a `Struct` ignores extra keys by default, which `readRun` already relies on).

```ts
/** Each task of a turbo run that names outputs: where its outputs land from the root, when it started, hit or miss. */
const Writers = Schema.Struct({
  tasks: Schema.Array(
    Schema.Struct({
      taskId: Schema.String,
      directory: Schema.String,
      outputs: Schema.Array(Schema.String),
      cache: Schema.Struct({ status: Schema.Literals(["HIT", "MISS"]) }),
      execution: Schema.Struct({ startTime: Schema.Finite }),
    }),
  ),
});

/** What the files table left out: each replayed report's task and how many files it held, and the unread summaries. */
export type LeftOut = {
  readonly replayed: readonly { readonly task: string; readonly files: number }[];
  readonly unread: number;
};

/** The files this run measured, and what was left out. A replayed file has no place in `files`. */
export type Picked = { readonly files: readonly TestFile[]; readonly left: LeftOut };

/** Each report's files, kept when this run measured them (rules 1 to 5 above). */
export const pick = (
  reports: readonly { readonly path: string; readonly input: unknown }[], // path: as globbed, relative or absolute
  summaries: readonly unknown[],
  root: string,
  packageOf: (path: string) => string,
): Picked => {
  /* ... */
};

export const filesTable = (files: Section<TestFile>, left: LeftOut, how: string): string => {
  /* ... */
};
```

`readRun` and its `Summary` schema stay as they are, so a summary without `directory` or `outputs` still gives its run
table; it only counts as unread for the pick. `Writers` is a second, narrower decode of the same input.

`filesTable` gains two lines under "Measured on":

- The count line says the files are this run's: `3 of 41 files measured this run whose tests took over 20 s (import
  and setup not counted), against D3's budget for one plain test file.`
- Always one left-out line, so its absence never reads as "nothing left out":
  - none: `Left out: none; every report was measured this run.`
  - some: `Left out: the 57 files of 2 packages whose test task turbo replayed from its cache, so this run did not
    measure them: @kalfa/git#test (12), @kalfa/ledger#test (45).` Tasks sorted by name.
  - with `unread > 0`, add: `1 run summary could not be read, so a file above may be a replayed one.`

The entry stops flattening reports itself: it reads each report and each summary once and calls `pick`, then
`filesTable(read(picked.files), picked.left, how)`.

## One value traced through

The label's run on a PR that touched `@kalfa/ledger` only.

1. Affected run, summary A, starts 10:00: `@kalfa/ledger#test` MISS (start 10:00:05), `@kalfa/git#test` HIT
   (start 10:00:04). Both have `outputs: [".turbo/test-report.json"]`.
2. Whole-repo run, summary B, starts 10:06: `@kalfa/ledger#test` MISS (10:06:02), `@kalfa/git#test` MISS (10:06:03).
3. Direct repo-project run writes `$RUNNER_TEMP/next.json`.
4. Globs give `kalfa/ledger/.turbo/test-report.json`, `kalfa/git/.turbo/test-report.json`, and the absolute
   `$RUNNER_TEMP/next.json`.
5. `kalfa/git/...`: written by git's test in A (HIT, 10:00:04) and B (MISS, 10:06:03). Latest is B: MISS, kept.
6. `kalfa/ledger/...`: latest is B: MISS, kept.
7. `next.json`: outside the root and no task writes it: rule 4, kept.
8. Left out: none. The table counts all three reports' files.

Without the label, step 2 does not happen: git's report is A's HIT, left out, and the line reads `the 12 files of 1
package ... @kalfa/git#test (12)`.

## Laws

Every law is a test: the shape of the input decides the outcome, so neither lint nor a type can hold it. `Picked`
makes one wrong state unrepresentable: a replayed file has no field to sit in. Each plant is run once on
`fast-times.ts`, undone, and named in the commit body, as the test file's header says.

| Law           | What it holds                                                                                                                                                                                                                                | Kind              | Inputs                                                                                                       | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- | ------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FT2 (changed) | The files table counts over-budget files among the measured ones and says "measured this run"; the left-out line reads "none" when nothing was left out                                                                                      | test, property    | generated, as today; `left` drawn too                                                                        | Count over `files` plus the replayed files' count; or drop the left-out line when `replayed` is empty                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| FT3 (changed) | A broken summary or report gives an unavailable table, and `pick` counts a broken summary as unread without throwing                                                                                                                         | test, property    | the `BROKEN` list, as today                                                                                  | Decode summaries for the pick without a schema, so a task with no `cache.status` reads as a MISS (class (u))                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| FT5 (new)     | `pick` keeps exactly the files of reports whose latest writer task was a MISS, plus reports no task writes; `left.replayed` lists exactly the other reports' tasks, each with its file count; `left.unread` counts the undecodable summaries | test, property    | generated: (m) (h) (f) (b) (t) (d) (p) (n) (o) (r) (s) (u) (x)                                               | (a) any HIT in any run leaves the report out: red on (f). (b) the first writer decides, not the latest: red on (f), (b). (c) key by the files' package instead of the report's path: red on (p). (d) a report no task writes is left out: red on (d). (e) match on `endsWith(output)` without the directory: red on (n). (g) match on the directory alone, ignoring `outputs`: red on (o). (h) a tie keeps the report: red on (t). (i) compare the globbed path as given, without resolving it from the root: red on (r). (j) order by the summary's place in the list, not the task's start: red on (s) |
| FT6 (new)     | The program, run in a fixture folder, tables only measured files and names the replayed task                                                                                                                                                 | test, one example | one fixture, not generated: the property FT5 covers the classes; this law only checks the entry calls `pick` | The entry keeps flattening every report itself                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |

FT5's expected value is computed in the test from the drawn case (which writer is latest, by the drawn start), not by
calling `pick`'s helpers. It reads the table back with `rowsUnder` and checks the left-out line's text, as FT2 does.
The `afterAll` tally adds `ft5.cases` and a set of the classes drawn, held to all of them at a full count, like `ft1`
and `ft2`.

FT6 builds a temp folder (`mkdtemp` in the OS temp folder) with `a/package.json`, `b/package.json`,
`a/.turbo/test-report.json`, `b/.turbo/test-report.json` and `.turbo/runs/one.json` (a HIT, b MISS), then runs
`node <repo>/.github/ci/fast-times.ts --out <tmp>/out --files '**/.turbo/test-report.json'` with that folder as its
working directory. The child's env drops `GITHUB_STEP_SUMMARY`: CI sets it, and the test must not write into the job
summary. It checks `out/fast-times.md`: b's file is a row, a's is not, and the line names `@a/a#test (1)`. A child
`node` process is not host-only (no signal, no `launchctl`, no Electron), so it stays in this `repo` test file.

## Generators

Each drawn case is a few summaries and a few reports, built with `summaryOf` (extended with `directory` and `outputs`)
and the report shape FT2 uses.

- (m) A report one task writes, listed in one run, MISS. Kept.
- (h) The same, HIT. Left out.
- (f) Written by a HIT in an earlier run and a MISS in a later one (the `--force` case). Kept.
- (b) A MISS earlier, a HIT later. Left out.
- (t) Two writers with the same start, one HIT and one MISS. Left out.
- (d) A report no task writes, under a path like `tmp/next.json`. Kept.
- (p) A report no task writes whose files sit in a package whose own test task is a HIT. Kept.
- (n) Two packages' reports at the same output name, one HIT and one MISS. Each follows its own task.
- (o) A HIT task in the report's directory whose `outputs` do not hold the report (a `typecheck` task with `[]`, or
  `dist/**`), next to a MISS test task that does. Kept.
- (r) A report path given absolute under the root. Same outcome as relative.
- (s) Summaries listed in an order other than their tasks' starts.
- (u) An undecodable summary among readable ones. Counted unread; the readable ones still decide.
- (x) An undecodable report. No files, no throw; if replayed, its count is 0.

## Files

| File                                          | Change                                                                                                                                                                                                     | Product lines expected   |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| `.github/ci/fast-times.ts`                    | `Writers` schema, `LeftOut`, `Picked`, `pick`; `filesTable` takes `left` and writes the two lines; the entry calls `pick`; header comment says the table holds only measured files and names the local gap | about 70                 |
| `.github/ci/fast-times.repo.test.ts`          | FT2 and FT3 pass `left`; `summaryOf` gains `directory` and `outputs`; FT5 property with classes (m) to (x); FT6 example; tally in `afterAll`                                                               | 0 (about 180 test lines) |
| `.kalfa/quests/fast-times-cache-hits-PLAN.md` | this plan                                                                                                                                                                                                  | 0                        |

## Size

About 1.5 agent hours, two files.

1. `pick`, `LeftOut`, `Picked` and the new `filesTable` lines, with FT2, FT3 and FT5. Lands whole: the entry still
   compiles once it passes `pick`'s result, so the wiring goes in this slice too (three lines).
2. FT6, the entry's end-to-end check in a fixture folder.

## Words

No new glossary entry: today's CI has no `GLOSSARY.md`, and the words are turbo's own. In this file's comments and
table text, use:

- **replayed**: a task turbo's cache put back instead of running. _Avoid_: cached (the test task is always cached),
  skipped (it was not skipped, its outputs came back), stale.
- **measured this run**: times a run in this job produced. _Avoid_: fresh, live, real.

## Open questions

None for the owner. Settled in one line each:

- Leave out, not mark: see "How others do it" (85%).
- Key by report path, not package: proven by `@tea-fabrika/ci`'s test script, above (95%).
- A report no task writes counts as measured: it is the job's direct repo-project run; the local-only gap is named in
  a comment (80%; the doubt is a laptop user running the program over old reports, which is advice-only output).
- No workflow change is needed (95%).

## What this plan cannot tell us

- The real run summary's task fields were read from a dry run (`--dry=json`) of turbo 2.11.13, not from a `--summarize`
  file: CI's artifacts sit on a host this session could not reach. Both come from turbo's one task-summary type, so I
  expect `directory` and `outputs` in both (85%). The builder confirms with one local
  `turbo run test --filter=@kampus/vitest --summarize` and a look at `.turbo/runs/*.json` before writing FT5's fixture.
- Whether 2507 also wants the replayed tasks' old times (from `timeSaved`) in a column is for 2507 to say.

## Findings

None outside the ticket.
