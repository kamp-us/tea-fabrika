# Plan: ticket 3663, CI on GitHub's own parts

Ticket https://github.com/kamp-us/tea-fabrika/issues/3663. Spec https://github.com/kamp-us/tea-fabrika/issues/3649.
Detail https://github.com/kamp-us/tea-fabrika/issues/3613 (its "Answer" comment of 2026-12-15 is the owner's decision
and the contract). Research it rests on: `.kalfa/research/ci-scripts-standard-tools.md` at `0c935cd43` (on GitHub, not
on main). Version: today's tooling (`.github/`, root scripts, `scripts/`, `kalfa/ci`, `fabrikalfa/app`), plus comment
lines in `fabrika/` and one `fabrika/` exam script. Branch `fabrikalfa/ci-standard-3663`, read against main at
`22bb625`, which already holds 3662 (`54247f2`, pnpm check goes). Installed (lockfile): turbo 2.11.14, vitest 5.1.2,
pnpm 12.26.0; actionlint 1.7.12 and zizmor 1.33.1 as pinned in `check.yaml`.

**Doubt first (under 80%):** C4, `split.ts` weighs by task count, not by a made-up 60 seconds. 75%. The plain
alternative keeps `aim` in seconds and every uncached task at the old 60 s guess. Both give today's jobs exactly (E6);
mine says what it does. A no costs one rename back.

## The answer

- The full run (`scheduled.yaml`) loses its gate: GitHub's `concurrency` group at its default `queue: single`,
  `cancel-in-progress: false`, so one run goes and at most one waits. The cron goes daily. No `merge_group` trigger, so
  it stays after merge.
- `ci-required` keeps its job; `required.mjs` becomes one step whose `if:` reads `needs.*.result`.
- `check.yaml` loses `paths-ignore`, the `config` job and the `times` job. The sev freeze step moves, unchanged, into a
  small first job, `freeze`. Every number is written where it is used, with its reason beside it.
- Gone: `config.mjs`, `config-value.mjs`, `config.json` and their tests; `gate.mjs`; `required.mjs`; `times.mjs` and
  its Actions cache; `program.ts` and its fixtures; the docs-only classifier; `scripts/typecheck.ts` and
  `scripts/typecheck/`; `lint:twin` and `twin.ts`; `host.yaml`'s `e88-r6` job.
- `fabrikalfa/app/src/ConfigVariable.ts` stops importing `config-value.mjs` (no workflow reads `CI_CONFIG`; proof
  below); its boundary ledger row goes. A new decision says CI's numbers live in the workflows; 3173 and 2523 get a
  reworded line each.

