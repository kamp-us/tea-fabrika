---
summary: How a pull request runs only the tests a change can reach, at package level (turbo) and inside one package (Vitest's `changed`), for the owner's shape (the shared `@kalfa/quality/vitest` default turns `changed` on, each package extends it); what each option does on a Cloudflare-only, a memory-only and a shared-law change in `@kalfa/ledger`; whether a cached partial run is sound; the exact config; every claim cited to Turborepo's and Vitest's docs and source
---

# Running only the tests a change reaches

Question (map https://github.com/kamp-us/tea-fabrika/issues/3373): what standard turbo and Vitest setup makes a pull
request run only the tests a change can reach, at package level and inside one package that holds several backends?
How does `@kalfa/quality/vitest` give it to every package? The owner set the shape: the shared default config turns
Vitest's changed-tests behavior on, and each package that needs more extends it in its own `vitest.config.ts`.

Read on 2026-12-05. Versions in the repo: turbo 2.11.13, Vitest 5.1.2. Docs are Turborepo's (turborepo.dev, source in
`vercel/turborepo` at `f95ec623`) and Vitest's (vitest.dev, source in `vitest-dev/vitest` at tag `v5.1.2`). Repo facts
come from `origin/main` at `0d8b2fb64`.

How to read this file: **Doc** is what a maker's docs say. **Source** is what their code does. **Checked** is what I
read in this repo. **Not run**: I ran no test and no turbo command; ledger file counts below come from a script that
follows each test file's relative imports, not from Vitest itself.

## The short answer

1. **The shape works, with three changes to "always on".** Vitest's `changed` is a plain config field
   (`changed: boolean | string`), so the shared default can set it. It must be a **base commit** (a string), not
   `true`: `true` compares only uncommitted files, so a clean CI checkout selects nothing. Main's scheduled run turns it
   off through the depth it already sets (`full`). A hand `vitest run <file>` must also see it off, or the file is
   silently skipped when the change does not reach it.
2. **It is sound with turbo's per-package cache, with no change to `inputs`.** Turbo still decides which packages run.
   Vitest then decides which test files run inside each one. A cached partial result is safe to replay to the same
   degree `--changed` itself is safe. One turbo setting is needed: `TURBO_SCM_BASE` in `globalPassThroughEnv`, so the
   test task can read the base without the base entering the hash.
3. **What the ledger would run** (static count, not run): a Cloudflare-only change about 7 of 28 test files, all
   Cloudflare's; a memory-only change 13 of 28, because four Cloudflare test files and five transport ones import
   `MemoryLedger`; a shared-law change 10 to 17 of 28, every subject that runs that law. Main's scheduled run runs all.
4. **Recommendation, 70% sure:** the owner's shape, with `changed` set from the base and off at `full` depth or outside
   turbo, plus `passWithNoTests` while it is on, plus the lockfile and workspace files as full-rerun triggers. The exact
   code is in [the config](#the-exact-config).

## What turns "changed" on

- **It is a config field.** Doc ([config/changed](https://vitest.dev/config/changed)): "Type: `boolean | string`,
  Default: `false`, CLI: `--changed`, `--changed=HEAD~1`". The type is in Vitest's own `.d.ts`
  (`changed?: boolean | string`, "Runs tests that are affected by the changes in the repository, or between specified
  branch or commit hash"). The config file is code, so the value can come from an environment variable.
- **`true` and a string do different things.** Doc: "If no value is provided, it will run tests against uncommitted
  changes (including staged and unstaged)", and a commit or branch name compares against it. Source
  ([vcs/git.ts](https://github.com/vitest-dev/vitest/blob/v5.1.2/packages/vitest/src/node/vcs/git.ts#L28-L50)): a
  string runs `git diff --name-only <base>...HEAD` plus staged and untracked files; `true` runs only the staged and
  untracked ones. **So `changed: true` cannot work in CI**: a fresh checkout has no uncommitted file, and nothing runs.
- **It is root-only.** The changed page marks it `<CRoot />`. A package's own `vitest.config.ts` is the root of its run,
  so that is fine there. In a config that lists `projects` (this repo's root config), a project cannot set it.
- **How it picks tests.** Source
  ([specifications.ts](https://github.com/vitest-dev/vitest/blob/v5.1.2/packages/vitest/src/node/specifications.ts#L129-L170),
  [affected-modules.ts](https://github.com/vitest-dev/vitest/blob/v5.1.2/packages/vitest/src/node/affected-modules.ts)):
  Vitest asks git for the changed files, then transforms every test file's module graph and keeps a test file when its
  graph reaches a changed file. Doc (changed page): a change to setup files, global setup, a custom environment or
  runner, snapshot serializers, `.env` files, or "the project's config file with everything it imports" reruns every
  test of the project. Our base's `GlobalSetup.ts` and `Setup.ts` live in `@kalfa/quality`, so a change there reruns
  every package's tests. That is right.
- **The full-rerun list.** Doc ([config/forcereruntriggers](https://vitest.dev/config/forcereruntriggers)): default
  `['**/package.json', '**/vitest.config.*', '**/vite.config.*']`, and "When paired with the `--changed` argument will
  run the whole test suite if the trigger is found in the git diff."
- **What it never sees.** Source (affected-modules.ts, `isLocalSourceFile`): "an existing file outside of
  node_modules, dependency changes are not tracked". Doc ([cli: vitest related](https://vitest.dev/guide/cli#vitest-related)):
  it "Works with static imports … but not the dynamic ones (e.g., `import(filepath)`)". Doc (experimental page): files
  read with `fs` are not tracked either. So a lockfile bump, a patched dependency, or a fixture read from disk selects
  no test unless it is a trigger.
- **When nothing is selected.** Source
  ([core.ts](https://github.com/vitest-dev/vitest/blob/v5.1.2/packages/vitest/src/node/core.ts#L914-L917),
  [test-run.ts](https://github.com/vitest-dev/vitest/blob/v5.1.2/packages/vitest/src/node/test-run.ts#L192)): a run
  with no test files fails (exit 1) unless `passWithNoTests` is set, `changed` or not. Turbo runs a package's `test`
  whenever any of its files change, a README too, so with `changed` on, the base needs `passWithNoTests`.
- **`vitest related` is the same engine** with a file list you give it. Doc: it "cannot be used with `--changed`", and
  "To run the tests affected by the files that git reports as changed, use `vitest run --changed`." It has no reason to
  exist here: git already has the list.
- **The recorded mode does not fit CI.** Doc
  ([experimental.recordDependencies](https://vitest.dev/config/experimental#experimental-recorddependencies), 5.1.0,
  experimental): it records what each test loaded and reads that next time, kept in Vite's `cacheDir`; "A test file
  without a record … always runs." A fresh CI checkout has no records, so every test would run. The default static
  graph is the one to use.

## How the scheduled run and a local run turn it off

- **Main's scheduled run:** it already sets `KALFA_QUALITY_VITEST_DEPTH: full` (Checked:
  `.github/workflows/scheduled.yaml`, line 96). The base reads the depth from `Depth.ts`, so `changed` is `false` at
  `full`. The depth is in `turbo.json`'s `globalEnv`, so a full run's hash differs from a fast run's and a partial
  result never replays into the scheduled run (Doc, [caching](https://turborepo.dev/docs/crafting-your-repository/caching#global-hash-inputs):
  values of `globalEnv` variables are in the global hash).
- **CI on a pull request, the queue and a push to main:** the workflow already sets `TURBO_SCM_BASE` to the pull
  request's base, the queue group's base, or `github.event.before` (Checked: `.github/workflows/check.yaml`). Turbo's
  `--affected` uses the same variable (Doc, [run](https://turborepo.dev/docs/reference/run): "You can override the
  default base and head with their respective" variables), so turbo and Vitest compare against one base. The checkout
  has `fetch-depth: 0`, so `<base>...HEAD` exists.
- **Turbo strips the variable unless it is listed.** Doc
  ([using environment variables](https://turborepo.dev/docs/crafting-your-repository/using-environment-variables#strict-mode)):
  "Strict Mode filters the environment variables available to a task's runtime to only those that are specified in the
  `globalEnv` and `env` keys", and a variable a task needs without hashing goes in `globalPassThroughEnv`. It must not
  go in `globalEnv`: each pull request has its own base, so every test task would miss the cache.
- **A turbo run on the laptop or an agent box:** turbo sets `TURBO_HASH` in every task it runs (Doc,
  [system environment variables](https://turborepo.dev/docs/reference/system-environment-variables#environment-variables-in-tasks)).
  With no `TURBO_SCM_BASE`, the base compares against `origin/main`. Vitest's `<base>...HEAD` is the three-dot form,
  so this is "since this branch left main", plus uncommitted files.
- **A hand `vitest run <file>`:** neither variable is set, so `changed` is off and the file runs. This is the case
  where "always on" breaks: with it on, a file the change does not reach is dropped, and `passWithNoTests` makes the
  empty run green. AGENTS.md tells agents to run test files by path while they work, so this would hide real runs.

## Is a cached partial run sound?

- **What turbo hashes.** Doc (caching, task hash inputs): the package's files (or its `inputs`), its `package.json`,
  lockfile entries, its `turbo.json`, and the global hash. Source
  ([turborepo-task-hash/src/lib.rs](https://github.com/vercel/turborepo/blob/f95ec623d6a1ef9688695cc3f9b68faedc8d5856/crates/turborepo-task-hash/src/lib.rs#L798-L828)):
  each task's hash also holds the hashes of the tasks it depends on. Our `test` depends on `transit`, which depends on
  `^transit`, so a change in any package `@kalfa/ledger` depends on also changes the ledger's test hash.
- **What the base is not.** The base commit is not in the hash (once it is a pass-through variable). So a pull request
  that ran 7 of 28 ledger files on base B1 stores "passed" under the ledger's file contents K. Another run with the same
  K on base B2 (the queue, a push, an agent box) replays it.
- **Why the replay holds.** The 21 files it skipped reach no file that differs from B1. With the same K, they still
  reach no file that differs from B1. So the replay claims what the first run claimed: "the affected tests pass at K,
  and the rest passed at B1". That is exactly as sound as `--changed` itself. It rests on two things: B1 was green for
  those tests (the merge queue keeps main green), and the import graph is complete (no `fs` reads, no `import(path)`,
  no dependency change without a trigger).
- **What turbo would get wrong with `inputs`.** Nothing new: the package hash is wider than any test file's graph, so
  turbo can only rerun too much, never too little. No `inputs` change is needed.
- **The base for a scheduled run.** Its depth is `full`, so its hash differs and nothing partial reaches it. That run
  is the one that proves every base: if a skipped test was really broken, it fails there.

## The ledger's three cases, option by option

Counts are of `@kalfa/ledger`'s 28 plain test files (types, integration, visual and repo tests left out). They come
from following relative imports, type-only imports left out (Checked, not run). The slowest files (map 3373, median s):
`cloudflare/Object` 290, `MemoryLedger` 186, `SqliteLedger.better` 176, `SqliteLedger.node` 172, `cloudflare/Stub` 127.

| Option | Cloudflare-only change (`cloudflare/LedgerObject.ts`) | Memory-only change (`MemoryLedger.ts`) | Shared-law change (`laws/suite.test-support.ts`) |
|---|---|---|---|
| A. Today: one turbo `test` per package (turbo's guide) | all 28 | all 28 | all 28 |
| B. Vitest projects in the ledger, one turbo task each, with `inputs` | the Cloudflare tasks, if their globs are right | memory's task, and every task whose globs name `MemoryLedger.ts` | every task |
| C. `changed` in the shared base (the owner's shape) | 7: Class, Connections, Following, Object, Parked, StubWait, http-calls (all `cloudflare/`) | 13: the 2 memory files, `SqliteLedger.test`, 4 `cloudflare/` files, 5 `transport/` files, `build-stamp` | 10 (`suite`); 17 for `laws/common` |
| D. turbo `--affected` alone | the ledger and its dependents, all 28 | same | same |
| E. Split the package | the Cloudflare package | memory, and every package whose tests import it | every package |

Why memory is 13, not 2: `cloudflare/Object.test.ts` line 46 imports `MemoryLedger` and uses it as a layer (line 490),
and so do Class, Connections and Stub; five `transport/` tests do the same. A SQLite-only change (`SqliteLedger.ts`)
runs 11: the four SQLite files and seven Cloudflare ones, because the Cloudflare object is built on `SqliteLedger`
(`cloudflare/internal/ledger.ts` line 13). `Ledger.ts` reaches all 28. These are real imports, so option C is right to
run them; to get "memory runs only memory", those test files would have to stop importing it.

### A. Turbo's own Vitest guide: one `test` task per package

- **Doc** ([guides/tools/vitest](https://turborepo.dev/docs/guides/tools/vitest)): "configure tasks per-package,
  splitting up the Vitest command into separate, cacheable scripts in each package". This is today's layout.
- **Cost:** nothing new. **Fails:** never unsafe, just slow: any ledger file reruns all 28 (about 832 s median, map 3373).

### B. Vitest projects inside the package, one turbo task per project

- **Doc** ([guide/projects](https://vitest.dev/guide/projects)): inline projects with `name` and `include`, picked with
  `--project`. Doc ([package configurations](https://turborepo.dev/docs/reference/package-configurations)): a package's
  `turbo.json` can add "New task specific to this package". Doc
  ([configuration, affectedUsingTaskInputs](https://turborepo.dev/docs/reference/configuration#affectedusingtaskinputs)):
  with the flag (already on in our root `turbo.json`), "a task is only selected if the changed files match its `inputs`".
- **A trap in our graph.** Source
  ([turborepo-engine/src/lib.rs](https://github.com/vercel/turborepo/blob/f95ec623d6a1ef9688695cc3f9b68faedc8d5856/crates/turborepo-engine/src/lib.rs#L557-L578)):
  `--affected` keeps every task that depends on a matched task. Each package's `transit` has default inputs (every
  file), and each test task depends on it. So a Cloudflare file matches `ledger#transit`, and every ledger test task is
  kept and misses the cache. The per-project tasks would have to depend on `^transit` instead.
- **Cost:** about 13 scripts, 13 tasks and 13 hand-kept glob lists in one package, and the same in every package that
  wants it. **Fails unsafely:** the globs are a hand copy of the import graph. A glob that misses a file (Cloudflare's
  tests import `MemoryLedger` and `SqliteLedger`) gives a false cache hit, and a broken test is replayed green.

### C. `changed` in the shared base

- Described above. **Cost:** a few lines in `Base.ts` and one root `turbo.json` line; a graph transform before each run
  (Doc, experimental page: "Vitest transforms the module graph of every test file before the run"; seconds for a
  package this size, not measured). **Fails:** an input outside the graph (an `fs` read, `import(path)`, a dependency
  change not in the triggers) selects nothing, and the pass is replayed until the scheduled run. A missing base commit
  makes git fail and the run exit 1 (Source: [cli/cli-api.ts](https://github.com/vitest-dev/vitest/blob/v5.1.2/packages/vitest/src/node/cli/cli-api.ts), `reportStartError` sets exit code 1 on `GitCommandError`).

### D. Turbo `--affected` and package granularity

- **Doc** ([run](https://turborepo.dev/docs/reference/run#--affected)): "By default, `--affected` operates at the package
  level: if any file in a package changed, all of its tasks are selected." With `affectedUsingTaskInputs` it is per task,
  but a task is still one Vitest run. **Cost:** none, it is on. **Fails:** never unsafe; it cannot see inside a package.
  It stays as the outer layer of option C.

### E. Split the package

- One package per backend makes turbo's own hash do the work, with no new mechanism. **Cost:** the ledger is published
  with `./cloudflare`, `./memory` and `./sqlite` exports (Checked: `kalfa/ledger/package.json`), so a split changes its
  public shape, and Cloudflare would depend on the SQLite and memory packages anyway, so a SQLite change still reruns
  Cloudflare. Hours of moving files for less than option C gives. **Fails:** never unsafe.

## Prior art

No repo I found sets `changed` inside a shared config. The ones that use it pass the flag from CI, with the base from
the event, which is the same field:

- **HeyPuter/everything**, https://github.com/HeyPuter/everything/blob/main/.github/workflows/ci.yml: per-app runs,
  `npx vitest run --changed "$BASE" --passWithNoTests` on pull requests and pushes, with `BASE` the pull request's base
  or `github.event.before`; "Every night, the apps that changed on main in the last day run their full suites". This is
  the closest match to our shape: package-level selection outside, `--changed` inside, `passWithNoTests`, a full run on
  a schedule.
- **InBrowserApp/InBrowserApp**, https://github.com/InBrowserApp/InBrowserApp/blob/main/.github/workflows/ci.yml: runs
  `vitest run --changed "$BASE_REF"` on pull requests, and the full suite when `package.json`, `pnpm-lock.yaml`,
  `pnpm-workspace.yaml`, a Vitest config or a workflow changed. That is the lockfile gap, handled outside Vitest.
- **CherryHQ/cherry-studio**, https://github.com/CherryHQ/cherry-studio/blob/main/.github/workflows/ci.yml: runs
  `vitest run --changed HEAD^1` with sharding.
- **outright-agency/checks**, https://github.com/outright-agency/checks/blob/main/src/vitest/preset.mjs: a shared Vitest
  preset that adds the root `package.json`, `pnpm-lock.yaml`, its config and its setup files to `forceRerunTriggers`
  for `--changed`, because "Nothing imports them, so no import graph relates a test to them". It leaves the flag to
  the caller.

## The exact config

### `@kalfa/quality/vitest` (`kalfa/quality/src/vitest/Base.ts`)

```ts
import { join } from "node:path";
import { configDefaults, defineConfig, type ViteUserConfig } from "vitest/config";
import { depth } from "./Depth.ts";

/**
 * The commit a run compares against, or false for every test. A full-depth run (main's schedule) runs everything.
 * CI gives its base in TURBO_SCM_BASE, the same base turbo's --affected uses. A run turbo starts elsewhere
 * (TURBO_HASH is set in every turbo task) compares against where the branch left main. A hand `vitest run <file>`
 * runs what it was given.
 */
const changedSince = (env: NodeJS.ProcessEnv): string | false =>
  depth === "full" ? false : (env.TURBO_SCM_BASE || (env.TURBO_HASH ? "origin/main" : false));

const changed = changedSince(process.env);

export const base = defineConfig({
  test: {
    globalSetup: [join(import.meta.dirname, "GlobalSetup.ts")],
    setupFiles: [join(import.meta.dirname, "Setup.ts")],
    exclude: [...configDefaults.exclude, INTEGRATION_GLOB], // INTEGRATION_GLOB and `integration` stay as today
    testTimeout: 60_000,
    hookTimeout: 60_000,
    reporters: ["default", "json"],
    outputFile: { json: ".turbo/test-report.json" },
    // Only the test files whose imports reach a file changed since the base.
    changed,
    // A change that reaches no test (a README) is green; with every test on, an empty run still fails.
    passWithNoTests: changed !== false,
    // Files no import reaches that change what a test runs: a dependency bump, a catalog, a patch, compiler settings.
    forceRerunTriggers: [
      ...configDefaults.forceRerunTriggers,
      "**/pnpm-lock.yaml",
      "**/pnpm-workspace.yaml",
      "**/patches/**",
      "**/tsconfig*.json",
    ],
  },
});
```

A package that reads files from disk in a test adds them, in its own config, with the same field:
`mergeConfig(base, { test: { forceRerunTriggers: ["**/fixtures/**"] } })`. `mergeConfig` joins the two lists.

The root's `vitest.config.ts` spreads `base.test` and already drops `reporters` and `outputFile`; it must drop
`changed` and `passWithNoTests` too. Its `repo` project reads the whole repository with `fs`, so no import graph
reaches what it checks, and Stryker reads that config.

### `turbo.json` (root) and a package's

Only the root changes: one name in `globalPassThroughEnv`.

```jsonc
"globalPassThroughEnv": ["CI", "VITEST_MAX_WORKERS", "PNPM_CONFIG_CONCURRENCY_GROUPS", "TURBO_SCM_BASE"]
```

`@kalfa/ledger` needs no `turbo.json` of its own: the root's `test` task holds. Its `vitest.config.ts` stays as it is
(`mergeConfig(base, { resolve: { alias: … } })`).

## What in the shape cannot work as stated

- **"Always on" with `changed: true`.** Doc (changed page): `true` means "uncommitted changes". In CI that selects
  nothing. It has to be a base string.
- **"Always on" for a hand run.** A `vitest run <file>` the change does not reach runs nothing, and `passWithNoTests`
  makes it green. It has to be off outside turbo (the `TURBO_HASH` test above) or agents lose their file-by-file runs.
- **"A package that needs nothing uses the default as-is."** Doc ([config](https://vitest.dev/config/)): Vitest looks
  for `vitest.config.*` then `vite.config.*` in the project root, "If no config file is found, Vitest will run without
  one." So a package still needs a one-line `vitest.config.ts` that re-exports `base`. It cannot inherit it by being
  in the repo.
- **The repo's root config and Stryker.** They spread the base, and `changed` is a root option there, so it must be
  removed from the spread.

## What this cannot tell us

- No test or turbo run was done. The file counts are from my import-following script, not Vitest's graph; Vitest's
  graph includes `cloudflare:workers` (an alias) and drops imports a transform removes, so its counts may differ by a few.
- How long the graph transform takes before a ledger run is not measured.
- Whether `@kalfa/identity`'s tests, which import the ledger through its package exports, see a ledger file as changed
  is not checked by a run. The source keeps any existing file outside `node_modules`, and pnpm's workspace link
  resolves to `kalfa/ledger/src`, so it should; a first CI run will show it.
- How much time option C saves on real pull requests depends on what they change. A change to `Ledger.ts` still runs
  all 28.
- The prior-art list is small. Code search found many repos passing `--changed` in CI, and none that turn it on inside
  a shared config, so "many repos do this" holds for the flag, not for the shared-config placement.
