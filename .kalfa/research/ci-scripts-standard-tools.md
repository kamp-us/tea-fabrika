---
summary: For each custom CI piece no closed ticket has decided (the full-run gate and red-main report, CI config and ci-required, the fast-times table, mutants.ts, the lists-only-shrink ratchet, scripts/typecheck.ts, apt.sh, the docs-only classifier, lead-quiet.yaml, program.ts and step-env.ts), what GitHub Actions, Vitest 5.1.2, Turborepo 2.11.14, StrykerJS 10.1.1, code-graph, oxlint and Playwright give out of the box, what they lack, and what real catch each script has on record in CI runs and red-main issues; every claim cited
---

# Standard tools for the jobs CI's own scripts do

Question (https://github.com/kamp-us/tea-fabrika/issues/3612, a child of the checks map,
https://github.com/kamp-us/tea-fabrika/issues/3442): for each custom CI piece below, what does the standard tool give
out of the box, on its newest stable release and set up the way its makers say, and what real catch would be missing
without our script?

Read on 2026-12-14 at `82469ce0c`. The map's standing rule is greenfield: delete first, set the standard tool up fresh,
add a custom piece back only after a missed real catch. So each lean below says what to delete, what to swap in, and
what would bring the piece back.

## The short answer

| Piece | Lines today | The standard tool | What the tool lacks | Real catch on record | Lean |
|---|---|---|---|---|---|
| Full-run gate (`gate.mjs`) | 310, plus 1,120 of tests | GitHub `concurrency` group, `cancel-in-progress: false` | "skip a head already tested", "once an hour at most" | none: it saves runner time, it finds nothing | delete, swap for the concurrency group |
| Red-main report (`scheduled.mjs`) | 661, plus 1,250 of tests and 4,923 of fixtures | the failed run on main, GitHub's failure notice, Vitest's own GitHub reporter | one issue per red main, the commit range, the failing test's name in the issue | 31 issues in 30 days; 12 name a test; 4 were ever cited; the newest is open 6 days with no reply | delete; comes back as a 15-line `gh issue create` step only if a red main goes unseen |
| CI config (`config.mjs`, `config-value.mjs`, `config.json`) | 288, plus 676 of tests | numbers written in the workflow, or `vars` | the two cross-checks between numbers | none in 100 sampled failed runs | delete |
| `ci-required` (`required.mjs`) | 76, plus 114 of tests | the same job, with one `if:` over `needs.*.result` | "a job missing from `needs` fails" | fails beside every red job, never alone | keep the job (GitHub's own advice), swap the script for the expression |
| Fast-times table (`fast-times.ts`) | 389, plus 956 of tests | Vitest's reporters, Turborepo's `--summarize` | a per-file seconds table with a slow flag | six tickets in one batch on 2026-11-30, none since | delete, turn Vitest's GitHub reporter back on |
| `mutants.ts` and the awk step | 186, plus 461 of tests; awk is 6 lines | Stryker's `--mutate` ranges and `--incremental` | picking changed lines; skipping a file with no mutant | two timed-out runs (ticket 2696); a speed fix, not a check | delete `mutants.ts`, keep the awk step |
| Lists-only-shrink ratchet (`ratchet.ts`) | 353, plus 551 of tests | code-graph's ledger, oxlint's bulk suppressions | refusing a list that grows by the tool's own accept command | 6 failed runs on 3 pull requests, each adding rows to the dead-code list | delete with the empty lists; the strongest add-back candidate |
| `scripts/typecheck.ts` | 450, plus 761 of tests | `turbo run typecheck` | the laptop wait for a stray compiler; the linked `node_modules` fix | none: a wrapper, and CI does not run it | delete |
| `apt.sh` | 197, plus 313 of tests | Playwright's container image; the runner image's own apt limits | nothing, if the container is used | three incidents in November; the fallback did not fire in 19 sampled runs since | swap for Playwright's container |
| Docs-only classifier (`DocsOnly.ts`) | 130, plus 288 of tests | Turborepo `--affected` with task `inputs`, `turbo query affected` | nothing we use | none possible: no caller | delete now |
| `lead-quiet.yaml` | 78 | none; it is built from GitHub's own parts already | not a check at all | one alarm issue, open 14 days with no reply | off the checks map; goes with the job that replaces it |
| `program.ts`, `step-env.ts` | 145 and 15, plus 471 of tests and 1,323 of fixtures | none for `program.ts`; plain `process.env` for `step-env.ts` | skipping tests on a comment-only change | none possible: `program.ts` has no caller | delete now |

## How to read this file

- **"Read from source"** means I read the maker's own doc file in its GitHub repository at the release tag, because
  this session could not reach the docs sites (see the last section). Each link goes to that file.
- **"Inferred"** marks a reading of mine, not a sentence in a document.
- **"Sampled"** means a count over part of the runs. The sample is named each time.
- **Versions.** Newest stable on npm on 2026-12-14 against the repo's pin (`pnpm-workspace.yaml`): Turborepo 2.11.14
  (same), Vitest 5.1.2 (same), StrykerJS 10.1.1 (same), `@demlik/code-graph` 0.17.0 (pinned 0.15.0), oxlint 1.98.0
  (pinned 1.96.0), Playwright pinned 1.64.1. GitHub Actions has no version: I read `github/docs` at `d145dba`.
- Line counts are `wc -l` over tracked files.

## 1. The full-run gate and the red-main report

### What it does today

`.github/workflows/scheduled.yaml` (236 lines) runs every test of every package on main: a push to main or an hourly
cron (`17 * * * *`) starts it.

- **The gate**, `.github/ci/gate.mjs` (310 lines, with a 1,120-line test). The first job. It reads this workflow's
  past runs and says start or skip: skip when main's head is already tested, skip when a full run started in the last
  60 minutes, start otherwise. A red head gets one more try.
- **The report**, `.github/ci/scheduled.mjs` (661 lines, with 1,250 lines of tests and 4,923 lines of saved run JSON
  in `.github/ci/fixtures/`). The last job. A red run opens one issue labeled `ci-scheduled`, or comments on the open
  one. A green run closes it. The issue names the commits since the last green run, the red legs, the failing tests
  from each package's Vitest JSON report, and tells a time-out from a failure.
- One reader outside CI: `.agents/skills/sev-commander/SKILL.md` line 21 says a sev1 is on while a `ci-scheduled`
  issue is open.

### What the standard tool gives

- **Triggers.** `push`, `schedule` and `workflow_dispatch` are plain GitHub events. The docs warn about the cron:
  "The `schedule` event can be delayed during periods of high loads of GitHub Actions workflow runs. High load times
  include the start of every hour. If the load is sufficiently high enough, some queued jobs may be dropped."
  ([schedule-delay.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/data/reusables/actions/schedule-delay.md))
- **One run at a time.** A `concurrency` group does it. "By default, any existing `pending` job or workflow in the
  same concurrency group will be canceled and the new queued job or workflow will take its place." So with
  `cancel-in-progress: false`, one run goes on and only the newest push waits behind it. `queue: max`, which
  `scheduled.yaml` sets today, lets "up to 100 jobs or workflow runs" wait instead
  ([actions-group-concurrency.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/data/reusables/actions/actions-group-concurrency.md)).
  Inferred: the default (one waiting run) is the gate's "do not pile up full runs" with no script. Each full run
  starts on the newest head when the last one ends.
- **Keeping main green before the merge.** The merge queue runs the required checks on each `merge_group` before it
  lands
  ([managing-a-merge-queue.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/content/repositories/configuring-branches-and-merges-in-your-repository/configuring-pull-request-merges/managing-a-merge-queue.md)).
  The tool's own way to never have a red main is to run the full tests there. Its cost: the integration leg alone runs
  into a 30-minute limit today, so every merge would wait that long.
- **Telling people.** GitHub sends a notice for a failed run to the person who started it, and "Notifications for
  scheduled workflows are sent to the user who initially created the workflow", or who last changed the cron line
  ([notifications-for-workflow-runs.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/content/actions/concepts/workflows-and-actions/notifications-for-workflow-runs.md)).
  The runs list answers "is main red" with no issue at all: the newest run of the workflow on main.
- **Naming the failing test.** Vitest's `github-actions` reporter is on by default on GitHub Actions. It writes an
  annotation for each test failure and a job summary
  ([reporters.md](https://github.com/vitest-dev/vitest/blob/v5.1.2/docs/guide/reporters.md), read from source). Our
  shared config turns it off: see piece 3.
- **Opening an issue.** No built-in feature opens an issue for a failed run. GitHub's own tutorial for issues from a
  workflow uses `gh issue create` in a step
  ([schedule-issue-creation.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/content/actions/tutorials/manage-your-work/schedule-issue-creation.md)).

### What the tool does not cover

- "Skip a head already tested" and "at most one full run an hour". Without the gate, full runs follow each other
  while main moves, and a cron tick on a quiet main runs everything again (`test:integration` and `test:visual` are
  `cache: false` in `turbo.json`). A daily cron, or none, avoids that.
- The second try for a red head.
- One issue per red main, the commit range since the last green run, and "timed out" told apart from "failed".

### Real catches on record

The gate finds nothing by design. It only decides when to run.

The report, from the tracker and the runs API:

- **31 red-main issues** from 2026-11-15 to 2026-12-08, with 143 comments by the workflow's bot.
- **12 of 31 name a failing test.** 7 of those 12 name the same test
  (`instance-one-file.integration.test.ts`, the p33 isolation law). 10 are time-outs with no test named. 9 say a leg
  failed and "No test report names a failure".
- **None of the 15 issues since 2026-11-28 names a test.** For 7 of them the failed step was the `turbo` test step of
  the integration or visual leg (read from the jobs API for runs 46788035952, 46809794086, 47398002044, 47435672787,
  47711003806, 47854376980 and 47965211277). Why the report named no test there: unknown, since I read no log. Those
  legs use the same shared Vitest config, which writes the JSON report.
- **4 of 31 are cited by any ticket or pull request** (1308, 1631, 2007, 2389). **3 of 31 carry a comment from a
  non-bot account.** The 14 issues since 2026-12-02 have neither.
- **The newest, https://github.com/kamp-us/tea-fabrika/issues/3562, has been open since 2026-12-08.** It holds ten
  red runs, all the integration leg at its 30-minute limit, and no reply.
- **The cron is not hourly in practice.** The cron line has been hourly since 2026-11-16. The runs API lists 66
  `schedule` runs of this workflow from 2026-11-17 to 2026-12-14, 1 to 4 a day, where an hourly cron is due about 670
  times. An earlier note measured the same thing
  ([pipeline-liveness-and-after-merge.md](./pipeline-liveness-and-after-merge.md), section 2.2). The push trigger does
  the real work.

### Lean

- **Gate: delete.** Swap for the `concurrency` group at its default and a daily cron. Why: GitHub's default already
  keeps one run going and one waiting. Cost: a few more full runs on busy days, and no second try for a red head.
  85% sure.
- **Report: delete.** Red main is the failed run; the sev skill can read the newest run of the workflow in place of a
  label. Why: the issues are not being answered, and for a month they have not named a test. Cost: no commit range and
  no single place that says "main is red". It comes back, as a short `gh issue create` step and not as 661 lines, only
  if a red main goes unseen for a day after the swap. 65% sure, because nobody has tried living on GitHub's notice
  alone here.

## 2. CI config and `ci-required`

### What it does today

- **Config:** `.github/ci/config.mjs` (102 lines), `config-value.mjs` (185) and `config.json` (1 line, `{}` today),
  with 676 lines of tests. A `config` job in `check.yaml` and in `scheduled.yaml` reads the file, fills in 11 default
  numbers (time limits, worker counts, how many test jobs), refuses an unknown key, checks four relations between the
  numbers, and hands each number to the other jobs as a job output.
- **`ci-required`:** `.github/ci/required.mjs` (76 lines, with a 114-line test). The last job of `check.yaml`,
  `if: always()`, needs all seven other jobs, and fails unless each ended `success`. Main's ruleset requires this one
  check.

### What the standard tool gives

- **Numbers.** A workflow can hold the number where it is used. A job's `timeout-minutes` may also read the `vars`
  and `needs` contexts, and a step's may read `env` too
  ([contexts.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/content/actions/reference/workflows-and-actions/contexts.md),
  the context availability table). So a time limit needs no job of its own. A number in the YAML is reviewed in a pull
  request like `config.json` is. A repository variable is not.
- **One required check.** GitHub's troubleshooting page lists the trap and the fix: "A job depends on a failed job:
  The dependent job is skipped and may not block merging. Use `always()` with `needs` for required checks that depend
  on other jobs."
  ([troubleshooting-required-status-checks.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/content/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks.md))
  So an always-run job that reads `needs` is GitHub's own advice, not our invention. Inferred: the verdict fits one
  `if:` with the documented `contains` function and `needs.*.result`. The docs show the parts, not a finished example.
- **A ruleset that requires each job by name** is the other way. It does not fit `check.yaml`: "Required status
  checks do not take workflow, matrix, or event trigger types into account"
  ([troubleshooting-rules.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/content/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/troubleshooting-rules.md)),
  and the test jobs are a matrix the plan job sizes per run (`tests 1` to `tests 8`). Inferred: a required name that
  a run does not produce waits forever.

### What the tool does not cover

- The four relations, such as "tasks at once times workers is at most 4 cores" and "a step's limit is under its
  job's".
- The refusal of an unknown key.
- `required.mjs`'s check that a job is still listed in `needs`.

### Real catches on record

- `config.json` changed five times from 2026-12-02 to 2026-12-08, each time one or two time limits, and is `{}` again.
- In a sample of 100 failed `check.yaml` runs (2026-11-30 to 2026-12-08), the config step failed 0 times.
- The piece came from a sev0 retro: a JSON value set by hand in a repository variable could have failed every run
  (https://github.com/kamp-us/tea-fabrika/issues/2530). The risk was the hand-set value. Numbers in the YAML have no
  such value.
- `ci-required` failed in 100 of the 100 sampled failed runs, each time beside the job that really failed. I found no
  run where it alone caught something. Whether it ever stopped a skipped job from passing: unknown.
- One caller outside CI: `fabrikalfa/app/src/ConfigVariable.ts` imports `config-value.mjs` (a row in
  `boundary-ledger.json`).

### Lean

- **Config: delete.** Write the numbers in the workflows. Why: every value is the default today, and the checks guard
  a file that would no longer exist. Cost: a number used by two jobs is written twice, and the one app import goes.
  90% sure.
- **`ci-required`: keep the job, swap the script for one `if:`.** Why: the job is GitHub's documented shape for this
  workflow, and the script is 76 lines for one expression. Cost: the "missing from `needs`" check goes. 85% sure. The
  expression itself is not tried.

## 3. The fast-times table

### What it does today

`.github/ci/fast-times.ts` (389 lines, with a 956-line repo test). After the tests, it writes two tables to the job
summary and an artifact: each turbo task's seconds and cache hit or miss, from turbo's run summary, and each plain test
file's seconds from the Vitest JSON reports, with files over 30 seconds flagged. Advice only: it always exits 0.

One thing leans on it: the test split's `times.mjs` reads the turbo run summaries that `fast-times.ts` copies into its
upload folder.

### What the standard tool gives

- **Vitest 5.1.2** ([reporters.md](https://github.com/vitest-dev/vitest/blob/v5.1.2/docs/guide/reporters.md), read from
  source). The default reporter prints each file with its time. The `github-actions` reporter "is added when
  `process.env.GITHUB_ACTIONS === 'true'`", writes failure annotations, and "automatically generates a Job Summary"
  with "test file and test case statistics" and flaky tests. The JSON and JUnit reports hold each test's duration.
  `slowTestThreshold` (default 300 ms) marks a slow test in the output.
- **We turn part of that off.** `kalfa/quality/src/vitest/Base.ts` line 48 sets `reporters: ["default", "json"]`, and
  Vitest's docs say "If you configure your own reporters, the configured list replaces the default list." So Vitest's
  own annotations and job summary do not run in our CI today.
- **Turborepo 2.11.14.** `--summarize` "Generates a JSON file in `.turbo/runs`" with "Executed tasks (including their
  timings and hashes)". The docs add: "While there is not a Turborepo-native Run Summaries UI viewer, there are
  several community-built tools", and name `turborepo-summary-action`, which appends the summary to the job summary
  ([run.mdx](https://github.com/vercel/turborepo/blob/v2.11.14/apps/docs/content/docs/reference/run.mdx), read from
  source). I did not read that action's code.

### What the tool does not cover

- A table of test files by seconds across packages, with a flag over a bar. Vitest's job summary holds counts and
  flaky tests, no times (its source,
  [github-actions.ts](https://github.com/vitest-dev/vitest/blob/v5.1.2/packages/vitest/src/node/reporters/github-actions.ts)).
- Leaving out a report that turbo's cache replayed from an older run.

### Real catches on record

- Six tickets filed on 2026-11-30, one per package, for 13 test files over the 30 s bar (2810 to 2815; five closed,
  https://github.com/kamp-us/tea-fabrika/issues/2812 open). They came from one read of 335 runs, recorded in the
  file's own `MEASURED` block.
- No later ticket cites the table. A search finds no pull request with the `fast-times` label today.
- Whether anyone reads the table in a job summary: unknown.

### Lean

**Delete.** Put `github-actions` back in the reporters list, keep `--summarize`, and upload `.turbo/runs` with a plain
artifact step so the split's times still have their input. Why: the one real use was a one-time measure, and the
times are in the reports anyway. Cost: no slow-file flag in the summary. It comes back only if slow-file tickets are
wanted on a rhythm. 80% sure.

## 4. `mutants.ts` and the awk step

### What it does today

`.github/workflows/mutation.yaml` (87 lines) runs Stryker on the lines a pull request changes. It never blocks a merge.

- An inline step (git diff and a 6-line awk) turns each changed hunk into a Stryker range, `file:first-last`.
- `.github/ci/mutants.ts` (186 lines, with 461 lines of tests, and `step-env.ts`) asks Stryker's own instrumenter which
  of those files get a mutant in the changed lines, and drops the files that get none.

### What the standard tool gives

StrykerJS 10.1.1, read from source:

- **Ranges.** "It is possible to specify exactly which code blocks to mutate by means of a _mutation range_", for
  example `"src/app.js:1-11"`
  ([configuration.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/configuration.md), `mutate`).
- **Incremental mode.** `--incremental` keeps the last result in `reports/stryker-incremental.json` and reruns only
  mutants whose code or tests changed
  ([incremental.md](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/docs/incremental.md)). The workflow
  uses it as documented.

### What the tool does not cover

- **Picking the changed lines.** StrykerJS has no "since" or diff option. `configuration.md` lists none. Something has
  to turn a diff into ranges.
- **Skipping a file with no mutant.** "The dry run remains required" (`incremental.md`), and the core runs prepare,
  instrument, dry run and mutation test in a fixed order with no early exit for zero mutants
  ([stryker.ts](https://github.com/stryker-mutator/stryker-js/blob/v10.1.1/packages/core/src/stryker.ts)). So the
  header of `mutants.ts` is right on the newest release.

### Real catches on record

- `mutants.ts` is a speed fix, not a check. Its reason is
  https://github.com/kamp-us/tea-fabrika/issues/2696: a one-line doc comment in a widely imported file cost a 13-minute
  dry run for 0 mutants, and two runs timed out at Stryker's 5-minute default.
- Since then `stryker.config.json` sets `dryRunTimeoutMinutes: 60`, so that case would be slow, not red.
- The workflow has 2,173 runs: 1,420 passed, 105 failed, 644 were canceled by a newer push. I did not read why the 105
  failed, or whether a mutation score ever changed a pull request.

### Lean

**Delete `mutants.ts` and `step-env.ts`; keep the awk step.** Why: the awk step is plain git and awk in a workflow,
and no tool does its job. `mutants.ts` saves minutes on a check that blocks nothing. Cost: a comment-only change to a
shared file runs a long dry run for no mutants. It comes back only if those dry runs are measured to eat real runner
time, or goes upstream as a Stryker option. 70% sure.

## 5. The lists-only-shrink ratchet and its ledgers

A ratchet here is a check that lets a list of known findings only get shorter. A ledger is such a list.

### What it does today

`fabrika/apps/fabrika/src/exam/ratchet.ts` (353 lines, with 551 lines of tests) runs as a step of `check.yaml`. It
compares each list at the base and at the head and fails when a row was added.

Its list of lists is stale:

| List in `ratchet.ts` | Today |
|---|---|
| `next-ledger.json` | deleted |
| `agents-ledger.json` | deleted |
| `unreachable-ledger.json` | 0 entries |
| the `exclude` list in `.agents/tsconfig.json` | the file has no `exclude` key |

So it guards zero rows today. The one ledger with rows, `boundary-ledger.json` (2 entries), is not on its list, and
neither is `compiler-ledger.json` (empty).

### What the standard tool gives

- **code-graph 0.15.0** (its own `--help`, from the installed package). `--unreachable --ci` "gates them against
  unreachable-ledger.json at the repo root": it "fails on a finding ... the ledger does not name, and prunes this
  scope's entries whose finding is gone". `--boundaries --ci` does the same with `boundary-ledger.json`. A row is added
  only by a command of its own, `--accept-dead` or `--accept-crossings`, "each carrying --reason" (required).
- **oxlint.** Bulk suppressions shipped in 1.64.0
  ([CHANGELOG.md](https://github.com/oxc-project/oxc/blob/main/apps/oxlint/CHANGELOG.md), "linter: Bulk suppression
  (#19328)"). I tried it on the installed 1.96.0 in a scratch folder: `--suppress-all` writes
  `oxlint-suppressions.json` with a count per file and rule; a new violation over the count exits 1 ("There are new
  violations not covered by the suppressions file"); a fixed one exits 1 too, until `--prune-suppressions` ("There are
  suppressions that do not occur anymore"). The two flags are missing from `--help` on 1.96.0.
- So both tools already hold a list that fails on new findings and must shrink as findings go.

### What the tool does not cover

Refusing growth. Each tool's own accept command adds rows on purpose. GitHub's "Restrict file paths" rule could lock a
file, but push rulesets work only on "a private or internal repository"
([push-rulesets-overview.md](https://github.com/github/docs/blob/d145dbacd4b868868cfe6c3b0729d9c70df0609a/data/reusables/repositories/push-rulesets-overview.md)),
and this repo is public.

### Real catches on record

In the sample of 100 failed `check.yaml` runs (2026-11-30 to 2026-12-08), the step failed **6 times, on 3 pull request
branches**. Each time the annotation says rows were added to `unreachable-ledger.json`, of kind `unused-export` or
`only-called-from-tests` (runs 47399086221, 47401399246, 47401885503, 47402665538, 47759130539 and 47825244222). The
list has 0 entries today, so each of those was fixed in code or dropped. This is the only piece on this ticket with a
catch of its own in the sample.

### Lean

**Delete the ratchet together with the empty ledgers.** Why: it guards no rows today, and with no ledger file a new
one shows as a new file in a pull request. Cost: nothing stops an agent from running the accept command and landing
the list. It is the strongest add-back candidate here: it has a real catch on record, and no standard tool does it. It
comes back the first time a ledger gains a row in a merged pull request, and then it should read which ledgers exist,
not a hand-kept list. 60% sure of "delete first", 85% sure it returns if ledgers return.

## 6. `scripts/typecheck.ts`

### What it does today

`pnpm typecheck` runs `scripts/typecheck.ts` and `scripts/typecheck/` (450 lines in 8 files, with 761 lines of tests
and test stand-ins). It waits on the laptop for any `tsgo` started outside pnpm, replaces a linked `node_modules` with
an offline install, runs the Effect patch of the compiler, then `pnpm -r typecheck --incremental`.

CI does not run it. `check.yaml` runs `pnpm exec turbo run typecheck --affected`, and `AGENTS.md` lists that command.
`.fabrika/fabrika.toml` line 45 still runs `pnpm typecheck`, and 23 comments in 21 files under `fabrika/` and `kalfa/`
still name `pnpm typecheck` as the command that reads their type tests.

### What the standard tool gives

- **Turborepo's TypeScript guide** says to give each package a `tsc --noEmit` script and one turbo task that hangs on
  a Transit Node
  ([typescript.mdx](https://github.com/vercel/turborepo/blob/v2.11.14/apps/docs/content/docs/guides/tools/typescript.mdx),
  read from source). The root `turbo.json` already has exactly that: `typecheck` depends on `transit`.
- **The patch** runs on every install already: the root `prepare` script is `effect-tsgo patch --typescript`.
- **One compiler at a time** is held by pnpm's `tsc` concurrency group, by the comment in `pnpm-workspace.yaml`
  (measured there on 2026-11-30). I did not check pnpm's docs for it.

### What the tool does not cover

- The wait for a compiler that pnpm did not start, such as a tool's own `tsgo`.
- Swapping a linked `node_modules` for a real install. `AGENTS.md` already tells a new worktree to install.

### Real catches on record

None. It finds no bug that `turbo run typecheck` misses: both run each package's same `typecheck` script. Its reasons
were laptop freezes with two compilers at once (ticket 1074, by its test's header).

### Lean

**Delete.** Point the root script at `turbo run typecheck`. Why: CI and `AGENTS.md` already use turbo, so two paths
exist for one job. Cost: 23 comments and one pipeline line to fix, and no wait for a stray compiler on the
laptop. It comes back only if the laptop freezes again with pnpm's group in place. 85% sure.

## 7. `apt.sh`

### What it does today

`.github/ci/apt.sh` (197 lines, with a 313-line test). One caller: the visual leg of `scheduled.yaml` runs
`apt.sh update` before `playwright install --with-deps chromium`. It gives each `apt-get` a time limit, and on failure
drops the top mirror, adds three mirrors outside Canonical, and can write a stock sources file when the image has
none.

### What the standard tool gives

- **Playwright's container.** The docs give two ways to get browsers in CI. One is `npx playwright install
  --with-deps`. The other is to run the job in Playwright's image, `container: image:
  mcr.microsoft.com/playwright:v<version>-noble`, "useful to not pollute the host environment with dependencies and to
  have a consistent environment for e.g. screenshots/visual regression testing"
  ([ci.md](https://github.com/microsoft/playwright/blob/v1.64.1/docs/src/ci.md), read from source). The image holds
  the browsers and their system packages ([docker.md](https://github.com/microsoft/playwright/blob/v1.64.1/docs/src/docker.md)).
  So the job makes no apt call at all.
- **The runner image fixed the slow failover.** Its build script now sets `Acquire::Retries "1"` and 15-second
  timeouts "so a stalled mirror fails over in seconds instead of minutes", and cites runner-images issue 14594, the
  same issue `apt.sh` cites for the 32-minute update
  ([configure-apt.sh](https://github.com/actions/runner-images/blob/main/images/ubuntu/scripts/build/configure-apt.sh),
  read on 2026-12-14). I did not find which image build first shipped it.

### What the tool does not cover

With the plain runner image: all of the image's mirrors down at once, and an image with no Ubuntu source. With the
container: nothing, since there is no apt step. The container has costs of its own: its image is Ubuntu noble, and
`apt.sh`'s header shows our runner on Ubuntu 26.04, so screenshots may shift and need new baselines; and each run pulls
the image.

### Real catches on record

- Its header records three incidents: a 32-minute `update` on pull request 696, all three mirrors dark on 2026-11-11,
  and scheduled run 43676389337, where the image had no Ubuntu source.
- Since then: in 19 visual legs sampled from 2026-11-29 to 2026-12-14, the chromium step passed 19 times and no
  `apt.sh` warning shows in the job annotations. The fallback did not fire.
- The four red-main issues that name the visual leg (3172, 3276, 3441, 3548) all failed in the `turbo` step, not the
  chromium step.

### Lean

**Swap for Playwright's container on the visual leg, and delete `apt.sh`.** Why: it is the maker's documented setup
and it removes the apt call the script guards. Cost: one try to see the visual tests pass in the container, perhaps
new screenshot baselines. If the container does not fit, use the plain documented `install --with-deps` and take a
red visual leg on a mirror outage; `apt.sh` comes back only if that happens twice. 75% sure.

## 8. The docs-only classifier in `@kalfa/ci`

### What it does today

`kalfa/ci/src/DocsOnly.ts` (130 lines, with 288 lines of tests and test data) says whether a path is code, agent
instructions or docs, so that "CI skips its heavy jobs" on a docs-only change.

**Nothing calls it.** `git grep` finds `DocsOnly` only inside `kalfa/ci`, in rule files and in READMEs.
`.github/ci/package.json` depends on `@kalfa/ci`, and no file there imports it. Its two callers (`changes.mjs` and the
lead's `Arm.ts`) are deleted.

### What the standard tool gives

- **Turborepo.** `--affected` filters to what changed, and with `futureFlags.affectedUsingTaskInputs` (already on in
  `turbo.json`) it works per task: "In this example, if only `README.md` changed in a package, `build` would not run
  because it excludes `README.md` from its inputs", with `"inputs": ["$TURBO_DEFAULT$", "!README.md"]`
  ([configuration.mdx](https://github.com/vercel/turborepo/blob/v2.11.14/apps/docs/content/docs/reference/configuration.mdx)).
  `turbo query affected` lets a job "skip lengthy container preparation steps like dependency installation"
  ([constructing-ci.mdx](https://github.com/vercel/turborepo/blob/v2.11.14/apps/docs/content/docs/crafting-your-repository/constructing-ci.mdx)).
  Both read from source.
- **GitHub `paths` filters** are the wrong tool for a required workflow. "A workflow is skipped by path filtering ...
  Associated checks stay in a 'Pending' state and block merging. Avoid requiring workflows that can be skipped."
  (the troubleshooting page above). `check.yaml` has such a filter today (`paths-ignore: .kalfa/quests/*.md`) on the
  workflow that holds the required check.

### What the tool does not cover

The three-way split by who reads a Markdown file. In turbo that knowledge sits in each task's `inputs`. No package
`turbo.json` leaves Markdown out today, so a README edit reruns its package's tests.

### Real catches on record

None possible: it has no caller.

### Lean

**Delete now**, with the unused `@kalfa/ci` dependency in `.github/ci/package.json`. Why: dead code. Cost: none. 95%
sure. A separate small win, not part of this delete: add `!**/*.md` to the `inputs` of packages whose tests read no
Markdown.

## 9. `lead-quiet.yaml`

### What it does today

`.github/workflows/lead-quiet.yaml` (78 lines, no script file). An hourly cron reads the newest comment on the cloud
lead log (https://github.com/kamp-us/tea-fabrika/issues/2411). When it is older than a limit (2 hours unless a
repository variable says otherwise), it opens one issue labeled `lead-quiet` that mentions the log's author. It opens
no second issue while one is open.

### Is it a check, and does a standard tool do it?

**It is no check.** It tests no code. It is an alarm that a helper went silent.

It is already built from GitHub's own parts alone: `schedule`, a `concurrency` group, `vars`, `gh api` and
`gh issue create`, the shape of GitHub's own tutorial (linked in piece 1). GitHub has no feature for "this issue got
no comment for N hours". The nearest first-party piece, `actions/stale`, counts idle time in days
(`days-before-stale`) and labels or closes; it does not page
([README.md](https://github.com/actions/stale/blob/main/README.md)). Outside GitHub, the tools for this job are
heartbeat monitors, covered in [pipeline-liveness-and-after-merge.md](./pipeline-liveness-and-after-merge.md).

### Real catches on record

- The runs API lists 29 runs since 2026-11-30, 27 by the cron, where an hourly cron is due about 350 times. So the
  alarm looks about twice a day, not hourly.
- Two issues ever. 2689 came from a hand run and closed in two minutes.
  https://github.com/kamp-us/tea-fabrika/issues/2855 opened on 2026-11-30 and is still open, with no comment. While it
  is open the workflow opens nothing more, so it has been silent for 14 days.

### Lean

**Take it off the checks map.** It is not a check and has no custom tooling to swap. Its own header says the pull
request for fabrikalfa's carry messages job deletes it. Deleting it sooner loses little: its one alarm has sat
unanswered for two weeks. 70% sure.

## 10. `program.ts` and `step-env.ts`

### What they do today

- `.github/ci/program.ts` (145 lines, with a 471-line test and 1,323 lines of fixtures in
  `.github/ci/fixtures/same/`). It parses a changed file at the base and at the head and says whether only comments
  changed, so a comment-only change could run fewer tests. **Nothing calls it** but its own test. Its header still
  names `changes.mjs`, which is deleted.
- `.github/ci/step-env.ts` (15 lines). It reads a step's environment through Effect's Config. One caller:
  `mutants.ts`.

### What the standard tool gives

- For `program.ts`: nothing. Turborepo hashes file contents, so a comment edit is a change like any other. No tool
  read for this ticket skips tests for a comment-only change.
- For `step-env.ts`: `process.env` and the `GITHUB_OUTPUT` and `GITHUB_STEP_SUMMARY` files that every step gets.

### Real catches on record

None possible for `program.ts`: it runs nowhere. `step-env.ts` is a helper, not a check.

### Lean

**Delete both now**, with the six fixture files. `step-env.ts` goes with `mutants.ts` (piece 4). Why: dead code and a
one-caller helper. Cost: none. 95% sure. Skipping tests on comment-only changes comes back only if someone measures
that such changes cost real CI time.

## What the ticket's list got wrong or left out

- **Line counts moved.** The full-run row is 9,823 lines today, and 1,323 of its fixture lines belong to `program.ts`,
  not to the full run. The config and `ci-required` row is 1,154 lines. `scheduled.yaml` is 236 lines and `check.yaml`
  387.
- **Two pieces are dead code:** `program.ts` and the docs-only classifier have no caller.
- **The ratchet's lists are mostly gone:** two files deleted, one empty, one key removed.
- **Pieces in `.github/ci` that the ticket does not list**, all newer than the inventory refresh: `split.ts` (238
  lines) and `times.mjs` (145), which split the tests over parallel jobs by last run's times (pull request
  https://github.com/kamp-us/tea-fabrika/pull/3556), and `folders.ts` (149), which checks that globs in rule files
  still match a folder. With their tests they are 2,078 lines. Not studied here. Vitest's own way to split a run over
  machines is `--shard` with the blob reporter
  ([improving-performance.md](https://github.com/vitest-dev/vitest/blob/v5.1.2/docs/guide/improving-performance.md));
  Turborepo has no task split of its own that I found.
- **The sev freeze step** in `check.yaml`'s config job (about 15 lines of inline shell) is also not on the list.
- **Two pins are behind:** code-graph 0.15.0 against 0.17.0, oxlint 1.96.0 against 1.98.0.

## What this cannot tell us

- **The docs sites were blocked.** This session could not reach `docs.github.com`, `vitest.dev`, `turborepo.dev`,
  `stryker-mutator.io`, `oxc.rs` or `playwright.dev`. I read each maker's doc files from its GitHub repository at the
  release tag. That is the same text, but a page built from several files may read differently.
- **Upstream issues were not read.** GitHub issue pages of other repositories did not load, so the runner-images
  issues that `apt.sh` cites (14594, 15296, 15297) and code-graph's 0.16 and 0.17 release notes are unread. The
  installed code-graph ships a README and `--help` only; its `docs/` folder was not at hand.
- **No run log was read.** Counts come from the runs, jobs and annotations APIs: which step failed, not why.
- **The samples are small.** 100 failed `check.yaml` runs from nine days, of 1,024 failed and 11,655 total. 19 visual
  legs. A catch outside the sample is missed, and "0 times" means "0 in the sample".
- **Cited-by counts miss quiet fixes.** A red-main issue fixed by a pull request that does not link it counts as
  uncited. Agents may post under a person's account, so "non-bot account" does not mean a person read it.
- **Nothing was tried.** The `needs.*.result` expression, the visual tests in Playwright's container, Vitest's GitHub
  reporter beside our JSON report, and a full run with no gate are all untested here. The runner minutes a gate-less
  full run would add are not measured.
- **Whether GitHub's failure notice reaches anyone** depends on who last edited the cron line and on that account's
  settings. I did not check either.
- **pnpm's concurrency group** is taken from the repo's own comment, not from pnpm's docs.
- **Whether the mutation job, the full run or the alarm should exist at all** is a different question. This file
  only compares each script with the tool that could do its job.
