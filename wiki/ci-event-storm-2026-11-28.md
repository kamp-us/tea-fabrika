# Event storm: today's PR CI, and a redesign for 20 runners

A read-only design study, 2026-11-28. Everything here is about **today's CI** (`.github/workflows/check.yaml`,
`.github/workflows/scheduled.yaml`, `.github/ci/**`, the root `vitest.*.ts`). That CI serves both versions; no claim
below is about `next/`'s own code.

## The answer first

- A ready pull request takes **13.1 min median, 17.9 min worst 10%** from ready to green, and the merge queue
  takes **10.4 / 16.8 min** from entering to merged (issue https://github.com/kamp-us/tea-fabrika/issues/2331, last
  24 hours). The goals are 3 / 5 min for each.
- Runners are **not** the limit on average. The 20 machines ran at 15% of capacity (178 machine-min an hour). But at
  peaks up to 13 runs overlapped, and a job then waited 100 to 234 s for a runner (p90 148 s, p95 204 s over the 243
  jobs sampled).
- The critical path is **a few long files on too few legs**, not install or build work:
  1. 7 of 9 sampled ready kalfa PRs selected **every test**, because they touch `.oxlintrc.json`, `layer-rules.json`,
     `package.json`, `tsconfig.json` or `pnpm-lock.yaml`.
  2. The tooling tests then run on only **2 legs** (`MOST_TOOLING: 2`), which take 600 to 1070 s.
  3. The `next` legs are bounded by single files. `kalfa/git/src/MemoryRepository.test.ts` took **558 s** and has no
     row in either shard table, so the size step counted it near the median and gave a 29-file selection one leg
     (estimated 135 s, real 611 s). Its laws S45 and S40 alone took 117 s and 82 s.
- Install and build are small. Setup before the first command is about **28 s** a job (checkout 7, pnpm and Node 9,
  install 11, p50). No test leg builds anything: tests run from TypeScript source. Caching install saves a few
  seconds a job, not minutes.
- With the six tickets below, I expect about **3 min p50 / 5 min p95** for a ready PR and **2 / 3.5 min** for the
  queue. **The owner's 1 min (PR) and 2 min (with the queue) cannot be met today**, and are reachable only for small
  kalfa PRs, after the floor work in ticket 6 and an owner call on test depth on the PR. See "The 1-minute target".

## Sources

- The workflows: `.github/workflows/check.yaml`, `.github/workflows/scheduled.yaml`, `.github/workflows/mutation.yaml`
  and `.github/workflows/ci-speed.yaml`. The scripts: `.github/ci/changes.mjs`, `.github/ci/legs.ts`,
  `.github/ci/related.ts`, `.github/ci/proof.ts` and `.github/ci/required.mjs`. The Vitest files: `vitest.config.ts`,
  `vitest.shards.ts`, `vitest.changed.ts`, `vitest.shards.json` and `vitest.shards.full.json`.
- The pnpm action: `.github/actions/pnpm/action.yml`. Its comment holds the earlier measurement that a pnpm store cache
  did not pay.
- The runs: 100 completed runs from 19:43 to 23:30 UTC on 2026-11-28, read with
  `gh api "repos/kamp-us/tea-fabrika/actions/runs?per_page=100&status=completed"`. I read the jobs and steps of 31 of
  them with `.../runs/<id>/jobs`, and the logs of the changes, select, check and next jobs of 9 of them. That makes 243
  jobs in all.
- The merge queue ruleset, read with `gh api repos/kamp-us/tea-fabrika/rulesets/<id>`: grouping `HEADGREEN`, at most 3
  entries built and 3 merged, squash, required check `ci-required`.
- Pull request https://github.com/kamp-us/tea-fabrika/pull/2414 (tracker 1337) and issue
  https://github.com/kamp-us/tea-fabrika/issues/2425.

## 1. The event storm, in time order

