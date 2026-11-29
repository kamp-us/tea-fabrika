# The repo as a pnpm workspace run by Turborepo

Draft plan, 2026-11-29, second round. It is about the repo's tooling (CI, tests, lint), which serves both versions.
Where a line is only about `next/`, `kalfa/` or today's frozen folders, it says so.

**Answer first.** Each package owns its `test`, `lint` and `typecheck` scripts and a small config of its own. Turborepo
runs them: `turbo run test lint typecheck --affected` picks the changed packages and their dependents, and a remote
cache on Cloudflare replays any task whose inputs did not change. A root config change runs everything; with turbo that
is about 2% of merges, because a workflow edit no longer counts. The plan deletes about 14,000 lines of custom selection
code and tests, and about 10,500 lines of root config. Numbers, timeouts and caps leave the workflow files for one
repository variable, `CI_CONFIG`.

Measured on the last 7 days of merges, about 30% go green in a minute or less on the first push. Thanks to the cache,
the merge queue run then takes about 35 s. The rest are held up by a few slow test files and by the test depth CI runs
at; D1 and D3 settle those. The numbers and how sure I am are in [CI speed](#ci-speed).

This round folds in four follow-ups from the lead: the RTFM audit (`wiki/audits/rtfm-monorepo.md` on
`fabrikalfa/twin-handoff`, read at `7bca6a6`), the owner's Turborepo decision (`wiki/decision-monorepo-turbo.md`, same
branch), the self-hosted cache, and the twelve-factor rules.

## Settled by the owner

The owner settled D1 to D6 on 2026-11-28, about 6:50 PM PST, taking every lean as written below. Each "Lean" is now the
decision. Before that, the owner had settled that the remote cache is self-hosted on Cloudflare, with no Vercel service.
The hosting pick within that is mine.

