# The repo as a plain pnpm workspace

Draft plan, 2026-11-29. It is about the repo's tooling (CI, tests, lint), which serves both versions. Where a line is
only about `next/`, `kalfa/` or today's frozen folders, it says so.

**Answer first.** Each package owns its `test`, `lint` and `typecheck` scripts and a small config of its own. CI picks
what to run with `pnpm --filter "...[<base>]"`, the changed packages and everything that depends on them, and runs them
with `pnpm -r run`. A change to a root config runs everything. About 14,000 lines of custom selection code and its tests
go, and the 9,805-line root lint config shrinks to a shared base. On the last 7 days of merges this design alone gets
about 1 merge in 3 green within a minute. The rest wait on a few slow test files and on the test depth CI runs at, which
D1 and D3 settle. Measured numbers and how sure I am are in [CI speed](#ci-speed).

## Doubts the owner must settle

- **D1. Pull requests and the merge queue run at `fast` depth, and only main's scheduled run goes `full`.**
  `next/packages/vitest/src/Depth.ts:1` already says so ("A pull request and the merge queue run `fast`"), but
  `.github/workflows/check.yaml` sets `FABRIKA_TEST_DEPTH: full` on every `next` and `related` leg. The 1-minute goal
  needs `fast`. What it costs: a deep property failure is found after merge, by the hourly full run, not before. Lean:
  yes, 85% sure it is what the depth note meant. It is still the owner's call, because it moves when a class of bug is
  caught.
- **D2. What happens to PR 2470 and PR 2484.** Both add to code this plan deletes. PR 2470's slice 1 (1,392 lines)
  teaches `vitest.changed.ts` which tests read the lint config. PR 2484 (17 lines) narrows `legs.ts` and `related.ts`.
  Lean: land PR 2484 now, because it is small and gives relief during the migration. Close PR 2470's slice 1, and turn
  the PR into tickets M1 and M2 below (lint blocks per package), which was its slice 2 anyway. 75% sure: if the
  migration stalls, slice 1 would have helped for longer.
- **D3. A time budget for one plain test file, and `.agents/` split into one package per skill.** Selection cannot beat
  the slowest file it selects. On main's last full run (depth `full`), 29 plain test files took over 60 s each, the
  slowest 427 s (`kalfa/git/src/MemoryRepository.test.ts`). 56 of the last 177 merges changed `.agents/` (lead tooling),
  and `.agents/` is one package, so each of them runs all 90 of its test files (590 s of wall time on 4 workers). Lean:
  a plain test file must finish in 20 s at `fast` depth on CI, else it is split or becomes `.integration.`; and each
  skill's `scripts/` becomes its own workspace package. This is a new rule that blocks, so by the design reference its
  false alarms are measured first, on the `fast` timings M1 records. 70% sure 20 s is the right number; M1's data
  settles it.
- **D4. The laptop's broad-run refusal (`vitest.hostrun.ts`) becomes pnpm's machine-wide task limit.** pnpm 12.5 added
  `concurrencyGroups`: at most N tasks of a group run at once across every pnpm process on the machine
  (`docs/workspace-task-orchestration.md` in pnpm's docs repository). A broad run is then slow, not refused. The refusal
  of `.integration.` files on the laptop stays. Lean: yes, 75% sure. Each cap in the lead skill came from a laptop that
  froze, so the owner should say if "queued" is as safe as "refused" there.

Every other choice below is a call, with its percentage.

## The whole idea in one block

```sh
# CI, one job, every event (pull request, merge queue, push to main). BASE is the event's base commit.
pnpm install --frozen-lockfile
node .github/ci/scope.ts "$BASE"   # prints the filter: '...[BASE]', or nothing when a root file changed (= all)
pnpm -r $FILTER \
  --filter '!./packages/**' --filter '!./programs/**' --filter '!./apps/**' \
  --workspace-concurrency=4 --no-bail \
  run "/^(lint|typecheck|test)$/"
pnpm run check:root                # the checks that read root files: records, skills, workflow lint
```

```jsonc
// kalfa/git/package.json, the scripts every package owns (a sketch)
{
  "scripts": {
    "test": "vitest run",
    "test:integration": "vitest run --project integration",
    "lint": "oxlint --deny-warnings",
    "typecheck": "tsc --noEmit"
  },
  "devDependencies": { "vitest": "catalog:", "oxlint": "catalog:", "typescript": "catalog:" }
}
```

A new kalfa package then adds its own folder and its own lockfile entry, and edits no root file.

## How the makers do it

- **pnpm.** `--filter "...[origin/main]"` selects the projects changed since the merge base and every project that
  depends on them (`docs/filtering.md`, "--filter [<since>]"; merge base since v12.7.0). A project also counts as
  changed when a catalog version it takes changes in `pnpm-workspace.yaml`. `pnpm -r run` runs each project's script as
  a task graph, ready tasks under `--workspace-concurrency` (default: the smaller of 4 and the core count), and a
  project with no such script is skipped (`docs/workspace-task-orchestration.md`, "Projects without a script").
  `--no-bail` reports every failure in one run. Source: the `pnpm/pnpm.io` repository's `docs/` folder at its main
  branch, read 2026-11-29, because `pnpm.io` itself is blocked from this box. The repo runs pnpm 12.16.1
  (`package.json`, `packageManager`), so every feature above is installed.
- **pnpm's root rule.** A recursive `run` appends `!{<workspace-root>}` (`docs/filtering.md`, "legacyDirFiltering"). A
  file outside every package belongs to the root project, so a change to it selects nothing. That is why root changes
  need the one small rule in [Root changes](#root-changes).
- **Vitest projects.** A root config can list projects by glob or by config file; projects referenced as files "do not
  inherit any options from the root config", and a shared file is merged in with `mergeConfig` (`docs/guide/projects.md`
  in `vitest-dev/vitest`, read 2026-11-29; the repo runs Vitest 5.1.2). In one process, `process.cwd()` stays the folder
  Vitest started in for every project ("Project Working Directory Does Not Change"). `forceRerunTriggers` makes
  `--changed` run the whole suite when a listed file changes (`docs/config/forcereruntriggers.md`).
- **oxlint.** For each file, oxlint uses the nearest `.oxlintrc.json`; a package config inherits a base by `"extends":
  ["../../.oxlintrc.json"]`; passing `--config` or `--disable-nested-config` turns nested lookup off; and
  `options.typeAware` is root-only (`src/docs/guide/usage/linter/nested-config.md` in `oxc-project/website`, read
  2026-11-29). Ticket 2425 checked on oxlint 1.90.0 that a JS plugin rule carries through `extends`.
- **Considered and not taken now:** `pnpm pipeline` (pnpm 12.4+) adds a task cache, and with a remote cache server CI
  could skip unchanged packages outright. Its docs mark it experimental, and the CI gain needs a server and signing
  keys. It is the natural next step once this lands, not part of it. Nx and Turborepo do the same with more tool; the
  owner's direction is pnpm's own powers.

## 1. What each package owns

**Tests: one Vitest config per package, run by the package's own `test` script** (call, 85%). Each package gets
`vitest.config.ts`:

```ts
// kalfa/git/vitest.config.ts (a sketch)
import { defineProject, mergeConfig } from "vitest/config";
import shared from "../../vitest.shared.ts";

export default mergeConfig(
  shared,
  defineProject({
    test: {
      projects: [
        { extends: true, test: { name: "unit", include: ["src/**/*.test.ts"], exclude: ["**/*.integration.test.ts"] } },
        { extends: true, test: { name: "integration", include: ["src/**/*.integration.test.ts"] } },
      ],
    },
  }),
);
```

`test` runs `vitest run --project unit`, and `test:integration` runs the other project. Why per package and not one
Vitest process with projects:

- pnpm already chose the packages. One process would need the selection turned back into `--project` names, which is the
  glue this plan removes.
- Each run's `cwd` is its own package, so a test that reads `./fixtures` reads its own. In one process it reads from the
  root (the Vitest note above).
- One Vitest start per package costs about 1 to 3 s (a guess; M1 measures it). `--workspace-concurrency=4` runs them
  side by side.

The root `vitest.config.ts` shrinks to a projects list, `projects: ["kalfa/*/vitest.config.ts",
"next/*/*/vitest.config.ts", ...]`, for an editor and for main's whole run. It holds no rules of its own.
`vitest.shared.ts` at the root holds what every package shares (the setup file, timeouts, the laptop's host-only
refusal). It is a root file, so changing it runs everything (call, 85%: it is a few lines and changes rarely; putting it
in a package would make kalfa packages depend on a `next/` package, against decision 0047).

**Lint: one `.oxlintrc.json` per package, extending a small root base** (call, 90%; ticket 2425 checked the mechanics).
The root `.oxlintrc.json` keeps the rules every package shares and the JS plugins. Each package's override blocks move
into its own file. The package's `lint` script runs `oxlint` from the package folder, so nested lookup finds its config.
`oxlint-plugins/lint.ts` drops `--config` and `--disable-nested-config`, as 2425 says. The repeated import bans that
`config-blocks.test.ts` guards (a later block drops an earlier block's bans) stop being repeated, because each package
has one file; the test goes.

**Layer rules: beside the package** (ticket 2492). Rules about which package may import which are already in each
`package.json`: a package imports only what it lists, and `fabrika/package-deps` holds that for `next/`. The layer rows
inside one package (which folder may import which) move to that package's own rules file. `boundary-rules.json` and the
rows that span packages stay at the root. Unknown: whether `code-graph --layers` can read one package's file and check
only that package. M4 tries it first; if not, the package's `lint` script calls it with the root file and the package's
path, and the rows still live beside the package.

**Typecheck:** packages already own `typecheck`. `scripts/typecheck.ts` (one check at a time across the machine) is
replaced by a pnpm task limit for `typecheck` (D4).

## 2. How CI and the laptop pick what to run

```yaml
# .github/workflows/check.yaml after the migration (a sketch, about 120 lines with comments)
on:
  pull_request: { types: [opened, synchronize, reopened, ready_for_review, labeled] }
  merge_group: { types: [checks_requested] }
  push: { branches: [main] }
jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v7
        with: { fetch-depth: 0, filter: blob:none, persist-credentials: false }
      - uses: ./.github/actions/pnpm
      - run: pnpm install --frozen-lockfile
      - id: scope
        run: node .github/ci/scope.ts "$BASE"
      - if: steps.scope.outputs.all != 'true'
        run: pnpm -r --filter "...[$BASE]" $FROZEN --workspace-concurrency=4 --no-bail run "/^(lint|typecheck|test)$/"
      - if: steps.scope.outputs.lint == 'all'
        run: pnpm -r $FROZEN --workspace-concurrency=4 run lint
      - run: pnpm run check:root
  full:                       # only when a root file changed: the same scripts on every package, split by folder
    needs: check
    if: needs.check.outputs.all == 'true'
    strategy: { matrix: { part: ["./kalfa/**", "./next/packages/libfabrika", "./next/apps/**", "./next/programs/**", "./.agents/**", "{oxlint-plugins,scripts,.github/ci}"] } }
    steps: [ "...", "pnpm -r --filter \"${{ matrix.part }}\" --workspace-concurrency=4 --no-bail run \"/^(lint|typecheck|test)$/\"" ]
  ci-required:                # the one required check; it also reads the review verdict (decision 0093)
    needs: [check, full]
    if: always()
    steps: [ "node .github/ci/required.mjs" ]
```

`$FROZEN` is `--filter '!./packages/**' --filter '!./programs/**' --filter '!./apps/**'`. Since pnpm 12.7 selectors run
in order, so the exclusions after the inclusion remove today's folders from any selection (`docs/filtering.md`,
"Excluding").

On the laptop:

```sh
pnpm --filter @kalfa/git test                          # one package
pnpm --filter @kalfa/git exec vitest run src/Ref.test.ts   # one file, from the package
pnpm --filter "...[origin/main]" -r run test           # the end check: what you changed and its dependents
```

`--since-last-run` keeps working inside a package. `vitest.hostrun.ts`'s broad-run refusal goes (D4); its host-only
refusal moves to `vitest.shared.ts` as about 10 lines.

**What gets deleted.** Counted on main at `f35dc619f`:

| Piece | Code lines | Test lines | Why it can go |
|---|---|---|---|
| `vitest.changed.ts` | 604 | 922 | pnpm's `[since]` and catalog rule pick packages; the lockfile rule below covers the rest |
| `.github/ci/changes.mjs` | 945 | 2,464 | the scope rule is about 30 lines; drafts, "already tested" records and path classes go |
| `.github/ci/legs.ts` | 328 | 922 | no shard sizing: one job, or the fixed `full` parts |
| `.github/ci/related.ts` | 770 | 1,947 | `--filter "...[base]"` is the related set |
| `vitest.shards.ts`, `vitest.shards.json`, `vitest.shards.full.json` | 226 + 1,048 data | 1,977 | no timing-table sequencer |
| `.github/ci/shard-rows.ts`, `shard-times.ts` | 160 | 485 | no shard rows |
| `vitest.hostrun.ts` (broad-run part) | about 100 | about 100 | pnpm task limits (D4) |
| `oxlint-plugins/config-blocks.test.ts`, `one-rule.test.ts` and support | 132 | 1,099 | one lint file per package |
| `.oxlintrc.json` | 9,805 to about 300 (guess) | | blocks move into packages |
| root `vitest.config.ts` | 365 to about 30 | | a projects list |
| `check.yaml` | 663 to about 120 | | one job, a full matrix, `ci-required` |

That is about 3,200 code lines and 10,000 test lines of selection code, plus about 10,500 lines of root config.
`.github/ci/proof.ts` (544 lines, the lead's run of the `.integration.` laws a change reaches) likely becomes `pnpm
--filter "...[base]" -r run test:integration`; M7 checks it does all `proof.ts` does before deleting it (60% sure). The
`workflow-lint` pins for the deleted jobs go with them; what share of its 3,696 lines that is, M7 counts.

## Root changes

A change to one of these runs every package's scripts, on the pull request and in the merge queue:

- `package.json` at the root, `pnpm-workspace.yaml` outside its `catalog:` and `catalogs:` keys (pnpm handles a catalog
  change by itself), `patches/**`
- `pnpm-lock.yaml`, but only when its `packages:` or `snapshots:` sections change (see below)
- `tsconfig.base.json`, `tsconfig.json`, `.oxfmtrc.json`, `vitest.shared.ts`, root `vitest.config.ts`
- `.github/workflows/check.yaml`, `.github/actions/**`, `.github/ci/scope.ts`

A change to the root `.oxlintrc.json`, `oxlint-plugins/**` or `vendor/anti-slop/**` re-lints every package but runs only
`oxlint-plugins`'s own tests (call, 80%). The plugins are loaded by path, not as a declared dependency, so pnpm does not
pull every package's tests in for a lint rule change.

**The lockfile line matters most.** In the last 7 days, 20 merges changed `pnpm-lock.yaml`. In 19 of them only the
`importers:` part moved, because a kalfa pull request added or changed a workspace dependency; that package's own
`package.json` changed in the same pull request, so pnpm already selects it. One was a real version bump (Vitest 5.1.2).
Counting every lockfile change as a root change would run everything on almost every kalfa pull request. So `scope.ts`
reads the two lockfiles with `yaml` and calls it a root change only when `packages:` or `snapshots:` differ. The same
holds for the root `package.json`: 12 of its 13 edits in 7 days added a kalfa package as a root `devDependency` (T1325
made every kalfa package a "reach start"). M2 stops that, so a new package no longer edits it.

**How rare that becomes.** Of the last 177 merges to main (2026-11-22 to 2026-11-29), 28 touched a file on this list or
the lockfile. Take away the 19 lockfile-importer merges and the root `package.json` edits for new packages, and about 9
remain: 5 edits to `check.yaml`, 2 to `vitest.config.ts`, 2 to root `package.json` scripts, plus the one Vitest bump.
That is about 5% of merges.

**Why that is acceptable.** Those changes do reach every package: a new tsconfig flag or a new Vitest version can break
any test, and no tool can say which. A full run is then the honest check, not a waste. At about 1 merge in 20 it costs
about 15 to 20 minutes for that one merge (main's full run's slowest part took 1,051 s on 2026-11-28, at `full` depth).
The other 19 do not pay for it, which is what the narrowing code tried and failed to buy.

## What still needs custom code

| Need | Why pnpm or Vitest cannot do it | What we keep |
|---|---|---|
| A root change runs all | pnpm leaves the workspace root out of a recursive run, so a root file selects nothing | `.github/ci/scope.ts`, about 30 lines: the list above and the lockfile section check |
| The frozen folders (`packages/`, `programs/`, `apps/`) | They are still workspace packages for daily use, and `...[base]` would reach them | No code: three exclusion filters, and today's packages own no `test` or `lint` script |
| A test that reads another package's file with `fs` | pnpm sees only `package.json` edges | No code: the reading package lists the read one as a `devDependency` (`workspace:*`), so the edge is real. A read of a root file is covered by the root list |
| A test that reads a root file | Same | Covered by the root list; `check:root` holds the record and workflow checks that read `.kalfa/`, `.agents/` and `.github/` |
| Our lint rules (`oxlint-plugins/`) | They are our rules, not selection | Kept as they are. The lint audit (`wiki/lint-audit-2026-11-29.md` on `fabrikalfa/twin-handoff`) says which can go; that is separate work |
| One required check | GitHub needs fixed check names, and decision 0093 reads the review verdict on the queue | `ci-required` and `.github/ci/required.mjs` stay |
| Layer rows checked per package | Unknown whether `code-graph` reads one package's file | Possibly a one-line call per package (M4) |
| Host-only tests on the laptop | Vitest has no notion of "the real machine" | About 10 lines in `vitest.shared.ts` |

The `fs` gap is real: a test that reads a file in a package it does not list is not selected when that file changes. In
`next/` and `kalfa/` I found about a dozen such readers, almost all in `next/apps/fabrika/src/exam/` (for example
`rows.test.ts` reads `layer-rules.json`, `alchemy-lifecycle.test.ts` reads `pnpm-lock.yaml`) and the `Package.test.ts`
files that read `pnpm-workspace.yaml`. The net is main's hourly full run, as today. A lint rule that flags an `fs` read
with a path out of the package would close it; it is not in this plan (60% sure it is worth its cost).

## CI speed

**Today**, from the last 100 green `check` runs (`gh api repos/kamp-us/tea-fabrika/actions/runs`, 2026-11-29):

- Push to green on a pull request: median 705 s, 90th percentile 1,163 s (79 runs).
- A merge queue run: median 720 s, 90th percentile 836 s (12 runs). Push to merged is about 24 minutes at the median,
  before any wait for the lead.
- The long poles are the `related` tooling legs (median 601 s) and the `next` legs (median 322 s, 90th percentile 763
  s).
- Each job spends about 25 s before its own work: checkout 6 to 9 s, pnpm and Node 7 to 11 s, install 9 to 12 s.
- A runner starts the first job in 3 s at the median, but 127 s at the 90th percentile. A run starts up to 9 jobs, and
  they queue behind each other's runners.

**This design, on the same 177 merges.** For each merge I took its changed files, the packages that own them plus their
dependents, and each package's plain test time from main's full run on 2026-11-28 (747 test files, read from the job
logs). A package's wall time is the larger of its slowest file and its total over 4 workers. Those times are at `full`
depth, so they are upper bounds.

| Kind of merge | Merges | Push to green |
|---|---|---|
| No package touched (plans, docs, records) | 21 (12%) | about 35 to 45 s: setup and `check:root` |
| Small packages only (biggest selected package 60 s or less) | about 32 (18%) | about 45 to 60 s |
| A package with a slow file (`.agents` 56, `kalfa/config` 21, `kalfa/git` 19, `oxlint-plugins` 7, other 14) | about 115 (65%) | 2 to 10 minutes at `full` depth, set by one file |
| A root change | about 9 (5%) | 15 to 20 minutes |

So the design alone puts about 30% of merges at a minute or less, and push to merged at about two minutes for those (the
queue runs the same selection again, then GitHub merges). For most of the rest, selection is no longer the problem: one
slow file is. D1 (`fast` depth) and D3 (a per-file budget and `.agents/` split per skill) are what move the 65%. With
both, I expect most pull requests at about a minute, but I have no `fast`-depth timings to prove it, and that is the
first thing M1 records.

How sure I am:

- The selection counts (who would run): 85%. They come from real diffs and the real dependency graph. The lockfile rule
  is checked by hand on the 20 lockfile merges.
- The test times: 70% as upper bounds. They come from one full run, at `full` depth, on 4 shared workers, so one file's
  time includes waiting on its neighbors.
- Lint and typecheck per package: 50%. I guessed 5 s and 10 to 20 s for a small kalfa package; nothing measured them per
  package. A whole oxlint pass took 64 s on a loaded box (lint audit) and `pnpm typecheck` 26 to 98 s on CI.
- The 1-minute claim for small packages: 70%. The 25 s of setup is measured; the rest is the guess above.

Fewer jobs per run (one `check` and `ci-required`, instead of up to 9) should also cut the 127 s runner wait at the 90th
percentile. That is a guess too: the wait depends on what else the organization runs at the time.

## The migration as tickets

Each lands green on its own. Kalfa packages go first, because most merges touch them and they are the smallest. Until
M7, the old jobs keep running everything not yet moved: the root `next` and `tooling` projects leave out any folder that
has its own `vitest.config.ts`, found by a glob, so no list of moved packages is kept.

1. **M1. The per-package job, and the first package.** Add `vitest.shared.ts`, the `check` job's per-package step (not
   required yet), and move `kalfa/ledger` (9 test files, 3 s) to its own `test`, `lint`, `typecheck` scripts,
   `vitest.config.ts` and `.oxlintrc.json`. `lint.ts` drops `--config` and `--disable-nested-config`. The job writes
   each package's lint, typecheck and test time at `fast` depth to the job summary: the data D1 and D3 need. About 250
   lines. Replaces PR 2470's slice 1 (D2) and starts ticket 2425.
2. **M2. Every kalfa package.** The other 14 `kalfa/` packages move the same way, in two or three pull requests. Their
   override blocks leave the root `.oxlintrc.json`. The root `package.json` stops listing kalfa packages, and
   `lint:reach` stops asking for it. Each test that reads another package's file gets the `devDependency`. Covers ticket
   2425 for `kalfa/`, and ticket 2488: `scripts/kalfa-config.test.ts` moves into `kalfa/config` (or `scripts` lists
   `@kalfa/config`), so a dependency change there selects it. About 150 lines of scripts and configs per pull request,
   and about 3,000 lines moved out of `.oxlintrc.json`.
3. **M3. `scope.ts` and the root list.** Add the root rule and the lockfile section check, with laws for the 19 importer
   merges and the one bump. The per-package step becomes required for `kalfa/`. About 30 lines and 150 test lines.
4. **M4. Layer rules beside each kalfa package.** Ticket 2492, after M2. First try `code-graph` on one package's file.
   About 100 lines, plus `oxlint-plugins/layers.test.ts` updated.
5. **M5. `next/` packages, programs and the app.** `next/packages/*`, `next/programs/*`, then `next/apps/fabrika` (its
   `exam/` readers get their `devDependency` edges). Three pull requests. The rest of 2425 and 2492.
6. **M6. The tooling packages.** `.github/ci`, `oxlint-plugins`, `scripts`, and `.agents` split into one package per
   skill (D3). Two or three pull requests.
7. **M7. Delete the selection code.** `vitest.changed.ts`, `changes.mjs`, `legs.ts`, `related.ts`, the shard files and
   sequencer, `shard-rows.ts`, `shard-times.ts`, the broad-run part of `vitest.hostrun.ts` (D4), and their tests and
   `workflow-lint` pins. `check.yaml` becomes the sketch above. Replaces PR 2484 for good. About 13,000 lines removed.
8. **M8. The laptop.** Rewrite `AGENTS.md`'s "Checks" section and the lead skill's caps for the pnpm commands, with the
   `concurrencyGroups` limits (D4). About 60 lines of prose.
9. **M9. `fast` depth on the merge line, and the per-file budget** (D1, D3), once M1's data is in. Splitting the slow
   files is one ticket per package.

**Open work this replaces or changes:**

- **Ticket 2425 / PR 2470** (lint config per package): kept, and done by M1, M2 and M5. PR 2470's slice 1 is no longer
  needed (D2).
- **Ticket 2492** (layer rules per package): kept as M4, then M5.
- **Ticket 2488** (a lockfile-only change could skip `kalfa-config.test.ts`): answered by M2, which gives the test a
  real edge to `@kalfa/config`, and M3, which runs everything when the lockfile's resolved packages change.
- **PR 2484** (CI narrowing): a stopgap; land it now or not (D2). M7 deletes the files it edits.
- **Ticket 2156** (`@kalfa/ci`: ask a build host for a build): not replaced. This plan leaves GitHub Actions as the host
  and pnpm as the selector. When `@kalfa/ci` names jobs, pnpm's task id (`<project>#<script>`) is the natural name.
  `@kalfa/ci/DocsOnly` loses its one caller (`changes.mjs`) at M7; whether it stays as a library is that ticket's call.

## What this plan cannot tell us

- No `fast`-depth timings exist. The speed table above is at `full` depth; the real gain of D1 is unknown until M1 runs.
- Lint and typecheck time per package was not measured. If `tsc --noEmit` on a package that imports `@kampus/libfabrika`
  re-checks its whole source each time, the `next/` packages could be slower than today's single cached typecheck.
- I did not run pnpm's filter on this repo. The plan skill's rules (no install, no test) and this box's missing
  dependencies kept me from it. The selection counts come from my own reading of the graph, the same way pnpm reads it,
  not from pnpm itself. M1 should print `pnpm ls -r --filter "...[<base>]" --depth -1` beside the old selection for a
  week of pull requests and compare.
- The 7-day window had several new-package pull requests. A quieter week would show fewer lockfile changes and more
  edits inside big packages.
- `docs/` did not exist before this file; AGENTS.md says a design in draft lives there.

## Findings

- `next/packages/vitest/src/Depth.ts:1` says pull requests and the merge queue run `fast`, while
  `.github/workflows/check.yaml` sets `FABRIKA_TEST_DEPTH: full` on the `next` and `related` legs of every event. One of
  the two is wrong today (D1).
- `wiki/research/` on `fabrikalfa/twin-handoff`, named in the brief, does not exist on that branch: it has `wiki/` with
  `lint-audit-2026-11-29.md` and `ci-event-storm-2026-11-28.md`, and no pnpm or Vitest notes. I read the makers' docs
  from their GitHub repositories instead, since `pnpm.io`, `vitest.dev` and `oxc.rs` are blocked from this box.