Actors: **GitHub** (events, the merge queue), the **check workflow** and its jobs (`changes`, `check`, `typecheck`,
`next` legs, `select`, `related` legs, `ci-required`), the **scripts** they run, the **lead** (a person or lead
session), and the **scheduled workflow** (`gate`, `tests` legs, `report`).

### A. A pull request run (`check.yaml`, event `pull_request`)

| # | Domain event | Command, actor | Policy ("when X, then Y") | Read models | Time (p50, measured) |
|---|---|---|---|---|---|
| 1 | **Push received** | GitHub, on `opened`, `synchronize`, `reopened`, `ready_for_review` or `labeled` | When only `.kalfa/quests/*.md` changed, no run starts (`paths-ignore`). When a new head is pushed, the older run on that PR is canceled (`concurrency`). | the PR's diff | not measured |
| 2 | **Changes job started** | `changes` job: checkout (blobless, full history), Node 26 | Every other job waits on it. | | 2 s pickup, 7 s checkout |
| 3 | **Paths classified** | `node .github/ci/changes.mjs` (classify) | When the change is safe Markdown, the heavy jobs skip. When the PR is a draft, only lint and typecheck run. When today's version changed, `build` runs. When the lines look like comments only, the parser's `--same` pass may narrow `next/`. | `@kalfa/ci/DocsOnly`, git trees | under 1 s |
| 4 | Small checks ran | `skillscheck.sh`, `oxlint-plugins/gitignore.mjs` | | | about 1 s |
| 5 | **Install for sizing** | `pnpm install --frozen-lockfile --ignore-scripts` | Only when `next` may run. | `pnpm-lock.yaml` | 9 s |
| 6 | **Legs sized** | `node .github/ci/legs.ts` (BUDGET 240) | When a changed path matches a `forceRerunTriggers` glob, list every `next` file. Otherwise list what `vitest list --changed=<base>` picks, plus every reader test. Then pick the fewest legs (at most 5) whose longest share fits 240 s. | `vitest.shards.json`, the fast-depth rows (PR 2414 moves this to the full-depth rows); `testConfig.forceRerunTriggers` | 2 s (p95 7 s) |
| 7 | **Record written** | `changes.mjs --record`, then the artifact upload | On a ready PR, upload `tested-<tree>-<base>` for the queue to match later. | | about 1 s |
| 8 | **Lint started** (`check` job) | checkout, pnpm, install, `copies.ts` (advice), `pnpm lint`, the three ledger diffs, `ratchet.ts` | Runs whenever `check != false`. | `.oxlintrc.json` and every repo file | lint 126 s (p95 147 s); job 150 to 190 s |
| 9 | **Typecheck started** | checkout, pnpm, install, restore the tsc cache, `pnpm typecheck` | It uses main's tsc cache and saves one only on main. | the tsc cache keyed by lockfile and tsconfigs | 25 s warm, 64 to 104 s cold |
| 10 | **Next legs started** (matrix from step 6) | each leg: checkout (full blobless history), pnpm, install, `vitest run --project next $FILTER --shard k/N` at full depth, shard times, `edges.ts` (leg 1 only), time table, timings upload | When a leg fails, `stop the run` cancels the whole run (fail fast). | `files` from step 6; `Shards` splits by `rowsAt("full")` | setup 28 s; tests 60 to 760 s |
| 11 | **Select ran** (`select` job) | checkout, pnpm, install `--ignore-scripts` (a **second** install of the same tree), `node .github/ci/related.ts` | Only on ready PRs and queue groups. Tooling's plain laws only; `.integration.` laws never run on the merge line. At most `MOST_TOOLING` = 2 legs, each up to `room(30, 70)` = 830 s. | `rowsAt("full")`; the raw trigger globs (`proof.ts` `isTrigger`) | job 31 to 49 s, so it ends at about +70 to +100 s |
| 12 | **Related legs started** | each leg: checkout, pnpm, install, `vitest run --project tooling $FILTERS`, `consumer fault` (one leg), results, time table | They start only after `select` ends. `fail-fast: true`, `max-parallel: 9`. | the select outputs | **600 to 1070 s** on full selections, about 420 s on small ones |
| 13 | **ci-required decided** | `node .github/ci/required.mjs` (sparse checkout, no install) | It always runs. It passes a skipped job only when `changes` said that job need not run. | `toJSON(needs)` | 4 to 7 s, at the end |
| 14 | **Review record** | the lead writes a `review` commit status on the PR head (decision 0093) | When the queue runs, `ci-required` should refuse a head with no `success`. Not built yet: issue https://github.com/kamp-us/tea-fabrika/issues/2339 is open, and `required.mjs` reads no review today. | the `review` status on the head | a person's time |
| 15 | **Merge queue entered** | the lead's `land.ts` or "Merge when ready" | GitHub builds up to 3 groups at once (`HEADGREEN`), each on `gh-readonly-queue/main/pr-N-<sha>`. | the ruleset | not measured |