- **D1 (settled 2026-11-28, the owner).** **Pull requests and the merge queue run at `fast` depth, and only main's
  scheduled run goes `full`.** `next/packages/vitest/src/Depth.ts:1` already says so ("A pull request and the merge
  queue run `fast`"). But `.github/workflows/check.yaml` sets `FABRIKA_TEST_DEPTH: full` on every `next` and `related`
  leg. The 1-minute goal needs `fast`. The cost: a deep property failure is found after merge, by the hourly full run.
  Lean: yes, 85% sure this is what the depth note meant. It stays the owner's call, because it moves when a class of bug
  is caught.
- **D2 (settled 2026-11-28, the owner).** **What happens to PR 2470 and PR 2484.** Both add to code this plan deletes.
  PR 2470's slice 1 (1,392 lines) teaches `vitest.changed.ts` which tests read the lint config. PR 2484 (17 lines)
  narrows `legs.ts` and `related.ts`. Lean: land PR 2484 now, because it is small and brings relief during the
  migration. Close PR 2470's slice 1, and turn the PR into M2 and M3 below (lint blocks per package), which was its
  slice 2 anyway. 75% sure: if the migration stalls, slice 1 would have helped for longer.
- **D3 (settled 2026-11-28, the owner).** **A time budget for one plain test file, and `.agents/` split into one package
  per skill.** No selection beats the slowest file it selects. On main's last full run (depth `full`), 29 plain test
  files took over 60 s each; the slowest took 427 s (`kalfa/git/src/MemoryRepository.test.ts`). 56 of the last 177
  merges changed `.agents/` (lead tooling). `.agents/` is one package, so each of those runs all 90 of its test files
  (590 s of wall time on 4 workers), and turbo caches the whole package as one task. Lean: a plain test file must finish
  in 20 s at `fast` depth on CI, or it is split or becomes `.integration.`. And each skill's `scripts/` becomes its own
  package. This is a new blocking rule, so by the design reference its false alarms are measured first, on the `fast`
  timings M1 records. 70% sure that 20 s is the right number; M1's data settles it.
- **D4 (settled 2026-11-28, the owner).** **The laptop's broad-run refusal (`vitest.hostrun.ts`) becomes a concurrency
  limit set in the environment.** `TURBO_CONCURRENCY` (turbo) and pnpm's `concurrencyGroups` (12.5) cap how much runs at
  once. A broad run is then slow, not refused, and its cap is a value in the laptop's environment, not a rule in code
  (twelve-factor rule III). The refusal of `.integration.` files on the laptop stays. Lean: yes, 70% sure. Each cap in
  the lead skill came from a laptop that froze, so the owner should say whether "queued" is as safe as "refused" there.
  The audit's two lanes disagree on the typecheck lock (see [What still needs custom
  code](#what-still-needs-custom-code)).
- **D5 (settled 2026-11-28, the owner).** **Who may write to the remote cache.** The chosen server has one token, which
  grants both read and write. Lean: CI runs on this repository write (pull requests, the queue, main). Agent boxes and
  the laptop only read (`TURBO_REMOTE_CACHE_READ_ONLY=1`, set in their environment). Fork pull requests get no secrets,
  so they get no cache. The weakness: read-only is honored by the client, so anyone who holds the token could still
  write. A Cloudflare WAF rule that refuses `PUT` and `POST` without a second header would enforce it on the server,
  with no code. 70% sure this is enough for a public repo; the owner decides how much poisoning risk is acceptable.
- **D6 (settled 2026-11-28, the owner).** **Package-level selection is coarser than Vitest's import-level `--changed`.**
  The audit's main objection, and it is real. `next/packages/libfabrika` has 270 test files. Today `--changed` runs only
  the ones a change imports. Under turbo, any change to the package runs all 270, plus its 9 dependents' tests. Lean:
  accept it and make the package smaller over time, because a task's result is then honest and cacheable. Running
  `vitest --changed` inside a task would make its cached "pass" mean "passed for some files", which breaks the cache.
  65% sure: on a libfabrika pull request this costs minutes until D1 and D3 land, and M1's numbers will show how many.

Every other choice below is a call, with its percentage. The percentages on D1 to D6 are kept as the record of how sure
the plan was before the owner decided.

## The whole idea in one block

```jsonc
// turbo.json at the root (a sketch)
{
  "$schema": "https://turborepo.com/schema.json",
  "futureFlags": { "affectedUsingTaskInputs": true },
  "globalDependencies": ["tsconfig.base.json", "vitest.shared.ts", ".oxfmtrc.json"],
  "globalEnv": ["FABRIKA_TEST_DEPTH", "CI"],
  "tasks": {
    "transit": { "dependsOn": ["^transit"] },
    "typecheck": { "dependsOn": ["transit"], "outputs": ["node_modules/.cache/tsc/**"] },
    "lint": {
      "dependsOn": ["transit"],
      "inputs": ["$TURBO_DEFAULT$", "$TURBO_ROOT$/oxlint.config.ts", "$TURBO_ROOT$/oxlint-plugins/**"],
      "outputs": []
    },
    "test": { "dependsOn": ["transit"], "outputs": [] },
    "test:integration": { "dependsOn": ["transit"], "outputs": [], "cache": false }
  }
}
```

```sh
# CI, one job, every event. TURBO_SCM_BASE is the event's base commit; the token and URL come from the environment.
pnpm install --frozen-lockfile
pnpm exec turbo run test lint typecheck --affected --filter='!./packages/*' --filter='!./programs/*' --filter='!./apps/*'
pnpm run check:root   # the checks that read root files: records, skills, workflow lint
```

A new kalfa package then adds its own folder and its own lockfile entry, and edits no root file.

## How the makers do it

- **Turborepo** (docs read from `github.com/vercel/turborepo` at its main branch, `2.11.14-canary.3`, 2026-11-29;
  turborepo.com is blocked from this box):
  - `--affected` is `--filter=...[main...HEAD]`, and `TURBO_SCM_BASE` overrides the base. It needs full history; a
    blobless clone with `fetch-depth: 0` is enough (`docs/reference/run.mdx`).
  - With `futureFlags.affectedUsingTaskInputs`, a task is selected only when a changed file matches its `inputs`
    (`docs/reference/configuration.mdx`). `inputs` may name files outside the package with `$TURBO_ROOT$/`. So a test
    that reads a root file gets a declared edge, for both the cache and the selection.
  - Turbo reads the lockfile per package. Reason `LockfileChanged` selects only the packages whose external dependencies
    changed. Only `globalDependencies`, `turbo.json` and `.gitattributes` select everything (`docs/reference/query.mdx`,
    "Change-detection reason types"). This replaces the lockfile narrowing in `vitest.changed.ts`, and the lockfile
    check I first planned in `scope.ts`.
  - The global hash includes the source of every internal package the root `package.json` depends on, so any change to
    one misses every cache (`docs/crafting-your-repository/caching.mdx`, "Root workspace dependencies"). So the root
    must depend on no internal package.
  - The transit-node pattern makes a package's tasks miss cache when a dependency changes, while they still run in
    parallel (`docs/crafting-your-repository/configuring-tasks.mdx`).
  - Any server that implements the Remote Cache API's `v8` endpoints works, with optional HMAC signing
    (`docs/core-concepts/remote-caching.mdx`). `TURBO_API`, `TURBO_TEAM`, `TURBO_TOKEN`, `TURBO_CACHE`,
    `TURBO_REMOTE_CACHE_READ_ONLY`, `TURBO_REMOTE_CACHE_TIMEOUT` and `TURBO_CONCURRENCY` are all environment variables
    (`docs/reference/system-environment-variables.mdx`). Its GitHub Actions guide reads the token from `secrets` and the
    team from `vars`.
  - pnpm lockfile 9.0, which this repo has, is a supported format (`crates/turborepo-lockfiles/src/pnpm/`). Not checked:
    whether turbo accepts `packageManager: pnpm@12.16.1`. M1 checks it first.
- **pnpm 12.16.1** (`github.com/pnpm/pnpm.io` `docs/`): `--filter "...[origin/main]"` and `pnpm -r run` do the same
  selection without a cache. `pnpm pipeline` (12.4) adds a cache, but its docs mark it experimental. Turbo is the
  owner's choice, and it is the mature tool for this.
- **Vitest 5.1.2** (`github.com/vitest-dev/vitest` `docs/guide/projects.md`): projects referenced as config files
  inherit nothing from the root and share settings by `mergeConfig`. In one process, `process.cwd()` stays at the root
  for every project.
- **oxlint 1.90.0** (`github.com/oxc-project/website`, `nested-config.md`): each file uses its nearest config. `extends`
  carries `rules`, `plugins` and `overrides`, `--config` turns nested lookup off, and `oxlint.config.ts` can build a
  config in code.
- **Twelve-factor** (https://12factor.net): see [Twelve-factor rules for CI](#twelve-factor-rules-for-ci).

## 1. What each package owns

**Tests: one Vitest config per package, run by the package's own `test` script** (call, 85%).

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

`test` runs `vitest run --project unit`, and `test:integration` runs the other project. Turbo needs one task per
package, so one Vitest process per package is its natural shape, and each test runs from its own package's folder. The
root `vitest.config.ts` shrinks to a projects list for an editor. `vitest.shared.ts` at the root holds what every
package shares. It is a `globalDependencies` entry, which is honest, because it changes every test.

**Lint: per-package configs, with the import bans written once** (call, 75%). The audit found that 7,435 of the 9,805
lines are `no-restricted-imports`: 765 bans, of which only 154 differ, because a later block replaces an earlier block's
bans whole. It also found that nested configs alone save about nothing, because most blocks cut across folders. So both
of these are needed:

1. Port the root config to `oxlint.config.ts`, with each ban written once as a named constant. That takes it to about
   2,500 lines (the audit's estimate, 75% sure).
2. Each package's `oxlint.config.ts` extends the root and adds its bans by name. A package's `lint` task then reads only
   its own config and the root's, which are its turbo `inputs`.

The audit warns that `plant.ts`, `one-rule.test-support.ts` and `anti-slop.ts` read the JSON text, so they must read
`--print-config` instead. It also says `oxlint-plugins/lint.ts` adds the advice level, the ledgers and the anti-slop
lock on purpose. Those stay, and `lint.ts` runs once per package.

**Layer rules: beside the package** (ticket 2492). The rows inside one package move to that package's own rules file.
Rules about which package may import which already live in each `package.json`. Unknown: whether `code-graph --layers`
can check one package alone. M5 tries it first.

**Typecheck:** packages already own `typecheck`. Turbo caches it, with the tsc buildinfo as its `outputs`. That replaces
the `actions/cache` step in `check.yaml`'s typecheck job. The audit's `tsc -b` move is separate work: it is 50% sure
that Effect's checks fire under `-b`.

**The root depends on no internal package** (call, 95%). Today it lists 12, and T1325 added each new kalfa package to
it. With turbo, a root dependency puts that package in the global hash, so every change to it misses every cache. Root
scripts move into the packages they run.

## 2. How CI and the laptop pick what to run

```yaml
# .github/workflows/check.yaml after the migration (a sketch, about 120 lines with comments)
env:
  TURBO_API: ${{ vars.TURBO_API }}
  TURBO_TEAM: ${{ vars.TURBO_TEAM }}
  TURBO_TOKEN: ${{ secrets.TURBO_TOKEN }}
  TURBO_SCM_BASE: ${{ github.event.pull_request.base.sha || github.event.merge_group.base_sha || github.event.before }}
  TURBO_CONCURRENCY: ${{ fromJSON(vars.CI_CONFIG).check.concurrency }}
jobs:
  check:
    runs-on: ubuntu-latest
    timeout-minutes: ${{ fromJSON(vars.CI_CONFIG).check.timeout }}
    steps:
      - uses: actions/checkout@v7
        with: { fetch-depth: 0, filter: blob:none, persist-credentials: false }
      - uses: ./.github/actions/pnpm          # node-version-file: package.json, no literal version
      - run: pnpm install --frozen-lockfile
      - run: pnpm exec turbo run test lint typecheck --affected $FROZEN --summarize
      - run: pnpm run check:root
  ci-required:          # the one required check; it also reads the review verdict (decision 0093)
    needs: [check]
    if: always()
    steps: [ "node .github/ci/required.mjs" ]
```

`$FROZEN` is `--filter='!./packages/*' --filter='!./programs/*' --filter='!./apps/*'`. One job runs everything, and
turbo's own parallelism replaces the legs. A global change runs every task in the same job. If that proves too slow, the
fallback is a fixed matrix of a few `--filter` groups, with its size in `CI_CONFIG` (60% sure one job is enough once D1
lands).

On the laptop and the agent boxes, the same command runs (twelve-factor rule X, parity):

```sh
pnpm exec turbo run test --filter=@kalfa/git               # one package
pnpm --filter @kalfa/git exec vitest run src/Ref.test.ts   # one file, from the package
pnpm exec turbo run test lint typecheck --affected         # the end check; unchanged tasks replay from the cache
```

**What gets deleted.** Counted on main at `f35dc619f`:

| Piece | Code lines | Test lines | What does its job instead |
|---|---|---|---|
| `vitest.changed.ts` | 604 | 922 | turbo's per-package lockfile reading, and `inputs` |
| `.github/ci/changes.mjs` | 945 | 2,464 | `--affected`, and the cache in place of its "already tested" reuse |
| `.github/ci/legs.ts` | 328 | 922 | one job and turbo's parallelism |
| `.github/ci/related.ts` | 770 | 1,947 | `--affected` |
| `vitest.shards.ts` and both shard JSON files | 226 + 1,048 data | 1,977 | no split across machines (D3) |
| `.github/ci/shard-rows.ts`, `shard-times.ts` | 160 | 485 | no shard rows |
| `vitest.hostrun.ts` (broad-run part) | about 100 | about 100 | a cap in the environment (D4) |
| `oxlint-plugins/config-blocks.test.ts`, `one-rule.test.ts`, support | 132 | 1,099 | each ban written once |
| `.oxlintrc.json` | 9,805 to about 2,500 | | `oxlint.config.ts` with named bans |
| root `vitest.config.ts` | 365 to about 30 | | a projects list |
| `check.yaml` | 663 to about 120 | | one job and `ci-required` |

That is about 3,300 code lines and 10,000 test lines. `gate.mjs`'s "skip a head already tested" (310 + 1,120 lines)
becomes a cache hit too; M8 checks that the file does nothing else before it goes (60% sure). `.github/ci/proof.ts` (544
lines) likely becomes `turbo run test:integration --affected` (60%).

**What the audit says to delete anyway** (its "deletable now" tier, about 2,800 lines): `oxlint-plugins/parallel.ts`,
`oxlint-plugins/format.ts`, the advice-only `time-table.ts`, `shard-times.ts` and `copies.ts`, and the frozen folders'
shard rows and `typecheck` scripts. These land as M0, before turbo, because none of them needs it.

## Root changes

With turbo, "root" is what turbo's hash says it is:

- `globalDependencies`: `tsconfig.base.json`, `vitest.shared.ts` and `.oxfmtrc.json`. Each one changes the result of
  every task.
- `turbo.json` and `.gitattributes`, which turbo always treats as global.
- A lockfile change only when turbo cannot read it (`LockfileChangeDetectionFailed`). Otherwise only the packages whose
  external dependencies changed are selected.
- The root lint config and `oxlint-plugins/**` are `inputs` of `lint` only. A lint rule change re-lints every package
  and reruns no package's tests (call, 85%).

These no longer count as root changes:

- `.github/workflows/check.yaml`. It changes how CI runs, not what a task returns, and a task's hash already covers its
  script text. Its own tests live in `.github/ci`, which turbo selects when the workflow's readers change.
- The root `package.json`, once it lists no internal package and runs no task.

**How rare that becomes.** Of the last 177 merges to main (2026-11-22 to 2026-11-29), 28 touched a root file or the
lockfile. Under turbo:

- The 19 lockfile changes that touched only `importers:` select one package each.
- The 5 edits to `check.yaml` and the 12 new-package edits to the root `package.json` select nothing global.
- That leaves the 2 edits to `vitest.config.ts`, which become edits to `vitest.shared.ts`, and the one Vitest bump. A
  catalog bump selects every package that uses the entry, which for Vitest is all of them.

That is about 3 or 4 merges in 177, about 2%.

**Why that is acceptable.** Those changes reach every package: a new tsconfig flag or a new Vitest version can break any
test, and no tool can say which one. So a full run is the honest check. At about one merge in 50, it costs that merge 15
to 20 minutes at `full` depth (main's full run's slowest part took 1,051 s on 2026-11-28), and less at `fast`.

## Tests that read files outside their package

Turbo's cache is only correct if each test's real inputs are declared. A test that reads a file it does not declare gets
a stale cache hit when that file changes. I scanned every test file in a non-frozen package for an `fs` or `git` read
whose path is outside its own package and exists in the repo. The scan is simple text matching, so it has misses and
extra hits; M4 turns it into a check. It found **102 files**:

| Package | Files | What they read |
|---|---|---|
| `oxlint-plugins` | 31 | the root `.oxlintrc.json`, `vendor/anti-slop/`, and real repo paths for plants |
| `.github/ci` | 26 | `.github/workflows/*.yaml`, `.agents/`, `.kalfa/`, and `git ls-files` over the whole repo |
| `next/apps/fabrika` | 18 | all of `next/` (exam readers), `layer-rules.json`, the four ledgers, `pnpm-lock.yaml`, `fixtures/next/` |
| `.agents` | 17 | `exam-paths.json`, `pnpm-workspace.yaml`, `.github/workflows/check.yaml`, `vitest.config.ts`, `git ls-files` |
| `next/packages/libfabrika` | 3 | `compiler-ledger.json`, `next/apps/fabrika/src`, `kalfa/config/src` |
| `kalfa/records` | 2 | `AGENTS.md`, `kalfa/AGENTS.md`, `next/AGENTS.md` |
| `scripts` | 2 | `.agents/skills/lead/` |
| `kalfa/config`, `kalfa/github`, `kalfa/program` | 3 | `pnpm-workspace.yaml`, `kalfa/diagnostics` |

Each read is declared the way turbo's docs say:

- **A read of another package's files:** the reading package lists it as a `devDependency` (`workspace:*`), and the
  transit node then reruns the reader when that package changes. Examples: `next/apps/fabrika/src/exam/agents.test.ts`
  reads `next/packages/libfabrika/src/mcp/Tools.ts` (an edge it already has), and
  `next/packages/libfabrika/src/node/repositories/OpenRepository.test.ts` reads `kalfa/config/src`.
- **A read of a root file:** `"inputs": ["$TURBO_DEFAULT$", "$TURBO_ROOT$/<file>"]` in that package's `turbo.json`.
  Examples: `kalfa/github/src/Package.test.ts` declares `$TURBO_ROOT$/pnpm-workspace.yaml`, and
  `next/apps/fabrika/src/exam/rows.test.ts` declares `$TURBO_ROOT$/layer-rules.json` (or the per-package rule files once
  M5 lands).
- **A read of the whole repo** (`git ls-files`, or all of `next/`): these tests are repo checks, not package tests. The
  exam readers in `next/apps/fabrika/src/exam/` and the whole-repo tests in `.github/ci` and `.agents` move to a `check`
  task with `"cache": false`, run on every pull request. The audit made the same point: an input of
  `$TURBO_ROOT$/next/**` would almost never hit the cache. The lead's example, `deps.integration.test.ts`, is one of
  these.

**The check that holds it** (call, 75%): an oxlint rule in `oxlint-plugins/` that flags an `fs` call whose literal path
leaves the package and is not in that package's declared `inputs` or dependencies. Turbo cannot know what a test reads
at run time, so this is custom code we keep. Until it lands, the remote cache is read-only for everyone (M4), as the
audit advised.

## 3. Remote cache on Cloudflare

**Pick: `AdiRishi/turborepo-remote-cache`**, as a Worker with an R2 bucket (call, 80%).

| Server | License | Upkeep (cloned 2026-11-29) | Runs as | Fit |
|---|---|---|---|---|
| `AdiRishi/turborepo-remote-cache` | MIT | 127 commits since 2025-06, last 2026-11-29 | Cloudflare Worker, with R2 or KV | Built for Workers and R2; `v8` routes in `apps/api/src/routes/v8/`; one bearer token (`TURBO_TOKEN`, `apps/api/src/middleware/2-auth.ts`) |
| `ducktors/turborepo-remote-cache` | MIT | 1,154 commits since 2025-06, last 2026-11-27 | Node server | Reaches R2 through its S3 provider, but needs a Node host, which we do not run |
| `brunojppb/turbo-cache-server` | MIT | 587 commits since 2025-06, last 2026-11-25 | Rust binary, run as a GitHub Action beside each job | No server to keep, but each machine holds R2 keys itself, and agent boxes cannot run an Action |
| `Tapico/tapico-turborepo-remote-cache` | | abandoned since 2023 (audit) | | no |
| Our own Worker | ours | ours | Worker with R2 | About 200 lines for `v8` GET, PUT, HEAD and status: custom code that the first pick already is |

These are the four servers that turbo's own docs list as community implementations. Each speaks the `v8` endpoints,
which turbo says every version uses.

**Setup.**

- Deploy the Worker and its R2 bucket with Alchemy, since the repo deploys everything on Cloudflare that way. Decision
  0018 is about `next/` code; doing the same for tooling keeps one way. The server ships a `wrangler.jsonc`; we deploy
  its built bundle through Alchemy's Worker and R2 resources instead. 70% sure the built bundle deploys that way
  unchanged. If not, that is an Alchemy gap, patched and reported upstream, as decision 0018 says.
- The deploy lives in its own small folder (for example `infra/turbo-cache/`), with its own `alchemy.run.ts`. It is a
  backing service, not part of any package (twelve-factor rule IV).
- Set `"remoteCache": { "signature": true }` in `turbo.json`, with `TURBO_REMOTE_CACHE_SIGNATURE_KEY` in the environment
  of every machine that writes. 60% sure signing is worth it, given D5.

**Who authenticates, and how.**

- **CI:** `TURBO_TOKEN` and `TURBO_REMOTE_CACHE_SIGNATURE_KEY` are Actions secrets. `TURBO_API` and `TURBO_TEAM` are
  repository variables, because they are config, not secrets. Fork pull requests get none, so they run with no remote
  cache.
- **Agent boxes (the cloud environment):** a network secret on the environment for the cache's host, which the proxy
  sends as `Authorization: Bearer <token>`. turbo still wants a `TURBO_TOKEN` value, so the box sets a dummy one and the
  proxy swaps in the real one. `TURBO_API`, `TURBO_TEAM` and `TURBO_REMOTE_CACHE_READ_ONLY=1` are plain environment
  variables of that environment. The token never sits on the box.
- **The laptop:** the same variables in the shell's environment, with the token from the login keychain, read-only (D5).
- **Rotation:** a new token on the Worker, then the three places above. It is written as a runbook the first time it is
  done.

**Cost.** By the server's README, the Workers free plan includes 100,000 requests a day, and R2 includes 10 GB of
storage a month, with no egress fees. My estimate of use: about 45 packages times 3 tasks is about 135 cache lookups per
run. At about 150 runs a day (177 merges a week, with several pull request runs each), that is about 20,000 requests a
day, plus uploads. `test`, `lint` and `typecheck` produce no files except logs and tsc buildinfo, so storage stays far
under 10 GB. The expected cost is $0. Past the free plan, Workers' paid plan is $5 a month (from memory, not re-checked
today). 70% sure of the request count.

**When the cache is down,** a lookup is a miss, not a red check: turbo runs the task. `TURBO_REMOTE_CACHE_TIMEOUT`, an
environment value, caps the wait.

## Twelve-factor rules for CI

The owner's principle: the repo and its CI are a distributed system. These rules apply, and each one changes something
here.

- **III. Config in the environment.** Everything that varies between the laptop, an agent box and CI, or that gets
  tuned, comes from the environment. In CI that means one JSON repository variable, `CI_CONFIG`, read with
  `fromJSON(vars.CI_CONFIG)`. A first step checks it against a schema kept in the repo, so a missing key fails loudly:
  code holds the schema, and the environment holds the values. Turbo's own settings (`TURBO_API`, `TURBO_TEAM`,
  `TURBO_CONCURRENCY`, `TURBO_REMOTE_CACHE_TIMEOUT`) are environment variables by design. Caveat: the repository
  variables API answers 403 from cloud sessions, so the owner or the Mac session sets `CI_CONFIG`. A variable change
  leaves no git history, so the organization's audit log is the record.
- **II. Dependencies declared and isolated.** Each package declares what it uses. A test that reads another package
  declares the edge, and a read of a root file is a declared `input` (the section above). The Node version comes from
  `package.json` (`node-version-file`), not from a literal in each workflow: a version is a dependency, not config.
- **IV. Backing services as attached resources.** The remote cache is attached by a URL and a token from the
  environment. Swapping it, or running with none (`TURBO_CACHE=local:rw`), is a change of environment, not of code. The
  same will hold for the build host behind ticket 2156.
- **VI. Stateless processes.** No run keeps state in git, so the timing tables (`vitest.shards*.json`) go. If any timing
  data is still needed, CI keeps it in the Actions cache, as ticket 2479 says. A task's result lives in the turbo cache,
  keyed by its inputs.
- **IX. Disposability.** Runners and boxes are thrown away. Tasks are idempotent, so a killed or canceled run costs only
  the tasks that had not finished, and the rest replay. Every job's timeout comes from `CI_CONFIG`.
- **X. Dev/prod parity.** The laptop, an agent box and CI run the same `turbo run ... --affected` command, on the same
  Node, with the same cache. They differ only in environment values: concurrency, read-only, depth.
- **XI. Logs as event streams.** Tasks write to stdout. `turbo --summarize` writes one run summary per run. CI uploads
  it as an artifact today and can send it to the span log later (decision 0079). No hand-kept report file lives in git.
- **XII. Admin processes.** One-off operations (rotate the cache token, empty the bucket, set `CI_CONFIG`) are runbooks
  in `.kalfa/runbooks/`, run against the same environment.

**Every tunable that moves to `CI_CONFIG`.** Read from `.github/workflows/*.yaml` and `.github/ci/` on main at
`f35dc619f`. Many go away with the legs; those are marked "goes".

| Where | Tunables today |
|---|---|
| `check.yaml` | timeouts: changes 5, check 10, copies 3, typecheck 10, next 17, select 10, related 20 or 33, the time-table and timings steps 1, ci-required 5; `BUDGET: 240` (goes); `MOST_INTEGRATION: 5`, `MOST_TOOLING: 2`, `LIMIT_INTEGRATION: 17`, `LIMIT_TOOLING: 30` (go); `max-parallel: 9` (goes); the shard lists of 5 `next` and 2 `e2e` legs (go); `retention-days` 1, 7 and 90 |
| `scheduled.yaml` | `GAP_MINUTES: 60`, `MAIN_SLOTS: 5`, `max-parallel` 5 or 4, the 9-leg shard list (goes), test limits 17, 20, 30 and 33, the proof slots, step timeouts 1, 2 and 5, `retention-days` 7 and 90 |
| `mutation.yaml` | `MUTATION_FAIL_STREAK: 3`, `MUTATION_FAIL_GAP_MINUTES: 60`, `MUTATION_MAX_RELATED: 12`, timeouts 5 and 45 |
| `mutation-heartbeat.yaml` | `MUTATION_GAP_MINUTES: 60`, timeouts 5 and 10 |
| `host.yaml` | timeout 20 on five jobs, `--maxWorkers=1`, `--testTimeout=120000`, `--hookTimeout=120000` |
| `l11-exercise.yaml` | timeouts 17 and 20 on about 30 jobs, `max-parallel: 1` |
| `plant.yaml`, `plants.yaml`, `ci-speed.yaml` | timeouts 20, 17, 30 and 10 |
| `.github/ci/` code | `gate.mjs`: `TRIES 3`, `BACKOFF 2000`, `CALL 10_000`, `DEADLINE 90_000`; `mutation-gate.mjs`: `GAP_MINUTES 60`, `FAIL_STREAK 3`, `FAIL_GAP_MINUTES 60` (a second copy of the `mutation.yaml` values); `mutation-runs.mjs`: `SCAN 30`; `scheduled.mjs`: `SHOWN 50`; `time-table.ts`: `SLOWEST 10`, `TRIES 5` (goes); `shard-times.ts`: `LIMIT 60` (goes) |
| Test configs | `vitest.config.ts`: `testTimeout` and `hookTimeout` 60,000, visual limit 120,000, and the default 3 of `FABRIKA_MAX_WORKERS` (already an environment value; its default moves out of code) |

What stays a literal, and why:

- The `cron:` lines. GitHub reads a schedule before any variable is available, so it cannot come from `vars`.
- The Node version. It is a dependency pin (rule II), read from `package.json`.
- Action versions such as `actions/checkout@v7`. They are dependencies too.

`workflow-lint` gets the rule the owner asked for: no literal number in a workflow's `env`, `max-parallel` or
`timeout-minutes`. PR 2362 starts that.

## What still needs custom code

| Need | Why the tools cannot do it | What we keep |
|---|---|---|
| A test reads a file it does not declare | turbo cannot see a read at run time | an oxlint rule that compares the literal path with the package's `inputs` and dependencies (M4) |
| Whole-repo checks (`git ls-files`, all of `next/`) | no package owns them, and caching them would almost never hit | a root `check` task, uncached, plus `check:root` |
| The frozen folders | they are still packages for daily use | no code: three `--filter` exclusions, and no `test` or `lint` script in them |
| One required check, and the review verdict | GitHub needs fixed check names, and decision 0093 reads the verdict on the queue | `ci-required` and `.github/ci/required.mjs` |
| Our lint rules | they are our rules, not selection | `oxlint-plugins/` as it is; the lint audit says which rules can go |
| The advice level, ledgers and anti-slop lock | owner policy, not tool overlap (audit) | `oxlint-plugins/lint.ts`, run per package |
| Host-only tests stay off the laptop | Vitest has no notion of "the real machine" | about 10 lines in `vitest.shared.ts` |
| The typecheck lock across worktrees | the audit's lanes disagree: `concurrencyGroups` caps pnpm tasks, not a stray `tsgo` an editor starts | kept until someone runs two worktrees at once with `concurrencyGroups: {tsc: 1}` (D4) |
| Layer rows checked per package | unknown whether `code-graph` reads one package's file | possibly one call per package (M5) |
| The laws pinned in `workflow-lint` | GitHub checks YAML syntax, not our rules | kept; the audit lists about 12,700 lines as an owner call, not tool overlap |

**What turbo replaces beyond `pnpm --filter`:**

- The "already tested" reuse in `changes.mjs` (about 230 lines) and `gate.mjs`'s skip of a tested head. A cache hit
  replays each package, not a whole run, so it reuses more.
- The lockfile narrowing in `vitest.changed.ts`, which turbo's own lockfile reading does.
- The typecheck job's `actions/cache` key and paths, since turbo caches `typecheck` and its buildinfo.
- The root-change list I first planned as `scope.ts`, which becomes `globalDependencies`.
- The `fs` edges, which become declared `inputs` that also drive `--affected`. pnpm has no such field.

**Ticket 2479 (timings in the Actions cache)** is not replaced: turbo keeps per-task times, never per-file ones. It is
needed only if some package's `test` task must still be split across machines after D3. Lean: keep it paused until M1's
`fast` timings are in, then drop it if every package fits one machine (70% sure it can be dropped).

## CI speed

**Today**, from the last 100 green `check` runs (`gh api repos/kamp-us/tea-fabrika/actions/runs`, 2026-11-29):

- Push to green on a pull request: median 705 s, 90th percentile 1,163 s (79 runs).
- A merge queue run: median 720 s, 90th percentile 836 s (12 runs). Push to merged is about 24 minutes at the median,
  before any wait for the lead.
- The long poles are the `related` tooling legs (median 601 s) and the `next` legs (median 322 s, 90th percentile 763
  s). The audit puts `related` at 45% of runner minutes.
- Each job spends about 25 s before its own work: checkout 6 to 9 s, pnpm and Node 7 to 11 s, install 9 to 12 s.
- A runner starts the first job in 3 s at the median, but 127 s at the 90th percentile. A run starts up to 9 jobs, and
  they wait for runners.

**This design, on the same 177 merges.** For each merge I took its changed files and the packages that own them, plus
their dependents. For each package I used its plain test time from main's full run on 2026-11-28 (747 test files, read
from the job logs). A package's wall time is the larger of its slowest file and its total over 4 workers. Those times
are at `full` depth, so they are upper bounds.

