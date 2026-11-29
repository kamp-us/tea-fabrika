# RTFM audit: each tool's documented monorepo setup against our custom tooling, 2026-11-29

Read-only audit of `kamp-us/tea-fabrika` at `origin/main` `f35dc61` (2026-11-29). Every line count is from that tree. No file
was changed and nothing was run: the clone has no `node_modules`. One research agent per tool read that tool's primary docs.
The doc sites themselves (pnpm.io, vitest.dev, oxc.rs, typescriptlang.org, docs.github.com, stryker-mutator.io, rslib.rs,
turborepo.com) did not resolve from this session. So each agent read the same pages from the project's own docs source on
GitHub, at the commit named in its section. Each URL below is the page's public address.

This audit is input to `docs/monorepo-plan.md` (branch `fabrikalfa/monorepo-plan`). It builds on
[lint-audit-2026-11-29.md](../lint-audit-2026-11-29.md), which measured each lint part's run time.

## Answer first: the owner's bet

**The bet is mostly wrong as stated, and right in four places.**

- **Wrong for the core.** Most of our custom tooling is either:
  - built on the tools' own documented hooks: Vitest's `sequence.sequencer` and `experimental.vcsProvider`, and the single
    aggregating gate job that GitHub's docs prescribe for path-filtered required checks; or
  - doing a job that no tool here does: the laptop guard, the exact-version and reach lints, the 57 domain lint rules,
    issue reporting for scheduled runs, and the brain build.
- **Wrong about "at once".** No change below that is native to a tool's docs saves real CI minutes. Three of them cost
  minutes:
  - Vitest's own `--shard` makes the slowest scheduled leg about 290 s longer.
  - Plain `--changed` runs the full suite on every lockfile change.
  - Turborepo or `pnpm --filter "...[origin/main]"` selects almost everything, because the root `package.json` depends on
    12 internal packages and most of `next/` depends on `next/packages/libfabrika`.
- **Right in four places:**
  1. **`.oxlintrc.json` is 9,805 lines because we don't use oxlint's documented TypeScript config.** 76% of it is the same
     154 import bans copied up to 52 times. An `oxlint.config.ts` that names each ban once could take it to about 2,500
     lines (75% sure).
  2. **Stryker's incremental mode is switched on but forced off.** `.agents/skills/mutation/scripts/run.sh:110` sets
     `"incremental": true`. Line 117 passes `--force` unless `FINAL=0`, and nothing sets `FINAL=0`. About 1,700 lines of
     range, cache and gate code redo what incremental mode does natively.
  3. **Small runners and wrappers that the tool covers with one flag:** `oxlint-plugins/parallel.ts` (`pnpm run` with a
     regex) and `oxlint-plugins/format.ts` (`oxfmt -c`).
  4. **The frozen folders are carried through every config** even though CI runs none of their tests: 411 shard-table rows,
     about 270 oxlint config lines, 22 typecheck runs, and Stryker loading from `packages/pipeline/node_modules`.

**What can go.**

| Tier | Lines (code + tests + config) |
|---|---|
| Deletable now: the tool already does it, or the code is dead | about 2,800 |
| Deletable after configuring the tool the way its docs say | about 13,600, of which about 7,000 is the oxlint config |
| Not tool overlap; deletable only if the owner drops a policy | about 12,700, mostly `.github/ci/workflow-lint/` |

For scale: `oxlint-plugins/` is 40,108 lines, `.github/ci/` is 45,244, and `.agents/skills/mutation/scripts/` is 8,364.
Those three folders total about 93,700 lines. The RTFM part of the bet reaches about 18% of that, or about 31% if the
policy calls go too.

**Where the CI minutes actually go.** These numbers come from 18 green `check.yaml` runs (390 runner-minutes):

- The `related` tooling-test step: 45%.
- The `next` Vitest legs: 30%.
- Checkout and install: about 9%.
- Our orchestration (`changes`, `select`, `ci-required`): 4%.

The mutation workflow had 154 runs from 2026-11-11 to 2026-11-29: 36% failed, with a median of about 17 minutes per failed
run. The bet does not touch the biggest of these costs. The `related` step costs what it does because of which tests
`.github/ci/related.ts` selects, and no tool's config changes that.

## pnpm workspaces (12.16.1)