### B. The merge queue run (`check.yaml`, event `merge_group`)

| # | Domain event | Command, actor | Policy | Time |
|---|---|---|---|---|
| 16 | **Queue CI started** | `changes`, with BASE = the group's `base_sha` | When a ready PR run's record `tested-<group tree>-<base tree>` exists and is green, every job but `changes` and `ci-required` skips (`changes.mjs` `matched`). | run 46191380721: **57 s** in all, 31 s of it waiting for a runner for `ci-required` |
| 17 | Queue tests rerun | the same jobs as a ready PR: lint, typecheck, next legs, select, related | When main moved after the PR ran, nothing matches, so the group reruns the PR's **whole** selection, a full one included. No visual legs, and no `.integration.` laws. | runs 46182655718 (697 s), 46192271590 (760 s) and 46193521968 (488 s). Each was bound by one `next` leg (434 to 696 s) on a 25 to 29 file selection sized as 1 leg. |
| 18 | **Merged** | GitHub squashes and moves main to the commit it tested | | not measured; the stage metric "entering to merged" is 10.4 min p50 |

### C. After the merge (event `push` to main)

| # | Domain event | Actor | Policy | Time |
|---|---|---|---|---|
| 19 | Push to main checked | `check.yaml` on `push` | When a queue run already tested this tree on this base (`changes.mjs` `tested`), `next` skips. `check` and `typecheck` still run, and typecheck saves main's tsc cache. | 155 to 257 s |
| 20 | **Scheduled full run gated** | `scheduled.yaml` `gate` (`gate.mjs`), on a push to main and hourly at :17 | When the last full run on main started less than 60 min ago (`GAP_MINUTES`), no full run starts. | 7 to 13 s |
| 21 | **Full run legs started** | `tests` matrix: 9 legs (next 1 to 5 with `next-integration`, tooling 1 and 2 with `tooling-integration`, e2e 1 and 2) | At most 5 at once (`MAIN_SLOTS` 5, plus `PROOF_SLOTS` 4 and 1 control slot, which make "10 of the 20 runners"). Each leg is pinned to a job group, longest first. `fail-fast: true`. | legs 514 to 942 s; two waves, because 9 legs share 5 slots |
| 22 | Full run reported | `report` (`scheduled.mjs`) | When the run is red, open or update the `ci-scheduled` issue. | run 46198504400: **1369 s**; run 46191499643: 1199 s |
| 23 | Mutation run | `mutation.yaml` on push and hourly | It takes a runner for 446 to 1558 s. | |
| 24 | Proof run on a branch | `scheduled.yaml` by `workflow_dispatch` | Up to 4 slots (`PROOF_SLOTS`). | 244 to 966 s |

### Read models every step leans on

- `vitest.shards.json` (fast rows, 704 files) and `vitest.shards.full.json` (full-depth rows, 350 files), merged by
  `rowsAt("full")`. A file with no row counts as the table's median. That is how MemoryRepository's 558 s counted as
  about 1 s.
