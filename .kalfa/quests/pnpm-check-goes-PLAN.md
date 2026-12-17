# Plan: ticket 3662, `pnpm check` goes and the two kept tests move into their packages

Ticket https://github.com/kamp-us/tea-fabrika/issues/3662. Spec https://github.com/kamp-us/tea-fabrika/issues/3649,
detail https://github.com/kamp-us/tea-fabrika/issues/3614 (its "Answer" comment of 2026-12-15 is the contract).
Version: today's tooling (root configs, `.github/`, `kalfa/`), plus one `fabrika/` test file moved. Branch
`fabrikalfa/pnpm-check-goes`, read against `origin/main` at `7cd0ceb`, which holds the blocker
https://github.com/kamp-us/tea-fabrika/issues/3658 as `7362cc9`. Installed (lockfile): turbo 2.11.14, vitest 5.1.2,
pnpm 12.26.0, `@alchemy.run/cloudflare-runtime` 2.0.0-beta.85 (patched). No `node_modules` on this box, so no command
below was run while planning.

**C9 is in.** The lead kept call C9 (drop `repo` from 30 packages' `--exclude` globs) in this pull request: this
ticket is what makes a later `*.repo.test.*` file run nowhere. Everything else follows the ticket.

## The answer

- 18 `*.repo.test.ts` files exist on main, not 19: `reach.repo.test.ts` and the root `reach` script already went in
  `7362cc9`. 16 are deleted, 2 move. There is no `//#reach` turbo task and no `reach` step on main today, so the
  ticket's `reach` items need no work.
- The two kept tests become plain package tests by a `git mv` that drops `.repo` from the name. Each package's
  `turbo.json` then lists, as `$TURBO_ROOT$/...` inputs, the files outside the package that decide its result.
- Both layers of "did it rerun" must agree. Turbo decides whether the task runs; inside it, Vitest's `changed` mode
  decides which files run. Every outside input listed below is also in the shared Vitest base's
  `forceRerunTriggers` (`kalfa/quality/src/vitest/Base.ts`: `**/turbo.json`, `**/pnpm-workspace.yaml`,
  `**/patches/**`, and Vitest's default `**/package.json/**`). So a turbo rerun runs every test file of the package,
  the kept one included. No Vitest config changes.
- Gone: the root `check` script, the Vitest `repo` project, turbo's `//#check`, the `check` step in `check.yaml`, the
  `repo` run in its `whole-repo times` step, `check` in `scheduled.yaml`'s test leg, and the `pnpm check` lines in
  `AGENTS.md` and `README.md`.
- `kalfa/effect-peers` goes whole: its 10 files, the `effect-4.2.0` catalog, its workspace glob, its boundary rows and
  its project line in the root Vitest config. `pnpm install` rewrites the lockfile.

## How others do it

- **Turborepo.** Its docs say a root task (`//#task`) is for work that truly belongs to no package and is a cache
  "deopt": prefer package tasks, each with its own `inputs`
  (https://turborepo.com/docs/crafting-your-repository/configuring-tasks, "Registering Root Tasks"). A package task
  that reads a file outside the package names it with `$TURBO_ROOT$`
  (https://turborepo.com/docs/reference/configuration#inputs). From memory, not fetched this session. This repo
  already does it four times (`scripts/turbo.json`, `kalfa/program/turbo.json`, `kalfa/github/turbo.json`,
  `kalfa/effect-peers/4.2.0/turbo.json`), including a glob (`$TURBO_ROOT$/tsconfig*.json`).
- **`--affected` reads task inputs.** The root `turbo.json` sets `futureFlags.affectedUsingTaskInputs`, so CI's plan
  job (`turbo run test --affected --dry=json`) picks a task when a file in its `inputs` changed, outside inputs
  included. That is what makes the CI plan pick the moved `split` test on a `turbo.json` change. Evidence E4 proves it.
- **Vitest.** `forceRerunTriggers`: a changed file matching one reruns every test file
  (https://vitest.dev/config/#forcereruntriggers). Our base adds the repo's rule files to Vitest's defaults.
- **Decision 0098** (each package owns its own tests and config) and **0099** (Turborepo picks the tasks a change
  reaches) are why the tests move into packages instead of staying in a root project.
- **Effect peers.** Effect's own packages declare `^` on a minor and do not test the bottom of the range. The ticket's
  answer took that trade; this plan does not reopen it.

## Calls

Each call is stated once, here. The files table and slices cite these ids.

- **C1. New names.** `.github/ci/split.repo.test.ts` → `.github/ci/split.turbo.test.ts` (it runs the real `turbo`).
  `fabrika/apps/fabrika/src/exam/alchemy-lifecycle.repo.test.ts` → same folder, `alchemy-lifecycle.test.ts`. Both by
  `git mv`, so history follows. 90% sure; any name without `.repo.`, `.visual.` or `.integration.` works.
- **C2. `split` keeps W1 only.** Delete W2 whole, the `yaml` import and the `readFileSync` import that only W2 used.
  Rewrite W1's plant comment, since its plant named `kalfa/effect-peers`: the new plant is P1 below. Header comment
  drops "W2" and the plan path. 95%.
- **C3. `alchemy-lifecycle` keeps the lifecycle test only.** Delete the `"format: ..."` test whole, plus the imports
  only it used (`createHash`, `existsSync`, `join`) and `ROOT`. 95%.
- **C4. `split`'s outside inputs.** W1 runs `turbo run test --dry=json` over the whole workspace and checks task ids,
  commands and units. What decides those: every `turbo.json`, every `package.json` (scripts and workspace
  dependencies), and `pnpm-workspace.yaml` (which folders are packages). Not the lockfile: W1 reads no hash. So
  `.github/ci/turbo.json`'s `test.inputs` becomes:

  ```jsonc
  [
    "$TURBO_DEFAULT$",
    "$TURBO_ROOT$/pnpm-workspace.yaml",
    "$TURBO_ROOT$/**/turbo.json",
    "$TURBO_ROOT$/**/package.json",
    "!$TURBO_ROOT$/**/node_modules/**",
    "!$TURBO_ROOT$/frozen/**",
  ]
  ```

  85% sure the two negations work with `$TURBO_ROOT$`; E1 checks it in the dry run's `inputs` list. If they do not,
  the fallback is to list `$TURBO_ROOT$/{kalfa,fabrika,fabrikalfa,scripts,.agents,.github}/**/package.json` and the
  same for `turbo.json`, plus the two root files, and say so in the pull request.

- **C5. `alchemy-lifecycle`'s outside input.** The test loads the installed, patched runtime from `node_modules`. The
  one tracked file outside the package that decides it is the runtime's patch. New file
  `fabrika/apps/fabrika/turbo.json`:

  ```json
  {
    "$schema": "../../../node_modules/turbo/schema.json",
    "extends": ["//"],
    "tasks": {
      "test": {
        "inputs": [
          "$TURBO_DEFAULT$",
          "$TURBO_ROOT$/patches/@alchemy.run__cloudflare-runtime@*.patch"
        ]
      }
    }
  }
  ```

  A glob on the version, so an Alchemy bump that renames the patch keeps matching. Only the runtime patch: the test
  exercises `Runtime`, `Workerd`, `Docker` and `Storage` from `@alchemy.run/cloudflare-runtime`, not the
  `@alchemy.run/cloudflare` patch (P16, port reservation). Turbo may already see a patch change through the lockfile's
  `patch_hash`, but only after `pnpm install`; the explicit input also covers an edited patch before install. 85%.

- **C6. `check.yaml`.** Delete the `check` step and its 3 comment lines (lines 236 to 241). In `whole-repo times`,
  delete the `vitest run --project repo ...` line (266) and keep its forced typecheck. In the checks job's
  `fast times` step, drop the `--files "$RUNNER_TEMP/repo.json"` argument: `fast-times.ts` still reads the turbo run
  summaries, and the file it named is never written now. Fix the comments that name the check task or the `repo`
  project (215 to 217, 258 to 259) and the "each low-end task its own" clause (152 to 153). Everything else in the
  fast-times table stays for https://github.com/kamp-us/tea-fabrika/issues/3663. 85%.
- **C7. `scheduled.yaml`.** `TASKS` becomes `${{ matrix.shard == 'test' && 'test' || format('test:{0}', matrix.shard) }}`.
  The step quotes `"$TASKS"` and drops its `shellcheck disable` line, since it now holds one word. Fix the comments at
  lines 14 and 100 ("and the root check") and line 115 (names the deleted `depth.repo.test.ts`; say "the shared
  Vitest base" instead). 90%.
- **C8. What else goes with `effect-peers`** ("whatever only it used"). In `pnpm-workspace.yaml`: the two comment
  lines and the `kalfa/effect-peers/*` glob (lines 5 to 7), the build pin's comment (lines 107 to 109), which
  becomes "A minor bump moves this, every @effect/* above and in `overrides`, and `catalogs.peers` in one pull
  request.", and the whole `effect-4.2.0` catalog with its comment (lines 148 to 152). In `boundary-rules.json`: the
  `kalfa-effect-peers` part and its `libraries` row. In `vitest.config.ts`: its project line and comment. In
  `kalfa/program/vitest.config.ts`: the comment clause about the low-end run. The `peers` catalog stays: published
  packages still declare it. 90%.
- **C9. Drop `repo` from every package's test exclude.** 30 `package.json` files carry
  `vitest run --exclude '**/*.{visual,repo}.test.*'`. With the kind gone, a file someone names `*.repo.test.ts` later
  would run nowhere and pass silently. Each becomes `--exclude '**/*.visual.test.*'`. In this pull request (the lead's call, 80%).
- **C10. `.github/ci` dependencies.** After the deletes, nothing in `.github/ci` imports `picomatch`, `yaml` or
  `@types/picomatch` (checked file by file; `folders.ts`, `folders.test-support.ts`, `folders.repo.test.ts`,
  `workspace.repo.test.ts` and W2 were the only users). Remove all three from `.github/ci/package.json`. Keep the rest:
  `oxc-parser`, `esbuild` and `@stryker-mutator/instrumenter` still have users that 3663 and 3665 delete. 90%.
- **C11. Comments in kept files that name a deleted file** are fixed in the same slice as the delete:
  `.github/ci/split.test.ts` line 9 (names `split.repo.test.ts`: point at the new name), `.github/ci/mutants.ts` line 6
  and `.github/ci/mutants.test.ts` line 10 (name `mutants.repo.test.ts`: drop the reference). Comments that name
  `//#check` inside files 3663 deletes whole (`.github/ci/fast-times.ts` line 129) are left to it. 90%.
- **C12. Root `vitest.config.ts` stays** as the place `vitest run <path>` resolves a file's project. Only its header
  comment, the `repo` project and the effect-peers line change. Its destructuring of `changed` stays, with the
  comment's reason reworded: a hand run from the root should run every file it is given. 90%.
- **C13. CI time is measured by a fair A/B, not against history.** Recent pull request runs on main are mostly
  docs-only (about 2 minutes each, runs 50046884577 to 50002708985), so history has no fair "typical code change". See
  E6. 80%.

## One value, traced

The plant P1 below, one line in `kalfa/program/turbo.json`, followed through a pull request run:

1. The diff touches `kalfa/program/turbo.json`, a file outside `.github/ci`.
2. CI's plan job runs `turbo run test --affected --dry=json`. With `affectedUsingTaskInputs`, turbo matches the file
   against each task's inputs. `@tea-fabrika/ci#test` lists `$TURBO_ROOT$/**/turbo.json` (C4), so it is affected.
   Without C4 it would not be: `@tea-fabrika/ci` does not depend on `@kalfa/program`.
3. `split.ts` puts `@tea-fabrika/ci#test` in a test job. Its hash differs from main's, so the remote cache misses
   and turbo runs `vitest run --exclude '**/*.visual.test.*'` in `.github/ci`.
4. Vitest's `changed` mode lists files changed since `TURBO_SCM_BASE`. `kalfa/program/turbo.json` matches the base's
   `**/turbo.json` trigger, so every test file in the package runs, `split.turbo.test.ts` included.
5. W1 runs `pnpm exec turbo run test --dry=json` from the root (nested turbo, as `//#check` already did on main).
   `@kalfa/program#test` now depends on `@kalfa/program#typecheck`, so one unit holds two script tasks.
6. W1's "no unit holds more than one task" fails, the job is red, and `ci-required` is red. A cache replay would have
   been green: that is the difference this ticket buys.

## Laws

No new test code (spec, "Seam 1" and "Seam 3"). The two laws are the kept tests, unchanged in what they assert. The
evidence rows run in the pull request and are shown there, never committed. Plants are made in a scratch commit on a
local branch named `t3662-plant`, never pushed, then dropped.

| id  | kind                                                            | what holds                                                                                                                                                                                                                                                                                                                                                                       | plant that turns it red                                                                                                                                                                                   |
| --- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | test, `.github/ci/split.turbo.test.ts` W1                       | On the real repo, `split` over `turbo run test --dry=json` covers every script task once, and no unit holds more than one task.                                                                                                                                                                                                                                                  | **P1**: in `kalfa/program/turbo.json`, `"test": { "dependsOn": ["$TURBO_EXTENDS$", "typecheck"], ... }`. Red: the program unit holds 2 tasks.                                                             |
| L2  | test, `fabrika/apps/fabrika/src/exam/alchemy-lifecycle.test.ts` | Alchemy's patched runtime reports spawn pids, replacement delays 250/500/1000 ms and the `intensity` stop; scope close cancels recovery.                                                                                                                                                                                                                                         | **P2**: delete the `RuntimeLifecycle` export hunk from `patches/@alchemy.run__cloudflare-runtime@2.0.0-beta.85.patch`, `pnpm install`. Red: "the installed Alchemy runtime lacks the P12 lifecycle hook". |
| E1  | run                                                             | `pnpm exec turbo run test --dry=json` lists `@tea-fabrika/ci#test` and `@kampus/fabrika#test`. The first's `inputs` include the root `turbo.json`, `kalfa/program/turbo.json` and `pnpm-workspace.yaml` (however turbo spells the path), and no path under `node_modules/` or `frozen/`. The second's include the runtime patch.                                                 | Remove C4's or C5's input line: the outside paths vanish from `inputs`.                                                                                                                                   |
| E2  | run                                                             | With a warm cache, P1 alone makes `@tea-fabrika/ci#test` MISS and L1 run and fail. Same plant with C4's outside lines removed: HIT, green, stale.                                                                                                                                                                                                                                | The second row is the plant: it shows the input is what reruns it.                                                                                                                                        |
| E3  | run                                                             | With a warm cache, one comment line added at the top of the runtime patch (before its first `diff --git`) makes `@kampus/fabrika#test` MISS in `--dry=json`. Same plant with C5's input removed: HIT. Then P2 runs L2 red.                                                                                                                                                       | The C5-removed row is the plant.                                                                                                                                                                          |
| E4  | run                                                             | On the P1 scratch commit, `TURBO_SCM_BASE=HEAD~1 pnpm exec turbo run test --affected --dry=json` lists `@tea-fabrika/ci#test`.                                                                                                                                                                                                                                                   | Remove C4's `**/turbo.json` line: the task drops out of the list.                                                                                                                                         |
| E5  | run                                                             | `pnpm exec turbo run check` fails with turbo's "could not find task"; `git ls-files '*.repo.test.*'` prints nothing; `git grep -nE 'pnpm check\|--project repo\|//#check\|effect-peers' -- ':!frozen' ':!.kalfa/quests' ':!.kalfa/decisions' ':!pnpm-lock.yaml'` prints only `.github/ci/fast-times.ts` (3663's) and `.github/ci/split.test.ts`/`times.test.ts` fixture strings. | Leave any one item from the files table undone.                                                                                                                                                           |
| E6  | run                                                             | A typical pull request's CI time stays within 10%: median of 3 on each side, see below.                                                                                                                                                                                                                                                                                          | n/a (a measure, not a law).                                                                                                                                                                               |
| E7  | run                                                             | `pnpm install --frozen-lockfile`, `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --affected` all pass; the last includes both moved tests.                                                                                                                                                                                                           | n/a.                                                                                                                                                                                                      |

E2 and E3 run with `KALFA_QUALITY_VITEST_DEPTH` and `FABRIKA_TEST_DEPTH` unset (fast depth, as CI's pull request
runs), so Vitest's `changed` mode is on and step 4 of the trace is really exercised. The pull request shows, for each
row, the `cache.status` from `--dry=json` and the Vitest line that names the kept file.

**Why no generators.** L1 reads the one real repo by design; its generated twin already exists in
`.github/ci/split.test.ts` (fast-check over made-up graphs). L2 already draws its worker name with fast-check. The E
rows each check one fixed fact. No law here needs a class of inputs the existing ones miss.

### E6: how CI time is checked

1. Two scratch branches: `t3662-ci-base` from the pull request's merge base on main, and `t3662-ci-head` from the pull
   request's head once it is green. Each opens as a draft pull request titled "t3662 CI time, do not merge".
2. On each, three commits, pushed one at a time, each waiting for its `check` run to finish (the workflow cancels an
   older run on a new push): commit k adds one comment line `// t3662 time k` to
   `fabrika/programs/counter/src/program.ts`. Same three plants on both sides, so turbo's hashes are fresh on both.
3. Time per run: the `ci-required` job's `completed_at` minus the run's `run_started_at`
   (`gh api repos/kamp-us/tea-fabrika/actions/runs/<id>/jobs`). Median of 3 per side.
4. Passes when head's median is at most 1.10 × base's. Both medians and the 6 run URLs go in the pull request body.
5. Close both draft pull requests. A cloud box cannot delete branches; the pull request body names the two left behind.

A counter change does not reach `kalfa/`, so this measure does not include the saving from the dropped low-end
tasks; that would only make head faster. Cost: CI minutes only, no paid model run, about 2 agent hours of waiting.

## Files

"Product lines expected": `-n` deleted, `+n` added, `~n` changed. Deletes are counted on main at `7cd0ceb`.

### Deleted (29 files, 7,210 lines)

| file                                                                                                                                                                                                                     | lines  | why                                                           |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ | ------------------------------------------------------------- |
| `.github/ci/changesets.repo.test.ts`                                                                                                                                                                                     | -432   | CI-shape rule                                                 |
| `.github/ci/depth.repo.test.ts`                                                                                                                                                                                          | -515   | CI-shape rule                                                 |
| `.github/ci/folders.repo.test.ts`                                                                                                                                                                                        | -94    | CI-shape rule (dead globs)                                    |
| `.github/ci/folders.ts`                                                                                                                                                                                                  | -147   | only `folders` tests used it                                  |
| `.github/ci/folders.test.ts`                                                                                                                                                                                             | -426   | tests `folders.ts`, which goes                                |
| `.github/ci/folders.test-support.ts`                                                                                                                                                                                     | -163   | only `folders` tests used it                                  |
| `.github/ci/integration-split.repo.test.ts`                                                                                                                                                                              | -99    | CI-shape rule                                                 |
| `.github/ci/jobs.repo.test.ts`                                                                                                                                                                                           | -153   | CI-shape rule                                                 |
| `.github/ci/lint.repo.test.ts`                                                                                                                                                                                           | -242   | CI-shape rule                                                 |
| `.github/ci/mutants.repo.test.ts`                                                                                                                                                                                        | -23    | CI-shape rule (`mutants.ts` itself stays for 3665)            |
| `.github/ci/release.repo.test.ts`                                                                                                                                                                                        | -153   | CI-shape rule                                                 |
| `.github/ci/workspace.repo.test.ts`                                                                                                                                                                                      | -207   | CI-shape rule                                                 |
| `.github/ci/gate.repo.test.ts`                                                                                                                                                                                           | -1,262 | tests the gate (`gate.mjs` stays for 3663)                    |
| `.github/ci/scheduled.repo.test.ts`                                                                                                                                                                                      | -71    | tests the broken-main report (`scheduled.mjs` stays for 3663) |
| `.github/ci/fast-times.repo.test.ts`                                                                                                                                                                                     | -1,130 | tests the fast-times table (`fast-times.ts` stays for 3663)   |
| `fabrika/apps/fabrika/src/exam/rows.repo.test.ts`                                                                                                                                                                        | -228   | dead                                                          |
| `fabrika/apps/fabrika/src/exam/rows.test-support.ts`                                                                                                                                                                     | -112   | only `rows.repo.test.ts` used it                              |
| `kalfa/records/src/Records.repo.test.ts`                                                                                                                                                                                 | -68    | reads this repo's real records                                |
| `kalfa/records/src/cli.repo.test.ts`                                                                                                                                                                                     | -77    | reads this repo's real records                                |
| `kalfa/effect-peers/4.2.0/package.json`, `tsconfig.json`, `turbo.json`, `vitest.config.ts`, `src/LowEnd.repo.test.ts`, `src/LowEnd.test.ts`, `src/LowEnd.ts`, `src/Run.ts`, `src/config.test.ts`, `src/version.setup.ts` | -1,608 | the package goes whole                                        |

### Moved and changed

| file                                                                                             | product lines expected | calls  |
| ------------------------------------------------------------------------------------------------ | ---------------------- | ------ |
| `.github/ci/split.repo.test.ts` → `.github/ci/split.turbo.test.ts`                               | about -35, ~4          | C1, C2 |
| `fabrika/apps/fabrika/src/exam/alchemy-lifecycle.repo.test.ts` → `.../alchemy-lifecycle.test.ts` | about -20              | C1, C3 |

### New

| file                              | product lines expected | calls |
| --------------------------------- | ---------------------- | ----- |
| `fabrika/apps/fabrika/turbo.json` | +10                    | C5    |

### Edited

| file                                                                                                                                                                                                                                                                                                                                                    | product lines expected | what                                                       | calls   |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ---------------------------------------------------------- | ------- |
| `.github/ci/turbo.json`                                                                                                                                                                                                                                                                                                                                 | ~1, +6                 | `test.inputs`                                              | C4      |
| `.github/ci/package.json`                                                                                                                                                                                                                                                                                                                               | -3                     | drop `picomatch`, `yaml`, `@types/picomatch`; exclude glob | C9, C10 |
| `.github/ci/split.test.ts`                                                                                                                                                                                                                                                                                                                              | ~1                     | comment                                                    | C11     |
| `.github/ci/mutants.ts`, `.github/ci/mutants.test.ts`                                                                                                                                                                                                                                                                                                   | ~2                     | comments                                                   | C11     |
| `package.json` (root)                                                                                                                                                                                                                                                                                                                                   | -1                     | `check` script                                             |         |
| `turbo.json` (root)                                                                                                                                                                                                                                                                                                                                     | -31                    | the `//#check` task (lines 17 to 47)                       |         |
| `vitest.config.ts` (root)                                                                                                                                                                                                                                                                                                                               | -3, ~6                 | `repo` project, effect-peers line, header comment          | C8, C12 |
| `.github/workflows/check.yaml`                                                                                                                                                                                                                                                                                                                          | -7, ~8                 | `check` step, `repo` run, `--files` argument, comments     | C6      |
| `.github/workflows/scheduled.yaml`                                                                                                                                                                                                                                                                                                                      | -1, ~5                 | `TASKS`, quoting, comments                                 | C7      |
| `pnpm-workspace.yaml`                                                                                                                                                                                                                                                                                                                                   | -9, ~2                 | glob, catalog, comments                                    | C8      |
| `boundary-rules.json`                                                                                                                                                                                                                                                                                                                                   | -5                     | part and library row                                       | C8      |
| `kalfa/program/vitest.config.ts`                                                                                                                                                                                                                                                                                                                        | ~2                     | comment                                                    | C8      |
| `pnpm-lock.yaml`                                                                                                                                                                                                                                                                                                                                        | about -60              | rewritten by `pnpm install`, never by hand                 | C8, C10 |
| 29 more `package.json` files: `fabrika/apps/fabrika`, `fabrika/packages/{libfabrika,tuval,vitest}`, `fabrika/programs/{chaos,checklist,counter,inbox,pipeline,tezgah}`, `fabrikalfa/app`, `kalfa/{ci,cli,codehost,config,diagnostics,git,github,identity,ledger,markdown,permissions,program,quality,records,secrets,transport,turbo-cache}`, `scripts` | ~29                    | exclude glob                                               | C9      |
| `AGENTS.md`                                                                                                                                                                                                                                                                                                                                             | -1                     | the `pnpm check` line in "Checks" (line 52), nothing else  |         |
| `README.md`                                                                                                                                                                                                                                                                                                                                             | -1                     | the `pnpm check` line (line 34)                            |         |

Nothing in `frozen/`, `.kalfa/quests/` or `.kalfa/decisions/` changes. The two lanes beside this one
(https://github.com/kamp-us/tea-fabrika/issues/3659, https://github.com/kamp-us/tea-fabrika/issues/3667) also edit
`AGENTS.md`; this ticket's one-line delete there merges cleanly beside their edits.

## Size

About 7,300 lines deleted, about 70 added or changed, 3 to 4 agent hours of build plus about 2 hours of E6 waiting.
Each slice is one commit and lands whole: after it, `pnpm install --frozen-lockfile`, `pnpm lint` and
`turbo run test --affected` pass.

1. **Move the kept tests.** C1 to C5: both `git mv`s, the W2 and hash-line deletes, both `turbo.json` inputs. Until
   slice 4, `pnpm check` still runs, now with 16 files. E1 to E4 can run from here.
2. **Delete the 15 CI-side, fabrika and records repo tests and their support.** The `.github/ci` files, the `rows`
   pair and the two records files from the files table, with C10 and C11.
3. **Delete `kalfa/effect-peers`.** C8, then `pnpm install` to rewrite the lockfile.
4. **`pnpm check` goes.** Root `check` script, root `//#check`, the `repo` project (C12), `check.yaml` (C6),
   `scheduled.yaml` (C7), `AGENTS.md`, `README.md`. E5 holds from here.
5. **The exclude glob.** C9.

Then E6 and E7 once, on the full branch.

## Words

No new domain words. Nothing in any glossary names the repo test, the low end or `pnpm check` (checked:
`rg -i "repo test|low end|effect-peers|whole-repo"` over every `GLOSSARY.md`, `.kalfa/glossary`, patterns, runbooks,
guidelines and skills).

## What this plan cannot tell us

- No command ran here: no `node_modules`. Whether `!$TURBO_ROOT$/...` negations work (C4) and whether
  `affectedUsingTaskInputs` honors `$TURBO_ROOT$` inputs (E4) are read from docs and this repo's usage, not run.
  E1 and E4 settle both in the first hour of the build.
- Vitest's `changed` mode with an uncommitted plant: I believe it counts working-tree changes, but the plan avoids the
  question by committing each plant on `t3662-plant`.
- C4 covers the files we thought W1 reads. A future change to how turbo builds its graph from another file (say, a
  root `package.json` field turbo starts reading) could replay W1 stale. The spec names this gap too.
- E6 measures one shape of change on one day's runners. GitHub runner time varies by a minute or more between runs,
  so a 10% bar on a run of about 5 minutes is near the noise; the median of 3 is the spec's own rule.

## Findings

Outside this ticket; proof given, nothing fixed.

- **The spec and ticket still name `reach`.** `reach.repo.test.ts`, the root `reach` script and its `check.yaml` step
  went in `7362cc9` (https://github.com/kamp-us/tea-fabrika/pull/3673; its diff deletes
  `.github/ci/reach.repo.test.ts`, 85 lines, and the `"reach"` script). There was never a `//#reach` turbo task on
  main at `7cd0ceb`. The spec's "19 files" is 18 today.
- **The spec says `ratchet.ts` is already gone; it is not.** `fabrika/apps/fabrika/src/exam/ratchet.ts` exists and
  `check.yaml` line 257 runs it in the "lists only shrink" step. Belongs to whichever ticket owns the ratchet's delete
  (the spec's "Greenfield and add-backs" section).
- **Stale comment.** `scripts/tsconfig.json` line 4 names `oxlint-plugins/duplicate-packages.repo.test.ts`, which no
  longer exists.
- **Root dev dependencies no root file imports.** The only root code files are `oxfmt.config.ts`,
  `stylelint.config.ts` and `vitest.config.ts`, yet the root `package.json` lists `yaml`, `fast-check`, `oxc-parser`,
  `esbuild`, `smol-toml` and `@effect/vitest`, among others. Some may serve root scripts or skills; not checked
  further. A fit for the spec's "the root depends on no internal package" follow-through or 3663.
- **3663 inherits:** `.github/ci/fast-times.ts` line 129's `//#check` comment, the `whole-repo times` step (now only a
  forced typecheck), and the `.github/ci` dependencies `oxc-parser` and `esbuild` that only `program.ts` and its test
  use. **3665 inherits:** `@stryker-mutator/instrumenter`, used only by `mutants.ts`.

## Open questions

None. C9 was answered by the lead: in this pull request.