| Kind of merge | Merges | First push to green | Queue run |
|---|---|---|---|
| No package touched (plans, docs, records) | 21 (12%) | about 35 to 45 s: setup and `check:root` | about 35 s |
| Small packages only (biggest selected package 60 s or less) | about 32 (18%) | about 45 to 60 s | about 35 s, all cache hits |
| A package with a slow file (`.agents` 56, `kalfa/config` 21, `kalfa/git` 19, `oxlint-plugins` 7, other 17) | about 120 (68%) | 2 to 10 minutes at `full` depth, set by one file | about 35 s, if main did not change that package |
| A global change | about 4 (2%) | 15 to 20 minutes | the same again |

What the cache adds:

- **The merge queue.** A group's tree differs from the pull request's tree only where main moved. Each package whose
  inputs did not change replays from the pull request's run, so the queue run is setup plus cache lookups, about 35 s.
  Push to merged for a small change is then about 1.5 to 2 minutes.
- **A fix push.** After a red run, only the packages the fix touched run again.
- **Agent boxes.** A box that runs the end check replays what CI already ran.
- **Not the first push of a change.** What a change touches has new inputs, so it misses. The 1-minute first push still
  rests on D1 and D3.

How sure I am:

- Who would run: 85%. It comes from real diffs and the real dependency graph, read by hand the way turbo reads it.
- The test times: 70%, as upper bounds. They are at `full` depth, on 4 shared workers, so one file's time includes
  waiting on its neighbors.