- `vitest.config.ts` `forceRerunTriggers`: Vitest's defaults (which include `**/package.json`) plus the lockfile,
  workspace file, `tsconfig*.json`, `.oxlintrc.json`, `.oxfmtrc.json`, `oxlint-plugins/**`, `layer-rules.json`,
  `**/fixtures/**` and `.gitattributes`.
- `vitest.changed.ts`: it narrows a lockfile, `package.json` or `tsconfig` change to the packages it reaches, but
  only when Vitest runs with `--changed`.
- The record artifacts `tested-<tree>-<base>` (1-day retention) and main's tsc cache.

## 2. Hot spots

### Long poles: one file that cannot be split across legs

Vitest shards by file, so a leg is never shorter than its slowest file. These numbers are full-depth seconds, from
`vitest.shards.full.json` and from the logs where they differ.

| File | Seconds | Note |
|---|---|---|
| `kalfa/git/src/MemoryRepository.test.ts` | **558** (run 46189978206) | No row on main. PR 2414 adds 263.9 s, which is already stale since S40 and S45 landed. One law takes 117 s. |
| `next/packages/libfabrika/src/node/QuotaRunner.test.ts` | 524 in the table, really about 131 | PR 2414 fixes the row. |
| `next/packages/libfabrika/src/node/dev/watch.laws.integration.test.ts` | 403 | Full run only. |
| `next/apps/fabrika/e2e/resources.laws.visual.test.ts` | 359 | Full run, or a PR with the `visual` label. |
| `.agents/skills/lead/scripts/box.test.ts` | 359 | Tooling, so it is on the merge line. |
| `next/packages/libfabrika/src/node/repositories/RepositoriesGit.identity.integration.test.ts` | 326 | Full run only. |
| `kalfa/config/src/SettingGroup.disk.test.ts` | 268 | Row from PR 2414. |
| `boxrm.storage` (205 s), `loosening` (196 s), `scripts/caps` (192 s), `boxrm` (172 s), `boxrm.guards` (167 s), `leakgrep.patches` (166 s), `plancheck.draft` (163 s) | 163 to 205 | Tooling, on the merge line. |

In all, 28 files are over 120 s and 53 over 60 s in the full-depth table.

### Too few legs, sized from the wrong numbers

- Tooling is capped at 2 legs with an 830 s room each (`check.yaml` `MOST_TOOLING: 2`, `LIMIT_TOOLING: 30`). On every
  full selection one related leg was the run's longest job: 600 to 1070 s for about 215 files and about 2500
  file-seconds.
- The `next` legs are sized from the fast rows while they run at full depth, and unrowed files count as the median.
  PR 2414 fixes both. After it, 240 s fits no leg count, so the 5-leg cap binds.
- The scheduled run is 9 legs on 5 slots, which makes two waves: 1199 to 1369 s of wall time for about 5700
  machine-seconds.

### Serial waits

| Wait | Cost |
|---|---|
| `changes` gates every job. | 18 to 42 s, then about 28 s of setup in each dependent job before any test, so the first test starts at about +70 s. |
| `select` → `related` is a second serial hop, with a second checkout and install of the same tree that `changes` already installed for sizing. | Tooling starts at +70 to +100 s, against +38 s for `next`. |
| A runner queue under load (20-runner cap, shared with the scheduled run's 5 slots, proof runs' 4 slots, mutation and every open PR) | p90 148 s, p95 204 s per job. |
| The queue reruns the PR's whole selection whenever main moved. With 3 groups built at once, a group's base is often not the PR's tested base. | 488 to 760 s per group, against 57 s on a match. |
| `ci-required` waits for every job. | Fine as it is: fail fast already cancels the run on the first red job. |

### Repeated work

- 10 jobs on a ready run, each with checkout, pnpm, Node and install: about 220 s of setup per run, 7% of its 2500 to
  3400 machine-seconds. Small, but it sets the per-job floor (see section 3).
- No build is repeated: `pnpm build` runs only for today's version, in `check`, and only when its files changed.
- Canceled runs: 26 of the 100 runs were canceled, some after 1100 to 1180 s (runs 46188247851 and 46187794562). That
  is waste from repeated pushes, not from the design.