Docs read from `github.com/pnpm/pnpm.io` at `a0cd4ee` (2026-11-28), which is newer than 12.16.1.

**What the docs say.**

- Each package has its own scripts, and `pnpm -r run <script>` runs them in dependency order
  (https://pnpm.io/workspace-task-orchestration, https://pnpm.io/cli/recursive).
- `--filter "...[origin/main]"` picks changed packages and their dependents. Since 12.7.0 it diffs against the merge base,
  and a catalog bump counts as a change to every user of that catalog (https://pnpm.io/filtering).
- `pnpm run "/^lint:/"` runs every matching script, concurrently since 12.2.0, capped by `--workspace-concurrency`
  (https://pnpm.io/cli/run).
- `concurrencyGroups` (12.5.0) cap tasks of one group across every pnpm process that shares a `stateDir`.
- `pnpm pipeline` (12.4.0) runs affected tasks with a cache, and is marked experimental.

**What we do.**

- 45 workspace packages. Each has a `typecheck` script; none has a `test` or `lint` script.
- `lint` runs 23 parts through `oxlint-plugins/parallel.ts` (196 lines, test 203). 12 of those parts are already `lint:*`
  scripts.
- `scripts/typecheck.ts` plus `scripts/typecheck/` (1,128 lines) wraps `pnpm -r typecheck`.
- `--filter "[ref]"` is never used.

**What could go.**

- **Now:** `parallel.ts` and its test, **399 lines**.
  - Move the 11 inline parts into `lint:*` scripts.
  - `lint` then becomes `pnpm run --no-bail --workspace-concurrency=Infinity "/^lint:/"`.
  - About 1 agent hour, 0 CI minutes saved.
  - Lost: per-part timing and the end-of-run summary of each failure's last line.
  - 60% sure that `--aggregate-output` keeps output readable for a regex run inside one package.
- **After config, disputed:** the typecheck lock (`scripts/typecheck/Locks.ts`, `LocksFile.ts`, `LocksTest.ts`,
  `scripts/typecheck-lock.test.ts`), **1,212 lines**, via `concurrencyGroups`.
  - The TypeScript lane says keep it. See "Where the lanes disagree".
  - 50% sure; nobody ran `concurrencyGroups`.
- **Keep:**
  - `oxlint-plugins/exact-versions.ts` (160), `workspace-reach.ts` (147) and `package-deps.ts` (296). pnpm has no check
    for any of them.
  - `vitest.changed.ts` and `.github/ci/changes.mjs`. Neither rebuilds pnpm's package graph; both are finer than it.

**Input for the monorepo plan.** Per-package `test` scripts run with `--filter "...[origin/main]"` would be a step back
from Vitest's import-level `--changed`, not a step forward:

- `next/packages/libfabrika` alone has 270 test files, and most of `next/` depends on it.
- The root depends on 12 internal packages.

So a package-level filter would select most of the tests on most pull requests (90% sure). Per-package `typecheck` and
`lint` scripts are fine. Per-package test selection is not.

**Frozen folders.** Nothing outside the frozen trees depends on frozen code, except `@kampus/fabrika-design`, which
`next/` uses.

- `pnpm -r --filter '!{packages/*}' --filter '!{programs/*}' --filter '!{apps/*}' --filter @kampus/fabrika-design typecheck`
  would skip them.
- Or each frozen package could drop its `typecheck` script.
- 80% sure. The risk: a catalog bump such as `effect` could break frozen code unseen.

## Vitest (5.1.2)

Docs read from `github.com/vitest-dev/vitest` main at `c08e4db`, whose `package.json` says 5.1.2.

**What the docs say.**

- One root config with `test.projects`; the workspace file has been deprecated since 3.2. In 5.x inline projects inherit
  the root config and share one Vite server (https://vitest.dev/guide/projects).
- `--changed` follows the import graph. `forceRerunTriggers` defaults to `**/package.json` and the configs
  (https://vitest.dev/config/forcereruntriggers).
- `experimental.vcsProvider` (4.1.1) plugs in a source of changed files.
- `experimental.recordDependencies` (5.1.0) and `--since-last-run` (5.1.0) are experimental.
- `--shard` splits files into equal counts by a hash of the path, and results merge with `--merge-reports`
  (https://vitest.dev/guide/improving-performance).

**What we do.** These pieces are ours (lines are code + test):

- `vitest.config.ts` (365): projects per layer, plus four plugins.
- `vitest.changed.ts` (604 + 922): plugs in through `vcsProvider` and narrows lockfile, tsconfig and `package.json` changes.
- `vitest.hostrun.ts` (138 + 130): the laptop refusals.
- `vitest.shards.ts` (226 + 1,977): replaces the sequencer and splits by measured seconds.
- `vitest.shards.json` (701) and `vitest.shards.full.json` (347): the timing tables.
- `.github/ci/shard-rows.ts` (96 + 354).

Every CI call uses `--project`, and none uses `--merge-reports`.

**What could go.**

- **Now:** about **590 lines**, about 1 agent hour, 0 CI minutes, 90% sure:
  - 411 of the 699 rows in `vitest.shards.json` time `apps/`, `packages/` and `programs/` files that no CI job runs.
  - The lane code that serves them (`LANE`, `restLoads`, `inLaneStep`, `wall`, `WORKERS`, about 25 lines) and its tests
    (about 150 lines).
- **After a process change:** about **1,210 lines**, 3 to 4 agent hours, 70% sure:
  - Generate the timing table from the JSON reports the scheduled legs already upload. That removes about 700 lines of
    row-provenance tests in `vitest.shards.test.ts`, plus `shard-rows.ts` and its test.
  - This is the same work as issue #2479 (timings in the Actions cache, never in git).
  - `localLimits` in `vitest.config.ts` (about 60 lines) can become `maxWorkers: 3`, at the cost of no longer refusing
    `--maxWorkers=8`.
- **Keep:**
  - **The `Shards` sequencer.** A replay of the full-depth rows for the scheduled `next` files (312 files, 5 legs, 3
    workers) gives a slowest leg of 810 s with Vitest's hash split against 524 s with ours. For the tooling files on 2
    legs it is 529 s against 453 s.
  - **`vitest.changed.ts`.** Without it, every lockfile or tsconfig bump runs about 7,100 s of `next` files plus 2,700 s of
    tooling.
  - **The laptop guard.** It is the fix for a real incident.
  - **The `addWatchFile` plugins.** Adding a watched file this way is the dependency edge the docs themselves describe.

**Frozen folders.** They are already one inline `today` project that no CI call names. Only the 411 rows and the lane code
are left to cut.

## oxlint (1.90.0)

Docs read from `github.com/oxc-project/oxc-project.github.io` at `c36090d` (2026-11-26). Those pages describe 1.95.

**What the docs say.**

- The documented monorepo setup is nested configs: run `oxlint` once at the root, and each file uses the nearest
  `.oxlintrc.json` (https://oxc.rs/docs/guide/usage/linter/nested-config.html).
- Configs are not merged automatically. `extends` carries only `rules`, `plugins` and `overrides`, so `jsPlugins`,
  `ignorePatterns` and `options` are repeated in each config (60% sure for `jsPlugins` in 1.90).
- `-c` or `--disable-nested-config` turns nested lookup off.
- The config can also be a TypeScript file, `oxlint.config.ts` with `defineConfig`
  (https://oxc.rs/docs/guide/usage/linter/config.html).

**What we do.**

- **`.oxlintrc.json` (9,805 lines):** 136 `overrides` blocks over 63 different path sets, many of them cutting across
  folders.
  - 7,435 of those lines (76%) are `eslint/no-restricted-imports`: 765 bans, of which only 154 differ.
  - The cause: a later block that names a rule replaces that rule's options whole, so every block repeats the earlier
    bans.
  - `oxlint-plugins/config-blocks.test.ts` (980 lines) exists to catch a ban a later block dropped. Issue 2425 tracks the
    fix (see the lint audit).
- **`oxlint-plugins/lint.ts` (269 lines)** runs oxlint with `--config --disable-nested-config --no-ignore` on purpose,
  and adds:
  - the advice level
  - the shrink-only ledgers
  - the `.gitignore` check
  - the second run after `--fix`
  - the stale-warn check
  - the anti-slop lock

**What could go.**

- **After config:** about **7,000 lines** of config, 4 to 6 agent hours, 0 CI minutes, 75% sure.
  - Port to `oxlint.config.ts`, with each ban written once as a named constant and each block built from the names.
  - To settle it: port the import-ban blocks alone, then diff `--print-config` before and after.
  - `plant.ts`, `one-rule.test-support.ts` and `anti-slop.ts` read the JSON text and would have to read `--print-config`
    instead.
  - `config-blocks.test.ts` then shrinks (60% sure), but is not counted here.
- **Nested configs save about 0 lines, maybe fewer than 0** (80% sure):
  - The replace-whole rule still applies through `extends`.
  - Most blocks don't fit one folder.
  - Each nested config repeats `jsPlugins`.
  - They would undo the single-config guard in `lint.ts`.

  This is the one place where following the docs' monorepo page literally makes things worse.
- **Keep:**
  - The 57 custom rules (9,279 lines plus 1,704 of helpers). They encode Effect and domain rules that no built-in rule
    expresses. The lint audit already names the 8 that duplicate tsc, Effect's checker or an upstream rule.
  - `promise-types.ts`. It exists because `oxlint-tsgolint` was refused.
  - The advice level, the ledgers and the anti-slop lock. They are owner policy.

**Frozen folders.** 14 blocks (about 244 lines) cover only frozen paths, and 2 more cover a mix.

- One `ignorePatterns` entry for `packages/**`, `programs/**` and `apps/**` drops about 270 lines and lint work on those
  files.
- The cost is no lint on visual tryouts in today's app.
- 70% sure, about 1 agent hour.

## oxfmt (0.75.0)

**What the docs say.** The nearest config wins, `overrides` and `ignorePatterns` are per config, and CI runs
`oxfmt --check`. `-c` turns nested lookup off (https://oxc.rs/docs/guide/usage/formatter/config.html).

**What we do.**

- `.oxfmtrc.json` (51 lines) is already set up the way the docs describe.
- `oxlint-plugins/format.ts` (23 lines) only pins the root config, turns nested configs off and passes
  `--ignore-path=.gitignore`.

**What could go.**

- **Now:** `format.ts`, **23 lines**. Write `oxfmt -c .oxfmtrc.json --ignore-path .gitignore` in `package.json` instead
  (95% sure). The `format` script and the `lint` part that run it need the same one-line edit.
- Nothing else. For oxfmt the bet is already true.

## TypeScript (7.0.2, with @effect/tsgo 0.63.0)

Docs read from `github.com/microsoft/TypeScript-Website` (the Project References handbook page and the 5.6 notes),
`github.com/microsoft/typescript-go` (README and option sources) and `github.com/Effect-TS/tsgo` (README).

**What the docs say.**

- The documented monorepo setup is a solution `tsconfig.json` (`"files": []` plus `references`) and `tsc -b`.
  - Each referenced project sets `composite` and `declaration`.
  - Imports across projects load the emitted `.d.ts`, so no file is checked twice.
- TS 7 lists build mode and incremental as done. It adds `--builders` (projects at once, default 4) and `--checkers`
  (default 4).
- `effect-tsgo patch` rewrites `node_modules` so the stock compiler reports Effect diagnostics. Its README says nothing
  about build mode.

**What we do.**

- `pnpm typecheck` runs `scripts/typecheck.ts`, which takes a machine-wide lock (Mercurial-style pid, start time and child
  file), waits for any stray `tsgo`, and fixes a linked `node_modules`.
- It then runs `pnpm -r typecheck --incremental`: one `tsc --noEmit -p .` per package. Code is 870 lines, test layers 258,
  and tests 1,629.
- 55 tsconfigs total 1,889 lines. None uses `references` or `composite`, so `next/packages/libfabrika` is checked again in
  each of its 9 dependents.
- The 15 `kalfa/*/tsconfig.json` files are byte-identical, and 29 files restate the `@effect/language-service` block.
- CI typecheck takes 12.9 s cold and 3.7 s warm on the laptop (comment in `.github/workflows/check.yaml`).

**What could go.**

- **After config, without `-b`:** about **400 lines** of tsconfig.
  - Fold the 15 identical kalfa configs and the repeated plugin block into a shared base through `extends`, which is the
    documented way to share settings.
  - About 1 agent hour, 85% sure.
- **After moving to `tsc -b`:** about **110 more lines**.
  - The `CHECK` command, the `--tsBuildInfoFile` plumbing, the 45 per-package `typecheck` scripts, and an 11-path cache
    list.
  - 4 to 6 agent hours, a few seconds of CI.
  - Every library gains `composite` and `emitDeclarationOnly`.
  - `.github/ci` and `oxlint-plugins` include files outside their own folder, which a composite project forbids (90%
    sure).
  - 50% sure that Effect's checks still fire under `-b`. To settle it: plant one floating Effect in a referenced project
    and run `-b`.
- **Keep:**
  - The lock and the wait for other compilers. `--builders` and `--checkers` cap one process, not two worktrees.
  - The `node_modules` link fix. It is about worktrees, not TypeScript.

  A plain `flock` could replace about 340 lines of the lock (60% sure; macOS ships no `flock`).

**Frozen folders.** 22 small tsconfigs (126 lines) are type-checked in CI although CI runs none of their tests. Dropping
their `typecheck` scripts is the cheapest win here: about 0.5 agent hours, 85% sure it is safe.

Folding them under one reference is not possible as they are, because each needs its own `lib` and `jsx` settings.

## GitHub Actions

Docs read from `github.com/github/docs`.

**What the docs say.**

- A required check skipped by a path filter "will remain in a 'Pending' state", which blocks the merge
  (https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax).
- `merge_group` must trigger the required checks and takes no `paths` filter
  (https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#merge_group).
- A skipped job reports success (https://docs.github.com/en/pull-requests/reference/status-checks).

So the documented shape is one workflow with no path filter, job-level `if:`, and one aggregating job as the only required
check. `concurrency`, `setup-node`/`actions/cache`, reusable workflows, composite actions, dynamic matrices and job summaries
are the native building blocks.

**What we do.**

- `.github/workflows/` is 2,491 lines in 9 files.
- `check.yaml` (663 lines) already has the documented shape: `merge_group`, a `concurrency` group, one composite action
  (`.github/actions/pnpm`), a dynamic matrix, and one required gate job, `ci-required`.
- There is no pnpm store cache, on purpose. `.github/actions/pnpm/action.yml` records that a restore was slower than a
  download and that the stores went over the 10 GB limit.
- `.github/ci/` is 14,680 code lines and 30,564 test and fixture lines.

**What could go.**

- **Now, advice-only code that nothing reads:** **1,673 lines**, about 1 agent hour, 0 CI minutes, 80% sure:
  - `time-table.ts` (431 + 863). It reads the jobs API, and GitHub's UI and API already show job times.
  - `shard-times.ts` (64 + 131).
  - `copies.ts` (108 + 76).
- **After config:** **1,948 lines**, 3 to 4 agent hours:
  - `required.mjs` (114 + 404) becomes an `if:` over `needs.*.result`. Lost: the law "a skip passes only when `changes`
    said so", so a classifier bug would pass the gate (80% sure that loss is real).
  - `gate.mjs` (310 + 1,120) becomes cron plus `concurrency` without cancel. Lost: "skip a head already tested".
- **Keep:**
  - **The `changes` job and one gate.** This is the documented answer to path filters, not a fight with them. That is why
    `changes.mjs` exists.
  - **Its extras: the already-tested reuse, the comment-only probe (`program.ts`) and the display-only rule.** They save
    CI minutes; one merge group saved about 61 runner-minutes. Removing them would cost about 6 runner-minutes per `next`
    leg on merge groups (70% sure).
  - **`apt.sh`.** One pull request (696) lost 32 minutes to dead Ubuntu mirrors.
  - **`scheduled.mjs`'s issue reporting and the no-store-cache choice.**
- **Owner call, not tool overlap:**
  - **Most of `workflow-lint.ts` plus `workflow-lint/` (3,696 code, 7,446 test).** It pins our own conventions in about 22
    rule families. GitHub checks YAML syntax, not these, so no Actions setting replaces it. Keep the roughly 300 lines of
    gate-wiring laws in any case: a gate that forgets a job passes silently.
  - **The progress reporters** (`progress.ts` 334 + 746, `progress-reporter.ts` 182 + 583). Native job summaries cover
    part of what they do.

**Frozen folders.** `.github/ci/workflow-lint/merge-line.ts` (rules T2 and T6) and the `old()` function in `changes.mjs`
exist only to prove that nothing runs today's tests. The Vitest projects already leave those trees out, so one path rule
or none would do.

## Build tools (rslib 1.0.5, Rolldown 1.2.13, esbuild 0.28.2) and StrykerJS (10.1.1)

Docs read from each project's GitHub docs source (Stryker at tag v10.1.1). esbuild's API page could not be read.

**What the docs say.**

- None of these tools has a monorepo guide.
- rslib uses one `rslib.config.ts` per package (https://rslib.rs/guide/basic/output-structure).
- Rolldown's `rolldown()` and `watch()` JS functions are first-class (https://rolldown.rs/apis/bundler-api).
- Stryker:
  - Incremental mode reuses results from `incrementalFile`, and an interrupted run saves its partial results
    (https://stryker-mutator.io/docs/stryker-js/incremental/).
  - `mutate` takes line ranges such as `file.ts:5-7`, and `testFiles` narrows the tests.
  - There is no git-diff mode in 10.1.1.

**What we do and what could go: build.**

- The builds are already set up the way their docs describe.
- **Now:** about **100 lines**, 85% sure. These are the root `build` script, the `pnpm build` step at
  `.github/workflows/check.yaml:334` and its `build` flag in `changes.mjs`, and these files under
  `packages/fabrika/` and `packages/pipeline/`:
  - `rslib.config.ts` and `tsconfig.build.json`
  - `pnpm-only.ts`
  - the `prepack` scripts

  Both packages are `"private": true`, and nothing reads their `dist/`.
- **After config:** about **50 lines**. The five identical `kalfa/*/rslib.config.ts` files can share one base (60% sure).
- **Keep:**
  - The brain build in `next/packages/libfabrika/src/node/build/` (1,482 + 4,166). It already drives Rolldown the
    documented way, and no tool's config expresses it.
  - `packages/fabrika-design/src/build/tokens.ts`.
  - The frozen app's esbuild driver.

**What we do and what could go: Stryker.**

- `.agents/skills/mutation/scripts/` is 3,201 code and 5,163 test lines.
- `.agents/skills/lead/scripts/mutbox*` is 1,688 + 1,534 lines.
- `.github/ci/mutation-*.mjs` is 301 + 541 lines.
- There is no checked-in Stryker config; `run.sh` writes one at run time.
- **After config:** about **1,680 lines**, 3 to 4 agent hours, 70% sure.
  - `range.ts`, `gatecache.ts` and `limit.ts` with their tests (760).
  - `.github/ci/mutation-gate.mjs` and `mutation-runs.mjs` with their tests (842).
  - Most of `run.sh` (about 80).
  - The change:
    - check in `stryker.config.json`
    - save the incremental file between runs with `actions/cache`
    - stop forcing in CI
    - pass `mutate` ranges and `testFiles` on the command line
    - run Stryker on the CI runner directly, not inside a freshly built mutbox image
  - Lost: a dependency or non-test file change no longer triggers a rerun (a documented limit of incremental mode). Also
    lost: the predictability of the fixed 150-mutant sample.
- **Keep:**
  - `heartbeat.ts`. GitHub has no "did not run" alarm.
  - `outside.ts`, if lint rules stay in mutation scope.
  - The type-check part of `recheck.ts`. Stryker's TypeScript checker needs the TS JS API, which TS 7 lacks.
  - `survivors.ts`, `sample.ts` and `kalfa/quality/src/stryker/`. They hold owner policy that Stryker has no option for.

**Frozen folders.** `run.sh` loads Stryker from `packages/pipeline/node_modules/@stryker-mutator`, so today's tooling
depends on a frozen package. Pointing it at the root's install removes that link.

## Turborepo (added by the lead; not used today)

Docs read from `github.com/vercel/turborepo` at `64bf849` (2026-11-28, `2.11.14-canary.3`). Whether turbo supports pnpm 12
is not checked. Per the owner, only self-hosted remote caching is covered.

**What the docs say.**

- A root `turbo.json` declares tasks with `dependsOn`, `inputs`, `outputs` and `env`, over per-package scripts.
- The global hash includes the root `package.json` and the source of every internal package the root depends on.
- `--affected` is `--filter=...[main...HEAD]` at package level.
- `envMode` is `strict` by default.
- Any server that implements the Remote Cache OpenAPI v8 spec works, and HMAC signing is optional
  (https://turborepo.dev/docs/core-concepts/remote-caching).

**Self-hosted cache.** Of the community servers the docs list:

- `AdiRishi/turborepo-remote-cache` fits a Cloudflare Worker with R2. It is MIT, has commits up to 2026-11-29, and has one
  token for read and write.
- `brunojppb/turbo-cache-server` runs as a GitHub Action and is tested with R2.
- `ducktors/turborepo-remote-cache` is a Node server.
- Tapico has been abandoned since 2023.

Actions needs these secrets and settings: `TURBO_API`, `TURBO_TEAM`, the secret `TURBO_TOKEN`, the secret
`TURBO_REMOTE_CACHE_SIGNATURE_KEY`, and `TURBO_SCM_BASE`. No server's auth has a read-only token, so read-only is set on
the client (`--cache=local:rw,remote:r`).

**What it would replace, beyond what `pnpm --filter` replaces.**

- **Partly replaced:**
  - About 300 of `changes.mjs`'s 945 lines (path-to-jobs selection).
  - About 230 lines of its same-tree reuse. A cache hit replays per package rather than per run.
  - Part of `vitest.changed.ts`.
- **Not replaced:**
  - **The shard and timing files** (`vitest.shards.ts`, both shard JSON files, `legs.ts`, `shard-rows.ts`,
    `shard-times.ts`, `time-table.ts`: about 7,500 lines). Turborepo runs one package's task on one machine and never
    splits test files. `next/packages/libfabrika` alone has 3,168 s of summed test time.
  - **#2479.** It needs per-file seconds, and `--summarize` gives per-task timings only.
  - **`related.ts`.**

**What it needs from us.**

- **Per-package `test` and `lint` scripts for about 30 packages.**
- **The root must stop depending on the 12 internal packages.** Otherwise any change to them misses every cache and
  `--affected` selects everything.
- **Declared `inputs`:**
  - 32 of 616 test files read root files.
  - 21 build `../../` paths.
  - The reader tests under `next/apps/fabrika/src/exam/` read all of `next/` (about `$TURBO_ROOT$/next/**`, so close to
    never cached).
- **About 105 environment variable names listed in `env`, or `envMode: loose`.**
- **The Worker deploy.**

The work is 10 to 16 agent hours, not counting the root restructure. The saving is unmeasured and probably small. There is
a 75% risk of unsafe cache hits from a cross-package read left out of `inputs`.

**Against the owner's decision** ([decision-monorepo-turbo.md](../decision-monorepo-turbo.md), the same day). This audit
does not reopen the choice. It says what the choice needs in order to pay off:

1. **The root `package.json` drops its 12 internal dependencies first.** Without that, `--affected` and the cache select
   everything, and turbo saves nothing (85% sure).
2. **Every cross-package read is declared in `inputs` before the remote cache is trusted.** Until then, run with
   `--cache=local:rw,remote:r`, or none.
3. **The shard sequencer and the timing table stay inside the `next` packages' `test` task.** Turborepo replaces neither.
   **So #2479, paused for this decision, is still needed after it.**

What turbo does fix is the trigger that prompted the decision. With small per-package configs, an edit like PR 2487's to
`vitest.config.ts` re-runs one package, not the whole suite. This holds only once the root config stops being a
`globalDependencies` entry for every task.

On today's layout, turbo replaces the parts of our tooling that are cheap to run, and none of the parts that cost CI
minutes.

## Where the lanes disagree

- **The typecheck lock.**
  - The pnpm lane says `concurrencyGroups` can replace it, because the shared `stateDir` spans worktrees.
  - The TypeScript lane says keep it, because `--builders` caps one process only.
  - Both read docs and neither ran anything. `concurrencyGroups` limits pnpm tasks, not stray `tsgo` processes started by
    an editor or `vitest`, so the wait part stays either way.
  - To settle it: run two worktrees' `pnpm typecheck` at once with a `concurrencyGroups: {tsc: 1}` setting.
  - Counted above as "after config, disputed".
- **`legs.ts` (328 + 922).** The Actions lane would replace it with a fixed matrix. The Vitest lane keeps it, because it
  sizes legs from the timing table. Counted as kept.
- **Reporters.** The Vitest lane keeps `slow-test-reporter.ts`, because it fails slow laws on the pull request. The
  Actions lane counted the progress reporters as advice-only. Kept here; the progress reporters are listed as an owner
  call.

## Deletable lines per tool

| Tool | Now | After config | Owner call |
|---|---|---|---|
| pnpm | 399 | 1,212 (disputed) | 0 |
| Vitest | 590 | 1,210 | 0 |
| oxlint | 0 | about 7,000 config + about 270 frozen ignore (overlaps the 7,000) | 0 |
| oxfmt | 23 | 0 | 0 |
| TypeScript | 0 | about 510 | 0 |
| GitHub Actions | 1,673 | 1,948 | about 12,700 (workflow-lint less its 300 gate laws, progress reporters) |
| Build | about 100 | about 50 | 0 |
| Stryker | 0 | about 1,680 | 0 |
| Turborepo | 0 | 0 (it adds config and replaces no costly part) | 0 |
| **Total** | **about 2,800** | **about 13,600** | **about 12,700** |

## Top 5 changes, by CI time saved per agent hour

Only the first two save CI time that anyone would notice. The rest save 0 CI minutes, so they are ranked by lines removed
per agent hour.

1. **Make Stryker's incremental mode real.** Check in its config, keep the incremental file in `actions/cache`, stop
   forcing in CI, and run on the runner without building the mutbox image.
   - Hours: 3 to 4 agent hours.
   - Saves: probably most of each mutation run's minutes, and with them much of the 36% failure triage. 154 runs in 18
     days, failed runs at about 17 minutes each.
   - Deletes: about 1,680 lines.
   - 60% sure of the size. To settle it: run two consecutive runs with the file kept and compare the times.
2. **Take the frozen folders out of every config.**
   - The 411 shard rows and the lane code.
   - An oxlint `ignorePatterns` entry.
   - The frozen `typecheck` scripts (keep `@kampus/fabrika-design`).
   - Stryker's load path.
   - Hours: about 3 agent hours.
   - Saves: lint and typecheck work on every run. Seconds to perhaps a minute; unmeasured.
   - Deletes: about 900 lines.
   - 75% sure it is safe.
3. **Replace `oxlint-plugins/parallel.ts` and `format.ts` with `pnpm run "/^lint:/"` and `oxfmt -c`.**
   - Hours: about 1 agent hour.
   - Deletes: 422 lines.
   - Saves: 0 CI minutes.
4. **Delete the advice-only Actions code** (`time-table.ts`, `shard-times.ts`, `copies.ts`).
   - Hours: about 1 agent hour.
   - Deletes: 1,673 lines.
   - Saves: 0 CI minutes.
5. **Port `.oxlintrc.json` to `oxlint.config.ts`.**
   - Hours: 4 to 6 agent hours.
   - Deletes: about 7,000 lines of config, the largest single cut.
   - Saves: 0 CI minutes. The gain is in every agent who reads or edits the config.

Outside the bet: the largest CI cost is the `related` tooling step (45% of runner minutes). A smaller selection in
`.github/ci/related.ts` would save more CI time than every change above combined, but no tool's docs offer one.

## What this audit cannot tell us

- **Nothing was run.** There is no `node_modules`, so no timing here is new except the Vitest shard replay, which is a
  model of the timing table. These are untested:
  - every "after config" claim
  - `concurrencyGroups`
  - `oxlint.config.ts`
  - `-b` with Effect's checks
  - Stryker incremental hit rates
- **The docs were read from source repos, not the live sites, and may be newer than our pinned versions.** oxlint's pages
  describe 1.95 against our 1.90. The pnpm docs are a day newer than 12.16.1. Turborepo's are a canary.
- **CI minutes come from 18 green `check.yaml` runs** and the mutation run list. The GitHub token in this session was
  invalid, so `gh` ran unauthenticated, and no ruleset was read. It is unconfirmed how a quests-only pull request passes
  `ci-required` given the `paths-ignore` on quests (50%).
- **How often lockfile bumps land is unknown.** The clone is shallow. That decides how much `vitest.changed.ts` saves.
- **The line totals are hand sums** from agent reports and `wc -l`, rounded. "About" means within about 10%.