Not touched (other lanes): `mutation.yaml`, `mutants.ts`, `mutants.test.ts`, `step-env.ts` (pull request
https://github.com/kamp-us/tea-fabrika/pull/3705); `scheduled.mjs`, `fast-times.ts` and its steps, the Vitest
reporter, `apt.sh`, the visual leg (https://github.com/kamp-us/tea-fabrika/issues/3664); `lint-pr`/`lint-queue` in
`package.json` and the `lint`/`whole-repo lint` steps (3661); `.oxlintrc.json` and pins (3660); `ratchet.ts` and its
step.

## How others do it

- **One waiting run.** GitHub: "`single` (default): At most one job or workflow run can be `pending` in the
  concurrency group. When a new job or workflow run is queued, any existing `pending` job or workflow run in the same
  group is canceled and replaced." `max` lets up to 100 wait, which `scheduled.yaml` sets today
  ([actions-group-concurrency.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/data/reusables/actions/actions-group-concurrency.md),
  read raw). So the criterion "two quick pushes stack at most one waiting run" is GitHub's default; the work is to
  delete `queue: max`.
- **One required check over many jobs.** GitHub's troubleshooting page: "The dependent job is skipped and may not
  block merging. Use `always()` with `needs` for required checks that depend on other jobs" (research, section 2).
  `needs.<job_id>.result` is one of `success`, `failure`, `cancelled`, `skipped`
  ([contexts.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/content/actions/reference/workflows-and-actions/contexts.md),
  line 779). The industry's packaged form is the `re-actors/alls-green` action; the owner picked the plain `if:`
  (3613), which needs no third-party action.
- **A step `if:` gets `success()` added** unless it names a status function
  ([expressions.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/content/actions/reference/workflows-and-actions/expressions.md),
  lines 322 and 377). So the judge step names `always()` itself (C2).
- **A step's `timeout-minutes` may read `env`; a job's may not** (contexts.md line 113 and 117). So `scheduled.yaml`
  writes its run limit once, as workflow `env`, read by the step and by the report (C5). `check.yaml`'s job limits are
  plain numbers.
- **Turborepo's root scripts** are `"test": "turbo run test"` and the like, and it recommends `turbo run` over the bare
  alias in `package.json` and CI
  ([running-tasks.mdx](https://github.com/vercel/turborepo/blob/v2.11.14/apps/docs/content/docs/crafting-your-repository/running-tasks.mdx),
  lines 27 to 41). Turbo runs a root script only when `turbo.json` names `//#<task>`; the root `turbo.json` has no
  `//#typecheck`, so `"typecheck": "turbo run typecheck"` does not call itself.
- **Path filters on a required workflow:** "Associated checks stay in a 'Pending' state and block merging. Avoid
  requiring workflows that can be skipped" (research, section on the docs-only classifier).

## The shape

### `check.yaml` after (sketch)

```yaml
on:
  push: { branches: [main] }
  pull_request:
    types: [opened, synchronize, reopened, ready_for_review, labeled, unlabeled]
  merge_group: { types: [checks_requested] }
# concurrency and permissions: unchanged

jobs:
  # The sev freeze (comment kept from today's config job, minus the config.mjs lines).
  freeze:
    runs-on: ubuntu-latest
    timeout-minutes: 5
    permissions: { contents: read, pull-requests: read }   # as today's config job
    steps:
      - name: frozen?                                       # byte for byte today's step
        if: ${{ vars.FREEZE == 'true' && github.event_name != 'push' && !contains(github.event.pull_request.labels.*.name, 'sev-fix') }}
        ...

  plan:
    needs: [freeze]
    timeout-minutes: 90
    # no `last times` cache step
    steps: ... split.ts --dry "$RUNNER_TEMP/dry.json" --most 8 --per-job 4 [--ignore-cache]

  tests:
    needs: [plan]
    timeout-minutes: 90
    # turbo step: timeout-minutes: 30, CONCURRENCY: 1, VITEST_MAX_WORKERS: 4
    # fast times step: timeout-minutes: 2; upload: retention-days: 90   (3664's steps, numbers only)

  checks:
    needs: [freeze]
    timeout-minutes: 90
    # typecheck: 30; whole-repo times: 60; fast times: 2; retention 90

  workflows: ...            # unchanged
  release:
    needs: [freeze]         # was [config]

  ci-required:
    needs: [freeze, plan, tests, checks, workflows, release]
    if: always()
    runs-on: ubuntu-latest
    timeout-minutes: 5
    steps:
      - name: a needed job did not pass
        if: ${{ always() && (contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled') || contains(needs.*.result, 'skipped')) }}
        run: exit 1
```

The numbers are today's defaults from `config-value.mjs`, unchanged; the reasons in its comments move beside them
(the #3370 measure for 1 task of 4 workers, the core count rule `tasks x workers <= 4`, the 8 jobs from 3552).

### `scheduled.yaml` after (sketch)

```yaml
on:
  push: { branches: [main] }
  schedule:
    - cron: "17 3 * * *" # daily, at minute 17: GitHub delays and drops runs queued on the hour
  workflow_dispatch:

# One run per ref at a time; a running one is never cut short; a newer push replaces the one waiting (GitHub's
# default queue). So two quick pushes leave one running and one waiting.
concurrency:
  group: scheduled-${{ github.ref }}
  cancel-in-progress: false

permissions:
  contents: read # `actions: read` was the gate's; the report job keeps its own map

env:
  TURBO_RUN_TIMEOUT_MINUTES: 90 # the test step's limit; the report reads the same variable (scheduled.mjs LIMIT)

jobs:
  tests: # no needs, no if
    timeout-minutes: 120
    # no `resolve CI config` step
    # turbo step: timeout-minutes: ${{ fromJSON(env.TURBO_RUN_TIMEOUT_MINUTES) }}, CONCURRENCY: 2,
    #   VITEST_MAX_WORKERS: ${{ matrix.shard != 'visual' && '2' || '' }}
  dead-exports: # no needs, no if
  report: # 3664's job; only these three lines change
    needs: [tests, dead-exports]
    if: always()
    # its step's own TURBO_RUN_TIMEOUT_MINUTES env line goes: the workflow env passes it
```

`scheduled.mjs` walks whatever `needs` holds and reads `TURBO_RUN_TIMEOUT_MINUTES` from the environment, so dropping
`gate` and `config` from `needs` and moving the variable to workflow `env` keeps the report working unchanged.

### `split.ts` after (sketch)

```ts
/** What one run may be told: the most test jobs, the uncached tasks a job aims for, and whether a hit weighs. */
export type Settings = { readonly most: number; readonly perJob: number; readonly ignoreCache: boolean };

/** One test job's work: the ids it passes to `turbo run`, and how many of them miss the cache. */
export type TestJob = { readonly job: number; readonly tasks: readonly string[]; readonly weight: number };

export type Split =
  | { readonly _tag: "split"; readonly jobs: readonly TestJob[] }
  | { readonly _tag: "refused"; readonly error: string };

export const split = (dry: unknown, settings: Settings): Split => ...
// weight(task) = honored cache HIT ? 0 : 1
// count = clamp(ceil(total weight / perJob), 1, min(most, units))
// matrix(jobs) = { include: [{ job, tasks: "a b c" }] }
//   node .github/ci/split.ts --dry <dry.json> --most <jobs> --per-job <tasks> [--ignore-cache]
```

Gone from `split.ts`: `Times`, `GUESS`, `median`, `guessed`, `notes`, the `--times` flag, and `seconds` in the matrix
(no workflow reads `matrix.seconds`). The summary table's middle column becomes "uncached tasks".

### `ConfigVariable.ts` after

```ts
import { Schema } from "effect";

export const target = {
  repository: Schema.Literal("kamp-us/tea-fabrika"),
  name: Schema.Literal("CI_CONFIG"),
};
export const Set = Schema.TaggedStruct("SetRepositoryVariable", {
  ...target,
  value: Schema.RedactedFromValue(Schema.String),
});

const encoder = new TextEncoder();
/** GitHub's own limit for one variable, 48 KiB, counted in UTF-8 bytes. */
export const valid = (value: string): boolean => encoder.encode(value).byteLength <= 48 * 1024;
```

`Ask.ts`'s 422 answer keeps its status; its `reason` becomes `too_large` (only `Ask.ts` names `invalid_ci_config`).

### The new decision

File: `.kalfa/decisions/0000-ci-numbers-live-in-the-workflow-that-uses-them.md`, renamed with `git mv` to
`<pull request number>-ci-numbers-live-in-the-workflow-that-uses-them.md` once the pull request is open (3699). It is
the only decision in the pull request, so the number cannot clash. Sketch:

```md
# CI's numbers live in the workflow that uses them

3173 chose a reviewed, versioned settings file over the `CI_CONFIG` repository variable. The file held `{}` and a
315-line reader with 781 lines of tests filled in 11 defaults; in 100 failed runs its step failed 0 times. We decided
that each CI number is written in the workflow step or job that uses it, with its reason in a comment beside it. The
workflow files are reviewed and versioned like the file was, and a change to them needs a person's yes (3625), so
3173's reason holds with no file and no reader.

## Considered Options

- Keep `config.json` and its reader: a custom check guarding a file of defaults, with no catch on record.
- Repository variables (`vars`): set by hand outside review, which 3173 refused.

## Consequences

- A number used in two places is written twice. The relations the reader checked (tasks times workers at most the
  runner's 4 cores; a step's limit under its job's) are comments beside the numbers; nothing checks them.
- CI's numbers are the one place a limit is not a setting read through `@kalfa/config`.
- `fabrikalfa`'s `CI_CONFIG` write no longer checks the value against CI's schema: nothing reads the variable.
```

Reworded lines, each with a pointer to the new decision and nothing else touched (the decisions kind's rule in
`pnpm kalfa records`): `3173` line 3 to 4 ("a reviewed, non-secret settings file in version control" gains "since
<new>, the workflow files themselves"), `2523` paragraph 3's "The exception to this rule is the reviewed, versioned CI
settings file" and its first Consequence ("Changes to the CI settings file are reviewed...").

## One value traced through

A pull request that changes one test file in `kalfa/git`, with `FREEZE` unset:

1. `freeze`: the `frozen?` step's `if:` is false, the step is skipped, the job ends `success` in seconds.
2. `plan`: turbo's affected dry run lists 3 script tasks that miss the cache (`@kalfa/git#test` and two dependents)
   and 20 hits. Weights 1, 1, 1, and 0 for each hit. `ceil(3 / 4) = 1`, so one job; the matrix is
   `{"include":[{"job":1,"tasks":"@kalfa/git#test ..."}]}`.
3. `tests 1` runs those ids; `checks`, `workflows`, `release` run beside it. No `times` job waits after them.
4. `ci-required`: `needs.*.result` is `[success, success, success, success, success, success]`. No `contains` is true,
   the step is skipped, the job ends `success`, the ruleset's one required check is green.
5. Planted red: `workflows` ends `failure`. The step's `if:` is true, `exit 1`, `ci-required` ends `failure`. With
   `if: false` on `workflows` instead, its result is `skipped`, and the same happens.

On main, three landings at 10:00, 10:05 and 10:07: run A starts at 10:00; run B waits from 10:05; at 10:07 GitHub
cancels B before it starts and C waits; when A ends, C starts on 10:07's commit. At no time do two runs wait.

## Calls (each mine to make; the note that settles it is named)

- **C1. The freeze gets its own first job, `freeze`.** The step stays byte for byte; `plan`, `checks` and `release`
  need it, as they needed `config`. A step copied into three jobs would let a frozen run start runners. The sev skill
  says "check.yaml's first job fails", still true. 90%.
- **C2. The judge step names `always()`.** GitHub adds `success()` to a step `if:` that names no status function;
  naming `always()` takes that question away. The job keeps `if: always()`. One `if:`, as 3613 says. 85% that the
  plain form would also work; this one cannot be wrong that way.
- **C3. The `times` job goes whole**, with the plan job's `last times` cache step. With `times.mjs` gone it merges
  nothing, and it only ever saved a cache for `split.ts`, which no longer reads one. Its `test-times-main-*` cache
  entries get no reader; GitHub evicts an entry nobody reads in 7 days, so nothing deletes them by hand. The fast-times
  uploads stay (3664's). 95%.
- **C4. `split.ts` weighs by count** (`--per-job 4`), see the doubt at the top. `4 = 240 / 60` keeps today's jobs:
  every uncached task weighed the same 60 s guess today (no times file ever held a real time, research section 3), so
  the jobs are identical (E6). 75%.
- **C5. `scheduled.yaml`'s run limit is one workflow `env` value**, read by the step and the report. A job limit
  cannot read `env`, so `check.yaml`'s are plain numbers. 85%.
- **C6. Daily cron at `17 3 * * *`** (03:17 UTC): minute 17 as today (GitHub delays and drops runs queued on the
  hour, its schedule docs), at night for Europe. The push trigger does the real work; the cron is a catch-up. 80%.
- **C7. The `CI_CONFIG` write grant stays; only its reader goes.** The ticket names the reader and the ledger row. The
  grant writes a variable nothing reads, so it is dead too, but deleting it touches the permission model and a Ledger
  stream with real entries: a ticket of its own (Findings). `valid` keeps GitHub's 48 KiB limit, which an existing law
  already holds. 80%.
- **C8. `.github/ci/vitest.config.ts` drops its `exclude` override.** It kept Vitest's own exclude only so
  `config.integration.test.ts` ran in the plain run; with that file gone the package has no integration law, and the
  base's exclude is right. The `forceRerunTriggers` stay (`apt.sh`, `scheduled.mjs`, the fixture JSON). 85%.
- **C9. The "pnpm typecheck" comments name the tool:** `turbo run typecheck`. The root script keeps the name
  `typecheck`, so `pnpm typecheck` still works and `.claude/settings.json`'s allow line stays. "the lead's one `pnpm
  typecheck`" becomes "`turbo run typecheck`". `.fabrika/fabrika.toml`'s check runs `pnpm exec turbo run typecheck`.
  85%.
- **C10. `layer-rules.json` loses the `kalfa-ci-docs-only` layer** (5 lines): it names the deleted file. The
  `.oxlintrc.json` block that names it stays, by the brief; it matches no file, and 3660 deletes folder blocks.
- **C11. The comment over the lint steps (`check.yaml` lines 235 to 238) and the header's lines 8 to 9** say which
  passes run where by pointing at the root `lint-pr` and `lint-queue` scripts, so they stay true before and after
  3661: "Which passes run is the root `package.json`'s: `lint-pr` on a pull request, `lint-queue` in the merge queue
  and on main. `lint:dead` and its ledger run after merge, in scheduled.yaml's `dead-exports` job: any code change
  reruns it whole, so it stays off the queue's path." The two steps themselves are not touched.
- **C12. The new decision sits in this code pull request.** 3699's "one decision per docs pull request" is there so
  numbers cannot clash; this pull request adds exactly one, so that holds.

## Proving the "real runs" criteria

Cloud sessions cannot start a workflow by hand or set a variable, but a push to the pull request starts a run, and the
runs and check-runs APIs are readable (tried: `gh api repos/kamp-us/tea-fabrika/actions/runs` and
`.../commits/<sha>/check-runs` both answer). Each probe is a throwaway commit on the pull request, reverted before the
queue. GitHub runners on this public repo cost $0; the estimate is runner minutes.

| Criterion                                   | Who and when                       | Method                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Cost                            |
| ------------------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------- |
| Planted failing job turns `ci-required` red | lane, before the queue             | Commit "t3663 probe: failing job": add `- run: exit 1` as the last step of `workflows`. Read the run's check-runs: `workflows` failure, `ci-required` failure. Revert.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | one PR run                      |
| Planted skipped job turns `ci-required` red | lane, before the queue             | Commit "t3663 probe: skipped job": `if: false` on `workflows`. Read: `workflows` skipped, `ci-required` failure. Revert. The final head's run shows `ci-required` success.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | one PR run                      |
| Two quick pushes stack at most one waiting  | lane, before the queue; lead after | Before: commit "t3663 probe: queue" adds `pull_request:` to `scheduled.yaml`'s `on`, a `probe` job (`if: github.event_name == 'pull_request'`, `run: sleep 300`), and `github.event_name != 'pull_request'` to the other three jobs' `if:`. The `concurrency` block is untouched. Push it, then two empty commits a minute apart. Read the runs: one `in_progress`, the middle one `cancelled` with no job started, the last `pending`, then it runs. Revert (the revert's push starts no full run). After: the lead reads main's `scheduled.yaml` runs for the first two days: every run that ended `cancelled` started no job, and no two runs' created-to-started windows overlap. | about 10 runner-minutes         |
| PR CI time within 10% of today              | lane, before the queue; lead after | Before: two draft probe pull requests, each changing one line of one Markdown file: one based on `main` (today's workflow), one based on this branch (the new one; `pull_request` runs for any base). Three runs each, one at a time (a push cancels the run before it). Compare the medians of run wall time (`updated_at - run_started_at`). Close both. After: the lead compares the median of the next 30 green `pull_request` runs with the baseline below.                                                                                                                                                                                                                      | 6 runs, about 15 runner-minutes |

Baseline, read today from the runs API: the last 60 green `pull_request` runs of `check.yaml` took a median of 2.1
minutes (p25 1.8, p75 2.7). The change removes the `config` job's checkout and Node start from the critical path and
the whole `times` job from the tail, and adds the `freeze` job, which checks out nothing. My guess is a few seconds
faster; the probe says.

## Laws

Every law is a test that exists today and changes, or an E row run once and shown in the pull request. The spec asks
for no new test code (3649, Testing Decisions); the YAML is proved by real runs (rows E2 to E4), since no stand-in runs
GitHub's expression engine or queue.

| Id  | Kind                                                                            | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Plant                                                                          |
| --- | ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------ |
| L1  | test, `.github/ci/split.test.ts` S1 to S3, S6, S7, S9                           | Kept in meaning, on the new signature `split(dry, settings)`: each script task in one job, a task with every script task it reaches, job count bounds, the id pattern refusal, an undecodable dry run refuses, order-free.                                                                                                                                                                                                                                                                                   | Today's plants, unchanged. (a) (c) (g)                                         |
| L2  | test, `split.test.ts` S4                                                        | The busiest job's `weight` is at most total weight / jobs plus the largest unit's weight.                                                                                                                                                                                                                                                                                                                                                                                                                    | Put every unit in job 1. (a) (g)                                               |
| L3  | test, `split.test.ts` S5                                                        | Job count is `clamp(ceil(total weight / perJob), 1, min(most, units))`; every task an honored hit gives 1.                                                                                                                                                                                                                                                                                                                                                                                                   | Count units instead of weight (`units.length / perJob`). (g) (c)               |
| L4  | test, `split.test.ts` S8 (replaces S7b and old S8)                              | Each job's `weight` is the number of its tasks that miss the cache, or of all its tasks when `ignoreCache`.                                                                                                                                                                                                                                                                                                                                                                                                  | Weigh an honored hit as 1; or weigh a task by its dependency count. (g) (c)    |
| L5  | test, `.github/ci/split.turbo.test.ts` W1                                       | Unchanged law on the real repo; the call becomes `split(real, { most: 1000, perJob: 1, ignoreCache: true })`.                                                                                                                                                                                                                                                                                                                                                                                                | Today's: make `test` depend on `typecheck` in `kalfa/program/turbo.json`.      |
| L6  | test, `fabrikalfa/app/src/RepositoryVariable.test.ts` V2 "invalid replacements" | Becomes: any text up to 48 KiB in UTF-8, JSON or not, reaches the write (200); one byte over is 422 before any key fetch or host call. The size law beside it stays as is.                                                                                                                                                                                                                                                                                                                                   | Put a `JSON.parse` check back in `valid`. (v) Or cap at 48,000 characters. (w) |
| L7  | integration, `grant.integration.test.ts` V8 scenario                            | Its "invalid" value becomes one over 48 KiB; the rest stays. Runs in the full run's integration leg; the builder runs it once by path on the cloud box.                                                                                                                                                                                                                                                                                                                                                      | Drop the size check from `valid`. (w)                                          |
| L8  | test, `kalfa/ci/src/Package.test.ts` P1                                         | The exports are exactly `.`, `./memory`, `./test`, `./github`, `./package.json`; the law's name and plant comment drop DocsOnly.                                                                                                                                                                                                                                                                                                                                                                             | Add `./DocsOnly` back to `kalfa/ci/package.json`'s exports.                    |
| L9  | type                                                                            | `tsc` over `.github/ci`, `fabrikalfa/app`, `scripts`, `kalfa/ci` passes with the deleted files gone (`turbo run typecheck --affected`).                                                                                                                                                                                                                                                                                                                                                                      | Leave one caller of `--times` or of `resolve` from `config-value.mjs`.         |
| E1  | run (CI `workflows` job)                                                        | actionlint and zizmor pass on every workflow.                                                                                                                                                                                                                                                                                                                                                                                                                                                                | Write `need.*.result` in the judge step: actionlint red.                       |
| E2  | run (PR probes)                                                                 | A failing job and a skipped job each turn `ci-required` red; the clean head is green.                                                                                                                                                                                                                                                                                                                                                                                                                        | The two probe commits above.                                                   |
| E3  | run (PR probe, then main)                                                       | At most one full run waits; a replaced one is `cancelled` before any job starts.                                                                                                                                                                                                                                                                                                                                                                                                                             | Put `queue: max` back in the probe commit: the middle run stays `pending`.     |
| E4  | run (probe pull requests)                                                       | PR CI median within 10% of the main-based probe's.                                                                                                                                                                                                                                                                                                                                                                                                                                                           | n/a (a measure).                                                               |
| E5  | run                                                                             | `pnpm typecheck --dry=json` lists a `typecheck` task for every package with the script and no `//#typecheck`; `pnpm typecheck` exits 0.                                                                                                                                                                                                                                                                                                                                                                      | Add `//#typecheck` to `turbo.json`: turbo refuses the call to itself.          |
| E6  | run                                                                             | On main's `turbo run test --dry=json`, `git show main:.github/ci/split.ts`'s matrix (no times file, `--aim 240`) and the new one's (`--per-job 4`) hold the same jobs and ids, with and without `--ignore-cache`.                                                                                                                                                                                                                                                                                            | Use `--per-job 3`: the job count differs.                                      |
| E7  | run                                                                             | `git grep -nE 'config\.mjs\|config-value\|ci/config\.json\|gate\.mjs\|required\.mjs\|times\.mjs\|test-times\|needs\.config\|GAP_MINUTES\|paths-ignore\|DocsOnly\|lint:twin\|twin\.ts\|scripts/typecheck\|pnpm typecheck\|e88-r6' -- ':!frozen' ':!.kalfa/quests' ':!.kalfa/research' ':!.kalfa/retro' ':!kalfa/ci/src/github/vectors'` prints only: `scheduled.mjs` lines 3 and 24 (3664), `.oxlintrc.json`'s DocsOnly block (3660), `.claude/settings.json`'s allow line, and the new decision's own words. | Leave any one row of the files table undone.                                   |
| E8  | run                                                                             | `pnpm install --frozen-lockfile`, `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --affected` pass.                                                                                                                                                                                                                                                                                                                                                                               | n/a.                                                                           |

## Generators

- **(a)** task graphs: today's `specs` in `split.test.ts`, 0 to 40 tasks of 1 to 8 packages, with or without a
  script, hit or miss, each depending only on earlier tasks. The `seconds` field goes.
- **(c)** settings: `most` 1 to 12, `perJob` 1 to 20, `ignoreCache` both ways.
- **(g)** flat graphs: today's `flat`, independent script tasks, some hits, so a split can open more jobs than it has
  tasks that weigh anything. The `seconds` field goes.
- **(v)** variable values up to 48 KiB in UTF-8: `fc.string` with full Unicode, plus today's list (`{`, `null`, `[]`,
  `{"unknown_1":1}`, `{"__proto__":1}`, `{"turbo_timeout_minutes":"90"}`), which passed the size check but failed the
  schema. Each passes every earlier check (the asker, the tag, the decode) and reaches `valid`.
- **(w)** values past the limit: 48 KiB plus 1 to 4 bytes, built from 1, 2 and 3 byte characters, so a character count
  and a byte count disagree.

Today's (b), the times files, goes with `times.mjs`.

## Files

| File                                                                                                                                                                                                                                                    | Change                                                                                                                                                                            | Product lines expected               |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| `.github/workflows/check.yaml`                                                                                                                                                                                                                          | `paths-ignore` and its comment gone; `config` job becomes `freeze`; `times` job and `last times` step gone; numbers written in; `ci-required` per sketch; header and C11 comments | about -110, +45                      |
| `.github/workflows/scheduled.yaml`                                                                                                                                                                                                                      | `gate` and `config` jobs gone; concurrency default; daily cron; workflow env; header comment and table rewritten; report's `needs`, `if`, one env line                            | about -95, +20                       |
| `.github/workflows/host.yaml`                                                                                                                                                                                                                           | `e88-r6` job, its `options` entry and header mention gone                                                                                                                         | -30                                  |
| `.github/ci/split.ts`                                                                                                                                                                                                                                   | count weights, no times (C4)                                                                                                                                                      | about -45, +10                       |
| `.github/ci/split.test.ts`, `split.turbo.test.ts`                                                                                                                                                                                                       | L1 to L5                                                                                                                                                                          | tests only                           |
| `.github/ci/vitest.config.ts`                                                                                                                                                                                                                           | C8                                                                                                                                                                                | -3                                   |
| `.github/ci/package.json`                                                                                                                                                                                                                               | drop `@kalfa/ci`, `esbuild`, `oxc-parser` (only `program.*` used the last two)                                                                                                    | -3                                   |
| `.github/ci/config-value.mjs`, `config.mjs`, `config.json`, `config.test.ts`, `config.integration.test.ts`, `gate.mjs`, `required.mjs`, `required.test.ts`, `times.mjs`, `times.test.ts`, `program.ts`, `program.test.ts`, `fixtures/same/` (6 files)   | delete                                                                                                                                                                            | about -3,970 with tests and fixtures |
| `kalfa/ci/src/DocsOnly.ts`, `DocsOnly.test.ts`, `DocsOnly.test-support.ts`                                                                                                                                                                              | delete                                                                                                                                                                            | -439                                 |
| `kalfa/ci/package.json`, `src/index.ts`, `src/Package.test.ts`, `README.md`; `kalfa/AGENTS.md` line 26; `layer-rules.json`                                                                                                                              | drop the two exports and the description sentence; the comment; L8; the README line and section; "its `DocsOnly` module imports nothing"; C10                                     | about -30                            |
| `scripts/typecheck.ts`, `scripts/typecheck/` (11 files), `typecheck.test.ts`, `typecheck.integration.test.ts`                                                                                                                                           | delete                                                                                                                                                                            | about -1,330                         |
| `scripts/package.json`, `scripts/tsconfig.json`, `pnpm-workspace.yaml` (lines 13 to 15)                                                                                                                                                                 | description, include list and its comment, workspace comment no longer say "the typecheck's port"; drop a dependency only if `git grep` finds no import left                      | about -8, +4                         |
| `package.json`                                                                                                                                                                                                                                          | `"typecheck": "turbo run typecheck"`; `lint:twin` line gone. Nothing else (3661 owns `lint-pr`, `lint-queue`; 3705 edits dependencies)                                            | -1                                   |
| `fabrika/apps/fabrika/src/exam/twin.ts`, `twin.integration.test.ts`                                                                                                                                                                                     | delete                                                                                                                                                                            | -1,239                               |
| 22 comment lines in 20 files under `fabrika/` and `kalfa/config/` (E7 lists them), root `tsconfig.json` line 2, `.kalfa/patterns/effect-errors-keep-their-cause.md` line 151, `.agents/skills/review/SKILL.md` line 71, `.fabrika/fabrika.toml` line 68 | C9                                                                                                                                                                                | about 26 changed                     |
| `fabrikalfa/app/src/ConfigVariable.ts`, `Ask.ts`                                                                                                                                                                                                        | C7: no import, size check only; reason `too_large`                                                                                                                                | -2, +2                               |
| `fabrikalfa/app/src/RepositoryVariable.test.ts`, `grant.integration.test.ts`                                                                                                                                                                            | L6, L7                                                                                                                                                                            | tests only                           |
| `boundary-ledger.json`                                                                                                                                                                                                                                  | the `ConfigVariable.ts` row goes                                                                                                                                                  | -9                                   |
| `.kalfa/runbooks/deploy-fabrikalfa.md` lines 78 to 82                                                                                                                                                                                                   | "CI config" says CI's numbers are in the workflows and no variable is read; the legacy recovery notes stay (the grant stays)                                                      | about 3 changed                      |
| `.kalfa/decisions/0000-ci-numbers-live-in-the-workflow-that-uses-them.md`, then renamed                                                                                                                                                                 | new                                                                                                                                                                               | about +25                            |
| `.kalfa/decisions/3173-...md`, `2523-...md`                                                                                                                                                                                                             | one reworded line and two reworded lines, each with a pointer                                                                                                                     | 3 changed                            |

Total: about -7,250 lines, +110. No glossary word is coined or retired: no glossary names the gate, the CI config, the
times file or the docs-only classifier (searched every `GLOSSARY*.md`).

Overlaps: 3705 also edits `.github/ci/package.json` and root `package.json` (other lines); on a conflict take both
sides and run `pnpm install`. If 3705 lands first, `step-env.ts` and `mutants.ts` are already gone; nothing here names
them.

## Size

About 3 agent hours to build, plus about 1 hour of probe runs and reading. One pull request; four commits, each green
alone:

1. **Dead code:** the docs-only classifier, `program.ts` and fixtures, `lint:twin` and `twin.ts`, `e88-r6`, the
   typecheck wrapper with the root script and C9's comments.
2. **Numbers in the workflows:** the `config` jobs and files, the `freeze` job, `ConfigVariable.ts` and its laws, the
   ledger row, the runbook, the new decision and the reworded lines.
3. **The full run:** the gate, the default queue, the daily cron, the workflow env, `report`'s three lines.
4. **The required check:** `ci-required`'s `if:`, `paths-ignore`, the `times` job and `times.mjs`, `split.ts` by
   count, C11's comments.

Then the probes (E2 to E4), each reverted, and the decision's rename once the number exists.

## What this cannot tell us

- Nothing was run while planning: no `node_modules` install, no probe. The `if:` form, `fromJSON(env.X)` in a step
  limit and the probe's queue reading are taken from GitHub's docs and the research, not tried.
- The CI time probe compares a one-line Markdown change; a pull request that changes code runs tests whose time this
  change does not touch, so the probe measures the workflow's own overhead, not a whole typical run.
- That `times.mjs` never held a real time is the research's inference. If it did, today's split differs from E6's
  baseline, and the post-merge median is the real check.
- Whether `pnpm`'s `tsc` concurrency group still holds one compiler at a time under `turbo run typecheck` on the
  laptop is not checked here; `AGENTS.md` already runs typecheck through turbo.
- Whether a `CI_CONFIG` variable exists in the repository's settings: the cloud proxy refuses the Actions variables
  path. It does not matter: no workflow reads `vars.CI_CONFIG` (only `vars.FREEZE`).

## Findings

- **Two rules for changing a decision disagree.** `.agents/skills/domain-modeling/ADR-FORMAT.md` ("When a decision
  changes") says write a new ADR and delete the old one. The decisions kind's prompt (`pnpm kalfa records`) says write
  a new one, reword the old one's changed lines with a pointer, and touch nothing else. This plan follows the prompt,
  as the ticket does.
- **The `CI_CONFIG` write grant writes a variable nothing reads.** `fabrikalfa/app/src/Ask.ts` lines 127 to 139,
  `Grant.ts` (`setRepositoryVariable`, `MayPutRepositoryVariable`), `RepositoryVariable.ts`, `Record.ts`
  (`variableStream`), `Model.ts` (`variable_writer`). No workflow reads `vars.CI_CONFIG`. Worth its own ticket; its
  Ledger stream has entries, so the ticket says what happens to them.
- **`.oxlintrc.json` lines 406 and 507 to 522** guard `kalfa/ci/src/DocsOnly.ts`, which this pull request deletes. The
  block matches nothing after; 3660's folder-block delete removes it.
- **`.github/ci/scheduled.mjs` lines 3 and 24** name `gate.mjs` and `required.mjs`, and
  `.github/ci/scheduled.test.ts` line 40 names the config job. 3664 deletes both files.
- **`.kalfa/guidelines/practice/rules-and-records.md` line 53** quotes `cron: "17 * * * *"` as an example of a change.
  An owner-approved page; it reads as history, but the value is no longer in the file.
- **`.github/actionlint.yaml`** ignores the `queue` key for `scheduled.yaml`; after this pull request only the report
  job's `scheduled-control` group still uses it. It goes with the report (3664).

## Unresolved questions

None for the owner. The owner's yes before queueing (3625, a CI-definition change) is the lead's step.