### Full-suite selections

- 7 of 9 sampled ready PRs were full: runs 46195266458, 46199884818, 46191534363, 46195730818, 46190016546 and
  46189946179 for a new kalfa package (`.oxlintrc.json`, `layer-rules.json`, a package's `package.json` and
  `tsconfig.json`, the lockfile), and runs 46200241426 and 46198097449 for the root `package.json` alone.
- **A finding beyond issue 2425** (about 75% sure): `legs.ts` (`force = paths.some(isTrigger)`) and `related.ts`
  (`full = triggers.length > 0`) test the raw trigger globs against the changed paths. When one matches, they list
  with **no** `--changed`. So `vitest.changed.ts`'s package-level narrowing of `package.json`, `tsconfig` and the
  lockfile never gets to run on CI. What would settle it: on PR 2405's merge commit, run
  `vitest list --project next --changed=<base>` and compare the count with the 392 files the size step listed.

## 3. The 1-minute target: the floor, measured

Medians over 243 jobs of the 31 sampled runs.

| Part | p50 | p95 | Can it shrink? |
|---|---|---|---|
| Push to run created (GitHub webhook) | not measured | | No |
| Job pickup (created to started) | 2 s | **204 s** under load | Only by using fewer runners at peaks |
| Set up job | 1 s | 2 s | No |
| Checkout (blobless, full history) | 7 s | 10 s | To about 3 s, shallow and sparse, where no step needs history |
| pnpm and Node (`.github/actions/pnpm`) | 9 s | 12 s | To about 3 s from a tool cache, or 0 s in a container image (which needs a pull instead) |
| `pnpm install --frozen-lockfile` | 11 s | 12 s | To about 5 s by restoring `node_modules` keyed by the lockfile (a guess, not measured) |
| Vitest start to first result | about 8 s (run 46189978206, leg 1) | | Partly |
| `changes` job, ahead of every leg | 30 to 40 s | | Gone, if each leg picks its own files |
| **Floor today, before the first test of a leg** | **about 70 s** | | |
| **Best floor after ticket 6** | **about 20 to 25 s** | | |

What has to be true for 1 min (push to `ci-required` green):

1. **No serial `changes` job.** Each leg works out the same selection itself: a `vitest list --changed` is 2 to 7 s,
   from a fixed, small matrix. Saves about 35 to 40 s.
2. **Install from a cache or an image.** Saves about 10 to 15 s a job. Today's pnpm store cache measured no gain, but
   a `node_modules` cache was not tried.
3. **Lint and typecheck per package.** Today `pnpm lint` takes 126 s for the whole repo, the floor of every run. Its
   long parts are whole-repo: `lint:dead` 125 s, `oxlint` 107 s, `lint:promise-types` 77 s, `lint:kind` 67 s. Typecheck
   is 25 s warm. To fit 1 min, a small package's lint must be at most about 20 s on the PR, and the whole-repo passes
   must move to the queue or main, or become incremental.
4. **A per-law time budget at PR depth.** MemoryRepository's S45 is 117 s, one law. No split of files brings that
   under a minute. Every law would need to be at most about 20 s on the PR. But every CI leg runs at full depth (the
   ruling 0538, cited in `vitest.shards.ts`). **This is an owner call**: a lighter depth on the PR with full depth in
   the queue, or a budget the laws must meet at full depth.
5. **Legs sized from the selection, with a cap**, so that a small PR starts 1 to 3 legs and a peak does not queue it.
   A p95 pickup of 204 s alone breaks 1 min.

**Where 1 min cannot be met today:** for any PR whose selection holds a law over about 20 s at full depth (kalfa/git,
kalfa/config, libfabrika), for any PR while lint is whole-repo, and at runner peaks. After all six tickets, I expect a
small kalfa PR at about **1.5 to 2 min p50 and 3 to 4 min p95**. 1 min p50 is realistic only for docs or tooling PRs,
or if the owner lowers the PR depth. For "2 min including the queue", the queue must reuse the PR's results
(ticket 4). Then a queue run is lint, typecheck and `ci-required`: about 1 to 1.5 min.