- Lint and typecheck per package: 50%. I guessed 5 s and 10 to 20 s for a small kalfa package, unmeasured.
- The 35 s queue run: 65%. Setup is measured; the lookups are a guess of 2 to 5 s for about 135 small entries.
- The 1-minute first push for small packages: 70%.

## The migration as tickets

Filed 2026-11-29 as issues #2496 to #2507, one per ticket, each with its order and its done-when.

Each lands green on its own. Kalfa packages go first, because most merges touch them and they are the smallest. Until
M8, the old jobs keep running what has not moved. The root `next` and `tooling` projects leave out any folder that has
its own `vitest.config.ts`, found by a glob, so no list of moved packages is kept.

1. **M0 (#2496). The audit's "deletable now" tier, before turbo.** `parallel.ts` becomes `pnpm run "/^lint:/"`,
   `format.ts` becomes `oxfmt -c`, the advice-only `time-table.ts`, `shard-times.ts` and `copies.ts` go, and the frozen
   folders' shard rows and `typecheck` scripts go, keeping `@kampus/fabrika-design`, which `next/` uses. About 2,800
   lines removed. Also: the owner's turbo decision written as an ADR with the adr skill. It is hard to reverse and
   surprising without context, so it meets the bar.
2. **M1 (#2497). turbo, the cache Worker, and the first package.** Add `turbo.json`, `vitest.shared.ts` and the turbo
   step in `check.yaml` (not required yet), with `--summarize`. Deploy the cache Worker with Alchemy, read-only for all.
   Move `kalfa/ledger` (9 test files, 3 s) to its own scripts and configs. The step records each task's time at `fast`
   depth: the data D1, D3, D6 and ticket 2479 need. First check that turbo accepts pnpm 12.16.1. About 300 lines.
3. **M2 (#2498). Port the root lint config to `oxlint.config.ts` with named bans.** Diff `--print-config` before and
   after, as the audit says. Move `plant.ts`, `one-rule.test-support.ts` and `anti-slop.ts` to read `--print-config`.
   About 7,000 lines removed. Starts ticket 2425, and replaces PR 2470's slice 1 (D2).
4. **M3 (#2499). Every kalfa package, and the root drops its internal dependencies.** The other 14 `kalfa/` packages
   move, in two or three pull requests, each with its own `oxlint.config.ts`. The root `package.json` stops listing any
   internal package, and `lint:reach` stops asking for it. Covers ticket 2425 for `kalfa/`, and ticket 2488:
   `scripts/kalfa-config.test.ts` moves into `kalfa/config`, so a dependency change there selects it.
5. **M4 (#2500). Declared reads, and the check that holds them.** The 102 reader files get their `devDependency` edges
   or `$TURBO_ROOT$` inputs, and the whole-repo readers move to the uncached `check` task. Add the oxlint rule. Then
   turn on remote writes from CI (D5). The turbo step becomes required for `kalfa/`.
6. **M5 (#2501). Layer rules beside each kalfa package.** Ticket 2492, after M3. First try `code-graph` on one package.
7. **M6 (#2502). `next/` packages, programs and the app.** `next/packages/*`, `next/programs/*`, then
   `next/apps/fabrika`, in three pull requests. The rest of tickets 2425 and 2492.
8. **M7 (#2503). The tooling packages.** `.github/ci`, `oxlint-plugins`, `scripts`, and `.agents` split into one package
   per skill (D3), in two or three pull requests.
9. **M8 (#2504). Delete the selection code.** `vitest.changed.ts`, `changes.mjs`, `legs.ts`, `related.ts`, the shard
   files and sequencer, `shard-rows.ts`, the broad-run part of `vitest.hostrun.ts` (D4), and their tests and
   `workflow-lint` pins. `check.yaml` becomes the sketch above. Replaces PR 2484 for good. About 13,000 lines removed.
10. **M9 (#2505). `CI_CONFIG` for every other workflow:** the tunables table above, with its schema check and the
    `workflow-lint` rule. PR 2362 starts it for `check.yaml`.
11. **M10 (#2506). The laptop and the boxes.** Rewrite `AGENTS.md`'s "Checks" section and the lead skill's caps for the
    turbo commands. Add the environment values (D4, D5) to the cloud environment, and write a runbook for the cache
    token.
12. **M11 (#2507). `fast` depth on the merge line, and the per-file budget** (D1, D3), once M1's data is in. Splitting
    the slow files is one ticket per package.

**Open work this replaces or changes:**

- **Ticket 2425 / PR 2470** (lint config per package): kept, and done by M2, M3 and M6. M2 follows the audit (named bans
  in `oxlint.config.ts`), not nested JSON configs alone. PR 2470's slice 1 is no longer needed (D2).
- **Ticket 2492** (layer rules per package): kept, as M5 and then M6.
- **Ticket 2488** (a lockfile-only change could skip `kalfa-config.test.ts`): answered by M3, which gives the test a
  real edge to `@kalfa/config`. Turbo's per-package lockfile reading then selects it.
- **PR 2484** (CI narrowing): a stopgap; land it now or not (D2). M8 deletes the files it edits.
- **PR 2362** (tooling legs): its cap change is moot after M8. Its rework to start `CI_CONFIG` is M9's first slice.
- **Ticket 2479** (timings in the Actions cache): paused until M1's data, and likely dropped (see above).
- **Ticket 2156** (`@kalfa/ci`: ask a build host for a build): not replaced. GitHub Actions stays the host, and turbo
  chooses what runs. When `@kalfa/ci` names jobs, turbo's task id (`<package>#<task>`) is the natural name.
  `@kalfa/ci/DocsOnly` loses its one caller (`changes.mjs`) at M8; whether it stays as a library is that ticket's call.

## What this plan cannot tell us

- No `fast`-depth timings exist. The speed table is at `full` depth, so the real gain from D1 is unknown until M1 runs.
- Lint and typecheck time per package was not measured. If `tsc --noEmit` on a package that imports `@kampus/libfabrika`
  re-checks that whole source each time, the `next/` packages could be slower than today's single cached typecheck.
- Nothing was run. This box has Node 22, not 26.13.0, and the plan step installs nothing. I did not run turbo or pnpm on
  this repo. The selection counts come from my own reading of the graph, done the way turbo reads it. M1 should print
  `turbo query affected --packages` beside the old selection for a week of pull requests and compare them.
- The reader scan is text matching. It misses reads built from variables, and it may count fixture paths that happen to
  exist. M4's rule makes the real list.
- The cache's request estimate and the cost past the free plan come from the server's README and from memory, not from
  Cloudflare's pages, which this box cannot reach.
- The 7-day window had several new-package pull requests. A quieter week would show fewer lockfile changes and more
  edits inside big packages.
- The audit says turbo "replaces no costly part" on today's layout, and for today's layout I agree. This plan's speed
  comes from changing the layout (per-package tasks, no root dependencies, D1, D3), not from turbo alone. Turbo's own
  gain is the queue run and the reruns.

## Findings

- `next/packages/vitest/src/Depth.ts:1` says pull requests and the merge queue run `fast`, while
  `.github/workflows/check.yaml` sets `FABRIKA_TEST_DEPTH: full` on the `next` and `related` legs of every event. One of
  the two is wrong today (D1).
- `.github/ci/mutation-gate.mjs` holds `GAP_MINUTES`, `FAIL_STREAK` and `FAIL_GAP_MINUTES` as constants, and
  `.github/workflows/mutation.yaml` sets the same three as `MUTATION_*` environment values. The same numbers live in two
  places.
- `wiki/research/` on `fabrikalfa/twin-handoff`, named in the first brief, does not exist on that branch. The audit in
  `wiki/audits/` took its place.
