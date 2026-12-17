Approved by the lead agent, builds decision 2523

# Plan: ticket 2504, monorepo M8: delete the custom test selection; turbo `--affected` drives CI

Today's CI tooling (the CI scripts, the workflows and the root Vitest config). Nothing in `next/` changes, beyond one
stale comment in `next/apps/fabrika/vitest.config.ts`. This is a plan of record: most of the work is already built on
branch `fabrikalfa/monorepo-m8` (pull request https://github.com/kamp-us/tea-fabrika/pull/2572, draft). Every path,
count and line below was read at head `52171a6` against `origin/main` `e0550c5` (main with M4,
https://github.com/kamp-us/tea-fabrika/pull/2569). No earlier M step had a plan here, and the chain's design doc
(https://github.com/kamp-us/tea-fabrika/pull/2493) is closed as stale, so this plan does not lean on it.

```yaml
# check.yaml after M8: three jobs, no number written out, no step that cancels the run.
jobs:
  config: # node .github/ci/config.mjs: CI_CONFIG resolved against its defaults, one output per key
  turbo: # needs [config]; every timeout and count is needs.config.outputs.<key>
    steps: # checkout, install, cache, `turbo run test --affected`, `turbo run lint typecheck --affected`,
      # M4's `turbo run check` (uncached whole-repo tests), cache save, `pnpm lint`, ledgers, ratchet,
      # the fast-times label's whole-repo measure and tables
  ci-required: # needs [config, turbo], if: always(); required.mjs passes only when both ended `success`
```

## Doubts first

The lead weighs these before signing. Each lean is taken.

1. **R4 lets a 0 or a 1 through, so a planted `timeout-minutes: 1` passes (lean 75%).** `literals` in
   `.github/ci/workflow-lint/config.ts` skips 0 and 1 everywhere ("switches aside"), so `fetch-depth: 0` and
   `TURBO_TELEMETRY_DISABLED: "1"` pass. That also passes `timeout-minutes: 1`, `retention-days: 1` and
   `max-parallel: 1`, which are counts, not switches. Main's old check.yaml had `retention-days: 1` on an upload.
   Decision 2523 says a workflow file holds no tunable number. My lean: the build narrows the exemption, so
   `timeout-minutes`, `max-parallel` and the `retention-days` input refuse every number, 0 and 1 included, and the
   exemption stays only for env values and other action inputs. The law gets class (n) below. The doubt: an input
   that is truly a count but not named here would still slip by, and the full fix (a list of switch places) is wider.
2. **`ci-required` reads no review verdict, though the ticket's "Done when" asks for it (lean 90%).** Decision 0095
   says that half of decision 2350 was never built, and no script writes a `review` status. A `ci-required` that
   required one would fail every queue entry. The brief puts it out of scope as ticket 2339, so this plan drops that
   line of the ticket. The ticket body should say so when M8 lands.
3. **`config` and `ci-required` set no `timeout-minutes` (lean 85%).** The deleted `jobs` lint family held every job
   to a time limit (ticket 496). Now a limit there would be a number, and `ci-required` cannot read the config job's
   outputs, because it must run when that job fails. Each job runs one short local `node` script with no network wait.
   The sev commander accepted this on 2026-11-29 (Pacific). It stays, and R4 has no exception for it.

## The answer

M8 deletes the repo's own test selection: the change classifier, the shard tables and their sequencer, the selection
of related tests, and the legs that split the next project. Turbo's `--affected` and its cache do that job now
(decision 2523). `check.yaml` becomes three jobs: `config`, `turbo` and `ci-required`. Every number the turbo job uses
comes from the `CI_CONFIG` repository variable, resolved by `.github/ci/config.mjs` with a default beside each key.
The step that canceled the whole run when a job went red is gone, since it made a real failure read as "cancelled".

## How others do it

- **Turborepo:** `turbo run <task> --affected` picks the packages a change reaches from git's diff against
  `TURBO_SCM_BASE`, plus the packages that depend on them, and replays a task whose hash matches from the cache
  (turbo.build docs, "Running tasks" and "Caching"; not fetched in this step, read through decision 2523).
- **GitHub Actions:** a required check that is skipped counts as passed, so the one required job runs with
  `if: always()` and judges `needs` itself. That is the common "all green" job pattern (GitHub docs on required
  status checks; not fetched in this step, the reason is written in `check.yaml`'s own comment).
- **Twelve-factor config:** a value that is tuned comes from the environment, not from the code. Decision 2523 applies
  it as one JSON repository variable, `CI_CONFIG`, so tuning needs no commit.

## What M8 deletes and what it adds

The whole diff, from `git diff --shortstat origin/main...HEAD`: 75 files changed, 2,224 lines added and 20,584 lines
deleted. By kind:

| Kind          | Files | Lines added | Lines deleted |
| ------------- | ----- | ----------- | ------------- |
| Deleted whole | 35    | 0           | 16,314        |
| Added         | 5     | 1,104       | 0             |
| Changed       | 35    | 1,120       | 4,270         |

**Deleted, the selection code and its laws.** `vitest.changed.ts` (604) and its test (968); `.github/ci/changes.mjs`
(991) and its test (2,569); `.github/ci/legs.ts` (388) and its test (1,075); `.github/ci/related.ts` (775), its test
(401) and `related-selection.test.ts` (1,674); `vitest.shards.ts` (221), its test (2,283), `vitest.shards.json`
(283) and `vitest.shards.full.json` (381); `.github/ci/shard-rows.ts` (131) and its test (404), with its partition
law. The workflow-lint families of the removed jobs and their tests: changes, classify, record, typecheck-job,
next-job, related, fail-fast, jobs, token and the old check-job. The broad-run refusal in `vitest.hostrun.ts` goes
too (decision 2523's D4: `TURBO_CONCURRENCY` caps the laptop instead); the refusal of an `.integration.` file on the
laptop stays. The root's last internal dependency, `@kampus/vitest`, leaves the root `package.json`.

**Added.** `.github/ci/config.mjs` (147 lines): the defaults, the relations and the resolve step.
`.github/ci/receipt.ts` (292) and `receipt.test.ts` (548): the kalfa-config package receipt (ticket 1076), moved out
of `related.ts`, because it judges a delivery and selects nothing. `.github/ci/list.ts` (33): Vitest's own file list,
moved out of `legs.ts` for `proof.ts` and `receipt.ts`. `.github/ci/selection-gone.test.ts` (84): law SG1.

**Changed, the main ones.** `check.yaml` (83 added, 683 deleted); `required.mjs` judges `["config", "turbo"]`;
workflow-lint's `config.ts` (R3, R4), `turbo-job.ts` (TB0 to TB8, L7), `ci-required.ts` (the no-cancel law),
`triggers.ts` (only a new head cancels), `caches.ts` (C3 moves to the turbo job) and `scheduled.ts` (SC7 holds the
legs on its own); `proof.ts` deals one file a leg up to MOST and reads its rerun triggers from `vitest.projects.ts`;
`scheduled.yaml` keeps its legs, split by Vitest's own `--shard`. `.github/ci/gate.mjs` stays: it spaces main's full
run and always starts a run begun by hand, which a cache hit does not do.

## The shape

The resolved config, as `config.mjs` types it (JSDoc in an `.mjs` file, since the runner's own Node runs it with no
install):

```ts
// .github/ci/config.mjs, as built (a reading, not new code)
type Resolved =
  | { _tag: "resolved"; values: Record<Key, number> }
  | { _tag: "refused"; error: string }; // names the key or the relation, never a value
type Key =
  | "turbo_timeout_minutes" // 90
  | "turbo_run_timeout_minutes" // 30
  | "turbo_times_timeout_minutes" // 60
  | "turbo_tables_timeout_minutes" // 2
  | "turbo_test_concurrency" // 2
  | "turbo_test_max_workers" // 2
  | "fast_times_retention_days"; // 90
// Relations: run timeout < job timeout; times timeout < job timeout; concurrency * max_workers <= 4 (the cores).
// Optional strings no step reads yet (M9): turbo_api (an https URL), turbo_team (a slug).
```

`required.mjs`'s verdict passes exactly when every name in `["config", "turbo"]` is in `needs` and ended `success`.
A missing name, a `needs` that is not a map, or any other result (`skipped`, `failure`, `cancelled`) fails it.

## One value traced through

`turbo_test_concurrency`, with `CI_CONFIG` set to `{"turbo_test_concurrency":3}`:

1. The config job's resolve step reads `CI_CONFIG` from its env (R3: the only place that reads the variable).
2. `resolve` takes 3, fills every other key with its default, and checks the relations: 3 times 2 is 6, above 4.
3. It refuses with an error naming `turbo_test_concurrency * turbo_test_max_workers <= 4`, and the job fails.
4. The turbo job needs `config`, so it is skipped. `ci-required` runs (`if: always()`), sees `config` ended
   `failure` and `turbo` ended `skipped`, and fails. The pull request cannot enter the queue.
5. With `{"turbo_test_concurrency":2}` instead, the job outputs 2, and the turbo step's env `CONCURRENCY` reads
   `needs.config.outputs.turbo_test_concurrency`, so the command runs `--concurrency="$CONCURRENCY"` (R4: no count
   flag with a number written into the command).

## Generators

Each class an existing law draws, with the plant the commit bodies record (each run once in a scratch copy and
undone). Class (n) is the one the build still adds (Doubt 1).

- (a) a pull request event, (b) a merge queue group, (c) a push to main: TB0's event draw.
- (d) the turbo job skipped, failed, cancelled or with an odd result: RQ1's result draw.
- (e) turbo missing from `needs`, or `needs` not a map: RQ2's shape draw. (f) config missing from `needs`: RQ2.
- (g) a deleted file read again by code, a workflow or a config; (h) a deleted file put back: SG1.
- (i) a step that cancels the run, in any job: the no-cancel law.
- (j) a number written in a job or step timeout or an env value; (k) in an action input; (l) as a `||` fallback;
  (m) as a count flag in a command: R4's place and form draw (number, string, expression).
- (n) a 0 or a 1 written in a `timeout-minutes`, a `max-parallel` or a `retention-days` input: R4, to build.
- (o) a read of an output `config.mjs` does not resolve; (p) a read of `CI_CONFIG` outside the resolve step;
  (q) the config job's outputs not exactly `config.mjs`'s keys: R3.
- (r) a value that breaks a relation; (s) a missing key: RS1's draw over every side of each relation.
- (t) M4's check step skipped when the affected run failed, or allowed to fail; (x) the root `check` task cached: TB8.
- (u) a new package with no config of its own: VP2's made-up folders.
- (v) the package receipt asked to keep a delivery on a pull request event: receipt D2.
- (w) a run canceled by anything but a new head: the triggers law.

## Laws

Every row is a test in the `.github/ci` package or the root tooling project, except where it says otherwise. All but
(n) are built and their plants were seen red.

| Law                                                                                                                                                 | Where it lives                                                               | Kind | Generator                                          | Plant                                                                                                                                              |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- | ---- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| TB0: a pull request, a merge group and a push to main each run the one turbo command, with the event's own base                                     | `.github/ci/workflow-lint/turbo-job.test.ts`                                 | test | Effect Arbitrary: Schema.Literals                  | `TURBO_SCM_BASE` reads `github.event.before` first, (a) (b) (c) red; the test run drops `--affected`, red                                          |
| TB1: check.yaml has the three jobs, and turbo needs config                                                                                          | `.github/ci/workflow-lint/turbo-job.ts`                                      | test | scenario: the isolated wiring plants               | turbo-job.ts compares the job list with itself; drops the needs check: both red                                                                    |
| TB8 (M4, from the merge): the check step runs on any result but a cancel and fails the job; the root `check` task is uncached                       | `.github/ci/workflow-lint/turbo-job.ts`, its scenario in `turbo-job.test.ts` | test | scenario: the checked-in check.yaml and turbo.json | the `!cancelled()` clause dropped, (t) red; continue-on-error made true, (t) red; `//#check` set to cache true, (x) red (not yet run on this head) |
| L7: the ratchet runs on the test base                                                                                                               | `.github/ci/workflow-lint/turbo-job.ts`                                      | test | scenario: the isolated wiring plants               | turbo-job.ts drops the BASE check: red                                                                                                             |
| RQ1: ci-required passes exactly when every job it needs ended success                                                                               | `.github/ci/required.test.ts`                                                | test | Effect Arbitrary: Schema.Literals                  | required.mjs passes a skipped turbo job, (d) red                                                                                                   |
| RQ2: ci-required fails when a required job is missing from needs, or needs is not a map                                                             | `.github/ci/required.test.ts`                                                | test | Effect Arbitrary: Schema.Literals                  | required.mjs judges only the jobs in needs, (e) red; requires turbo alone, (f) red                                                                 |
| SG1: nothing reads a deleted file, and each deleted file is gone                                                                                    | `.github/ci/selection-gone.test.ts`                                          | test | Effect Arbitrary: Schema.Literals                  | proof.ts names `../../vitest.shards.ts` again, (g) red; `vitest.changed.ts` put back, (h) red                                                      |
| No-cancel: no step in any job cancels the run (`gh run cancel` or the REST call)                                                                    | `.github/ci/workflow-lint/ci-required.ts`                                    | test | scenario: the isolated wiring plants               | the cancel check made always true, (i) red                                                                                                         |
| Only a new head cancels a run                                                                                                                       | `.github/ci/workflow-lint/triggers.ts`                                       | test | scenario: the isolated wiring plants               | the cancel-in-progress check dropped, (w) red                                                                                                      |
| R4: no number written out in any job's timeouts, `max-parallel`, env values or action inputs, no count flag, no fallback to a number                | `.github/ci/workflow-lint/config.ts`, laws in `config.test.ts`               | test | Effect Arbitrary: Schema.Literals                  | the R4 loop reads no place, (j) red; the `with` scan dropped, (k) red; the fallback scan dropped, (l) red; the COUNT_FLAG check dropped, (m) red   |
| R4, to build: a 0 or 1 in `timeout-minutes`, `max-parallel` or `retention-days` is refused too                                                      | `.github/ci/workflow-lint/config.ts`, laws in `config.test.ts`               | test | Effect Arbitrary: Schema.Literals                  | keep today's 0-and-1 exemption for those places, (n) red                                                                                           |
| R3: the config job outputs exactly config.mjs's keys, only the resolve step reads CI_CONFIG, every read names a resolved key, and every key is read | `.github/ci/workflow-lint/config.ts`, laws in `config.test.ts`               | test | scenario: one R3 refusal per rule                  | config.ts accepts any key, (o) red; drops the mention check, (p) red; drops the outputs check, (q) red; drops the unread-key check, red            |
| RS1: config.mjs resolves exactly when set keys are whole numbers from 1 and every relation holds, and names the relation it breaks                  | `.github/ci/workflow-lint/config.test.ts`                                    | test | Effect Arbitrary: Schema.Literals                  | the cores relation always holds, (r) red; a missing key resolves to 0, (s) red                                                                     |
| VP2: a new package with no config stays in the root next project                                                                                    | `scripts/vitest-projects.test.ts`                                            | test | scenario: made-up folder names per group           | vitest.config.ts leaves every kalfa folder out of next, (u) red                                                                                    |
| Receipt D2: a delivery is kept only on main's events                                                                                                | `.github/ci/receipt.test.ts`                                                 | test | Effect Arbitrary: Schema.Literals                  | receipt.ts accepts `pull_request`, (v) red                                                                                                         |
| C3: a full-history checkout is blobless, now on the turbo job                                                                                       | `.github/ci/workflow-lint/caches.ts`                                         | test | scenario: the isolated wiring plants               | the blobless check made always true: red                                                                                                           |
| SC7: the schedule's next legs are 1 to N and e2e-1 to e2e-M                                                                                         | `.github/ci/workflow-lint/scheduled.ts`                                      | test | scenario: the checked-in scheduled.yaml            | the leg-shape check made true: red                                                                                                                 |

No law here is host-only: each runs on files in the repo, and none sends a signal or opens a real socket.

## What the review must check

The one review of the whole diff checks at least these. Each says what to plant or read.

1. **Every timeout and count in `check.yaml` comes from the config job.** Read each `timeout-minutes`, each env
   value, each action input and each command flag in all three jobs: each is `needs.config.outputs.<key>` or a switch.
   Check `config` and `ci-required` set no limit, as Doubt 3 says, and that every key `config.mjs` lists is read
   (R3's unread-key rule).
2. **R4 refuses a planted literal in any job.** Plant a number in each place in each of the three jobs, not only the
   turbo job: a job timeout, a step timeout, an env value, an action input, a count flag, a `||` fallback. Each must
   go red. Plant `timeout-minutes: 1` and `retention-days: 1` too: today they pass (Doubt 1); after the build they
   must go red.
3. **Removing the cancel step hides no failure.** The old step canceled the run once any job went red, so GitHub
   ended the red job `cancelled` and the failure read as an outside cancel (run 46238042172). Check that now a red
   step ends its job `failure`, that `ci-required` names that job, that the one cancel left is the concurrency rule
   for a new head on a pull request, and that `permissions` is `contents: read` alone, so no step could cancel.
4. **Nothing the deleted selection code guarded is left unguarded.** Walk the table below, and say for each row
   whether the replacement holds it. A row that holds nothing gets a ticket, not a fix in this pull request.

| What the deleted code guarded                                                   | What holds it now                                                                                                                          |
| ------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Every tracked test file runs in exactly one project (shard-rows' partition law) | VP1, VP3 and VP6 in `scripts/vitest-projects.test.ts`; the review checks a test file outside every package and the root projects is caught |
| Docs-only pull requests skip the test jobs (changes, classify)                  | `--affected` reaches no package; the root `check` task still runs every time, by M4's design                                               |
| The merge queue reuses a tested tree (record, Q1)                               | turbo's cache replays each task whose hash matches; nothing else is needed                                                                 |
| `skillscheck.sh` and `gitignore.mjs` ran in the changes job                     | `lint:skills` and `lint:oxlint` (which imports `gitignore.mjs`) in `pnpm lint`, in the turbo job                                           |
| One place runs `pnpm typecheck` (typecheck-job)                                 | each package's `typecheck` task through `turbo run lint typecheck --affected`                                                              |
| Every job has a time limit (jobs, ticket 496)                                   | the turbo job and its steps read config outputs; `config` and `ci-required` have none (Doubt 3)                                            |
| The action token is scoped to the step that cancels (token)                     | no step cancels; `permissions` is `contents: read`                                                                                         |
| P1, `scripts/kalfa-config.test.ts`, ran when kalfa/config changed (related)     | it is a whole-repo test in `scripts/repo-wide.ts`, so the root `check` task runs it every time                                             |
| P1's fault proof (`related.ts --fault`) showed P1 can go red                    | nothing; the review says whether a ticket is needed                                                                                        |
| The laptop refused a broad run (`vitest.hostrun.ts`)                            | `TURBO_CONCURRENCY` in the environment (D4); the `.integration.` refusal stays                                                             |

## Files

| File                                                                                                                                                                                                                                                | Owner                      | Product lines expected |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | ---------------------- |
| `.github/workflows/check.yaml`                                                                                                                                                                                                                      | built                      | 83 added, 683 deleted  |
| `.github/workflows/scheduled.yaml`                                                                                                                                                                                                                  | built                      | small                  |
| `.github/ci/config.mjs`                                                                                                                                                                                                                             | built                      | 147                    |
| `.github/ci/required.mjs`                                                                                                                                                                                                                           | built                      | 15 added, 62 deleted   |
| `.github/ci/receipt.ts`, `.github/ci/list.ts`                                                                                                                                                                                                       | built                      | 325                    |
| `.github/ci/proof.ts`, `.github/ci/repo-wide.ts`, `.github/ci/turbo.json`                                                                                                                                                                           | built                      | small                  |
| `.github/ci/workflow-lint/config.ts`                                                                                                                                                                                                                | build, Doubt 1's narrowing | about 10 more          |
| `.github/ci/workflow-lint/config.test.ts`                                                                                                                                                                                                           | tests, class (n)           | tests                  |
| `.github/ci/workflow-lint/turbo-job.ts`, `.github/ci/workflow-lint/ci-required.ts`, `.github/ci/workflow-lint/triggers.ts`, `.github/ci/workflow-lint/caches.ts`, `.github/ci/workflow-lint/scheduled.ts`, `.github/ci/workflow-lint/merge-line.ts` | built                      | small                  |
| `.github/ci/workflow-lint.ts`                                                                                                                                                                                                                       | built                      | small                  |
| `.github/ci/selection-gone.test.ts`, `.github/ci/receipt.test.ts`, `.github/ci/required.test.ts`, `.github/ci/proof.test.ts`                                                                                                                        | built                      | tests                  |
| `.github/ci/workflow-lint/turbo-job.test.ts`, `wiring.test-support.ts` and the other changed workflow-lint tests                                                                                                                                    | built                      | tests                  |
| `vitest.config.ts`, `vitest.projects.ts`, `vitest.hostrun.ts`, `vitest.hostrun.test.ts`                                                                                                                                                             | built                      | small                  |
| `package.json`, `pnpm-lock.yaml`                                                                                                                                                                                                                    | built                      | small                  |
| `scripts/caps.test.ts`, `scripts/vitest-projects.test.ts`                                                                                                                                                                                           | built                      | tests                  |
| `next/apps/fabrika/vitest.config.ts`                                                                                                                                                                                                                | built, a comment           | 1                      |
| `AGENTS.md`                                                                                                                                                                                                                                         | built                      | docs                   |
| The 35 deleted files, among them `vitest.changed.ts`, `.github/ci/changes.mjs`, `.github/ci/legs.ts`, `.github/ci/related.ts`, `.github/ci/shard-rows.ts` and `vitest.shards.ts`                                                                    | built                      | 16,314 deleted         |
| `.github/ci/gate.mjs`, `scripts/kalfa-config.test.ts`, the rest of the `.github/ci` package                                                                                                                                                         | read, unchanged            | 0                      |

No new domain word: `CI_CONFIG` and the config keys are names from decision 2523, so no glossary change.

## Size

1. Pull request https://github.com/kamp-us/tea-fabrika/pull/2572, whole: 2,224 lines added and 20,584 deleted across
   75 files, plus about 10 product lines and one law for Doubt 1. It lands whole: the deleted code and the turbo job
   that replaces it cannot land apart.

## Is this a setting?

Yes, by design: every number is a `CI_CONFIG` key with its default in `config.mjs` (decision 2523). The runner's 4
cores in the concurrency relation is not a setting: it is a fact of `ubuntu-latest`, written once in `config.mjs`.

## What fact is lost if not recorded now

Which plants were run and seen red on which head. The commit bodies hold them; this plan points at them. M4's TB8
plant has not run on this head, so that fact does not exist yet and the build records it.

## Validation

- The build runs the narrow test files it touches (`config.test.ts`, `turbo-job.test.ts`, `required.test.ts`,
  `selection-gone.test.ts`) and `node .github/ci/workflow-lint.ts`.
- The build runs the whole tooling set before ready, with counts: root `tooling` and `tooling-integration`, and each
  of the 8 packages from its own folder (`.github/ci`, `oxlint-plugins`, `scripts` and the five skill packages),
  skipping only the mutation skill's `run.test.ts`, which sends real signals. Drafts skip the tooling tests in CI.
- The lead and CI run the full suite and the type checks; the box answers without them.
- After landing, CI shows the ticket's other "Done when": a pull request, a merge queue group and a push to main each
  green through the new job. The queue and push halves can only be seen after merge.

## Out of scope

- The review verdict in `ci-required`: ticket 2339 (Doubt 2).
- https://github.com/kamp-us/tea-fabrika/issues/2575 (the slow libfabrika case of the lint-from-package law),
  https://github.com/kamp-us/tea-fabrika/issues/2576 (`fabrika/declared-reads` on only for kalfa),
  https://github.com/kamp-us/tea-fabrika/issues/2565 (EPIPE promise-types),
  https://github.com/kamp-us/tea-fabrika/issues/2562 (the `Freeze.test.ts` flake) and
  https://github.com/kamp-us/tea-fabrika/issues/2574 (the proxy rewrites a "Recheck" verdict).
- The lead-skill rule "run the whole tooling set before ready", which lands as lead tooling after M8.
- M9: the remote cache. `turbo_api` and `turbo_team` stay optional keys no step reads.
- Literal numbers in other workflows (`scheduled.yaml` and the rest): R4 reads `check.yaml` alone.
- The old `CI_CONFIG` keys (`most_*`, `limit_*`, `max_parallel`, `select_*`, `related_*`) that nothing reads after
  this: someone with repository access may drop them from the variable; no code needs it.

## Findings

- The pull request body's "Numbers" section says 20,189 lines deleted and 781 added across 68 files. The head
  `52171a6` shows 20,584 deleted and 2,224 added across 75 files (`git diff --shortstat origin/main...HEAD`). The body
  needs that one line updated.
- Decision 2523 says `CI_CONFIG` is "checked against a schema kept in the repo". `config.mjs` checks by hand, not with
  Effect Schema, because the runner's own Node runs it with no install. That matches the decision's intent; the review
  may say whether the word "schema" in 2523 needs a note.

## Open questions

- None for the owner. Doubts 1 to 3 are the lead's to weigh.

## What this plan cannot tell us

How long the new CI takes. One job on a cold turbo cache runs every affected package's tests; the first green runs will
show the times. It also cannot show the merge queue and push runs green before the merge.