## 4. The redesign for 20 runners

The principles:

1. **Shorten the longest file before adding legs.** A leg is never shorter than its slowest file.
2. **Size every test project from one table, with one budget.** Use the full-depth rows, have a file with no row fail
   the size step loudly, and refresh the rows automatically from the timings artifacts the legs already upload.
3. **Cut work before spreading it wider.** The runners are idle on average (15%) but full at peaks. More legs per PR
   without less work would only move the queue.
4. **The queue reruns only what main's movement could change.**

### Legs and budgets

| Project, on the merge line | Files, full depth | Today | After |
|---|---|---|---|
| `next` | about 392 files, about 1200 to 1400 file-seconds | at most 5 legs, BUDGET 240 by the wrong rows | at most 8 legs, budget 150 file-seconds, no file over 90 s |
| `tooling` | about 215 files, about 2500 file-seconds | 2 legs, 830 s room | at most 6 legs, the same budget, no file over 120 s |
| lint | 23 parts in one job | 1 job, 126 s | 2 to 3 jobs: oxlint; `dead` with `promise-types`; the rest. Later, per package. |
| typecheck | | 1 job | 1 job, unchanged (25 s warm) |

- **Per-run cap: about 14 jobs at most.** A full selection uses them all. A small kalfa PR uses about 4 or 5. Two full
  PRs and the queue then fit under 20 most of the time. A guess, about 70% sure: it rests on the 15% average load and
  on peaks of 13 overlapping runs.
- **How to split the long poles:** split each file over 120 s by law groups into 2 to 4 files, starting with
  MemoryRepository, SettingGroup.disk, box, the boxrm family, loosening, caps and plancheck.draft. Also add a check
  (`shard-rows.ts` already checks rows) that fails a file whose full-depth row passes the file cap. A single law over
  the cap is the depth question in section 3, and cannot be split this way. A run of the same file on several legs
  with `-t` patterns was rejected as fragile.
- **Caching:** do not add a pnpm store cache (measured, `.github/actions/pnpm/action.yml`). Try a `node_modules` cache
  keyed by the lockfile only as part of ticket 6, measured against the 11 s install. There are no build outputs to
  share: tests run from source. Use a shallow checkout everywhere except the jobs that diff (`changes`, and leg 1's
  `edges.ts`).
- **Order:** fold `select` into `changes` (it already installs for sizing), so the tooling legs start with the next
  legs at about +38 s.
- **Matrix from the selection:** already done for `next` in `legs.ts`. Use the same `fewest` for tooling, with its
  limit lowered from 830 s to the shared budget.
- **Merge queue rerun versus reuse:** a test's result can change between the PR's tested tree and the group's tree
  only if its import closure holds a file that differs between them. Those files are main's diff from the PR's
  tested base to the group's base. Rules:
  - When the group's tree and base match a record, run nothing, as today.
  - Otherwise, rerun the tests reached both by the PR's own diff and by main's diff (`B1..B2`), plus every test when
    `B1..B2` touched a trigger.
  - A test reached only by `B1..B2` was tested green on main by the queue run that moved main.
  - Always rerun lint and typecheck: they are whole-repo and cheap after ticket 5.
- **The scheduled full run:**
  - With the long poles split and 10 balanced legs, the 5 slots give about 2 waves of 9 to 10 min: about 19 to 20 min,
    against 20 to 23 min today. Slots, not leg count, bound it.
  - Raising `MAIN_SLOTS` to 8 or 10 would make it about 11 to 13 min. **That is an owner call** (the shared-slots rule
    in `scheduled.yaml`). It is safe only after tickets 1 to 3 cut the PR load.

### Expected wall time

Today's numbers are measured from the runs named. The "after" numbers are estimates, about 65% sure: they model the
leg wall time from file seconds divided by about 2 effective workers, plus about 70 s of fixed cost.

| Case | Today (measured) | After tickets 1 to 5 | After ticket 6 too |
|---|---|---|---|
| Small kalfa PR (run 46189978206, 29 next files plus 2 tooling legs) | **786 s** (13 min); bound by `next (1)` at 643 s | about 3 to 3.5 min, bound by lint | about 1.5 to 2 min |
| PR selecting everything (8 runs above) | **800 to 1330 s**, p50 about 1010 s; bound by a related leg at 800 to 1070 s | about 5 min (8 next legs, 6 tooling legs, no file over 120 s) | about 4 min |
| Merge queue run, main moved | **488 to 760 s** | about 2 to 2.5 min (lint, typecheck and a few tests) | about 1 to 1.5 min |
| Merge queue run, record matched | 57 s | 57 s | about 30 s |
| Scheduled full run | **1199 to 1369 s** | about 19 to 20 min at 5 slots; about 12 min at 8 slots (owner call) | same |

## 5. Tickets, biggest wall-time win first

Each ticket gives the p50 / p95 I expect after it, for a ready PR, ready to green, and for the queue, entering to
merged. Today they are 13.1 / 17.9 and 10.4 / 16.8 min.

### Ticket 1: break the long poles, and size by the right rows

- **What:**
  - Land PR 2414.
  - Re-measure MemoryRepository (558 s now, not 263.9).
  - Split every merge-line file over 120 s at full depth into law-group files.
  - Make `shard-rows.ts` fail a full-depth row over the cap and a merge-line test file with no row.
- **Files:** `kalfa/git/src/MemoryRepository.test.ts`, `kalfa/config/src/SettingGroup.disk.test.ts`,
  `.agents/skills/lead/scripts/{box,boxrm,boxrm.storage,boxrm.guards,loosening,leakgrep.patches}.test.ts`,
  `.agents/skills/plan/scripts/plancheck.draft.test.ts`, `scripts/caps.test.ts`, `vitest.shards.full.json`,
  `.github/ci/shard-rows.ts`.
- **Win:** every queue run sampled and every small kalfa PR was bound by one next leg of 434 to 696 s.
- **Expected after:** PR about 11 / 16 min (tooling still bounds full runs); queue about 6 / 9 min.
- **Risk:** low. A split changes no law. A file's shared setup now runs once per file, which costs some seconds.
  **Overlap:** builds on PR 2414 and must not fight its rows.

### Ticket 2: tooling legs sized like next, and select folded into changes

- **What:**
  - `related.ts` sizing uses the same budget as `legs.ts`.
  - `MOST_TOOLING` goes from 2 to 6.
  - `LIMIT_TOOLING` is used only as a time limit.
  - The select step moves into the `changes` job after the sizing install.
  - The `related` legs need only `changes`.
- **Files:** `.github/workflows/check.yaml`, `.github/ci/related.ts`, `.github/ci/workflow-lint.ts` and its
  `workflow-lint/related.ts` and `next-job.test.ts` rules, `.github/ci/required.mjs`.
- **Expected after:** PR about 5.5 / 8 min; queue about 5 / 7 min.
- **Risk:** medium. `workflow-lint.ts` pins the job shapes, and `ci-required`'s needs change. The 9-leg `max-parallel`
  guard in `related.ts` must allow the new count.

### Ticket 3: stop full selections that need not be full

- **What:**
  - `legs.ts` and `related.ts` always pass `--changed=<base>`, so `vitest.changed.ts` narrows package manifests, the
    lockfile and tsconfigs. Raw `isTrigger` then forces the full list only for the triggers it cannot narrow.
  - With issue 2425, `.oxlintrc.json`, `oxlint-plugins/**` and `layer-rules.json` leave `forceRerunTriggers`.
- **Files:** `.github/ci/legs.ts`, `.github/ci/proof.ts` (`isTrigger`), `.github/ci/related.ts`, `vitest.config.ts`,
  plus issue 2425's files (`oxlint-plugins/lint.ts`, per-package `.oxlintrc.json`).
- **Expected after:** 7 of 9 sampled PRs stop being full, and runner peaks drop. PR about 4 / 7 min; queue about
  4.5 / 7 min.
- **Risk:** medium to high. A narrowing bug skips a test that should run. The scheduled full run is the backstop.
  **Overlap:** issue 2425 is the lint half, and the running audit of full-suite triggers should own the trigger list.
  This ticket is only "CI lets the provider narrow". Settle the doubt in section 2 first.

### Ticket 4: the merge queue reuses the PR's results

- **What:** on no record match, select the tests reached by both the PR's diff and main's diff since the PR's tested
  base, plus all of them when main's diff hit a trigger. The record already holds the trees, so it adds only the PR's
  base.
- **Files:** `.github/ci/changes.mjs` (`record`, `matched`), `.github/ci/legs.ts`, `.github/ci/related.ts`,
  `.github/workflows/check.yaml`.
- **Expected after:** queue about 3 / 5 min; the PR is unchanged.
- **Risk:** medium. This is a correctness argument: a test reached by neither diff, or only by main's, keeps a known
  result. Flaky tests then show only on main's full run. **Overlap:** issue 2339's review gate also lands in
  `ci-required` on `merge_group`, so order the two or pair them.

### Ticket 5: lint off the critical path

- **What:**
  - Split `pnpm lint` into 2 or 3 jobs (oxlint; `lint:dead` with `lint:promise-types`; the rest) by its own
    `parallel.ts` part times: 23 parts and 510 CPU-seconds on 4 cores.
  - Then, with issue 2425, lint per package on the PR, and keep the whole-repo passes in the queue.
- **Files:** `package.json` scripts, `oxlint-plugins/parallel.ts`, `.github/workflows/check.yaml`,
  `.github/ci/workflow-lint.ts`.
- **Expected after:** PR about 3 / 5 min; queue about 2 / 3.5 min.
- **Risk:** low for the split. Medium for whole-repo rules moving to the queue: a dead export would show only at queue
  time. **That is an owner call.**

### Ticket 6: the floor, for the 1-minute target

- **What:**
  - Each leg selects its own files from a small fixed matrix, so no `changes` job sits ahead of the tests.
  - A `node_modules` cache keyed by the lockfile, or a runner image, measured against today's 20 s for pnpm and
    install.
  - A shallow, sparse checkout outside the diffing jobs.
  - A per-law budget on the PR.
  - `MAIN_SLOTS` raised for the scheduled run.
- **Files:** `.github/workflows/check.yaml`, `.github/actions/pnpm/action.yml`, `.github/ci/legs.ts`,
  `.github/ci/changes.mjs`, `.github/ci/workflow-lint.ts`, `.github/workflows/scheduled.yaml`.
- **Expected after:** small kalfa PR about 1.5 to 2 / 3 to 4 min; queue about 1 to 1.5 / 2.5 min. Under 1 min only
  for PRs with no law over about 20 s.
- **Risk:** high. A fixed matrix starts idle legs. The law budget and the slots are owner calls.

## What this study cannot tell us

- The GitHub latency from push to run created, and from queue green to merged, is not in the jobs API. I did not
  measure it.
- Every "after" number is a model, about 65% sure. Its doubts:
  - Splitting files helps only as much as the workers run them in parallel. Today a leg gets about 1.8 times
    parallelism from 3 workers.
  - The 14-job cap is a guess. It rests on one evening's load.
- The narrowing doubt in section 2 (about 75% sure) needs one `vitest list --changed` run on PR 2405's merge commit.
- Whether `maxWorkers` 4 on the 4-vCPU runner helps or makes timing-sensitive laws flaky: not tried.
- A `node_modules` cache was not measured. The existing measurement covers only the pnpm store.
- The sample is 31 runs from one evening, 2026-11-28, with a heavy kalfa package wave. A quieter day may queue less.
