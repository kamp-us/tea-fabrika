# Plan: the root repo tests replay from turbo's cache when nothing they read changed

**Scope cut.** The owner dropped the read recorder, the `repo-inputs` project and laws CI1 to CI7: no homemade tooling.
Only the `turbo.json` inputs shipped. So the new law in "Said plainly first", "law CI5 holds them" and the sketch's
`repo-inputs` comment no longer hold, nor do the recorder, laws and generators sections.

Ticket https://github.com/kamp-us/tea-fabrika/issues/3369, part of the map
https://github.com/kamp-us/tea-fabrika/issues/3373 (the floor of an all-cached run). Branch
`umut/t3369-root-tests-cached`. Version: today's tooling (the root `turbo.json`, the root Vitest config and
`.github/ci/`). No file in `next/` and none in `kalfa/effect-peers` changes; `turbo.json` only names some of their
paths as inputs.

**Said plainly first.** The 12 `*.repo.test.ts` files read about 9% of the repo, not most of it. So caching works, and
no split is needed first. `//#check` drops `cache: false` and gets an `inputs` list of 25 globs. Over the last 200
merged pull requests, 80 (40%) changed one of those files and would still run the tests; the other 120 (60%) would
replay them from the cache. A missed input would be a silent skip, so a new law runs at the end of every `check` run.
It records every file, glob and child process the repo tests touch, then asks turbo's own dry run whether each one is
in the task's hash.

**Doubts above 20%, first.**

- 70% sure a cache hit keeps the `check` step under 3 s by median (the ticket's third criterion). Turbo still starts,
  builds the package graph, hashes about 480 files and asks the remote cache. A local `turbo run check --dry=json`
  took about 2 s. The build measures a real hit in CI before it calls the work done (`## CI evidence`).
- 75% sure one task is right, rather than taking the 11 s Alchemy law out of the repo tests now (Q2 below).
- 75% sure the read recorder belongs in `.github/ci/` now, not in `@kalfa/quality` (Q3 below).

## What the repo tests read: measured

**How it was measured.** Three ways, all on main at `0d8b2fb64`:

1. A scratch Node preload (`--import`) wrapped every `node:fs` read, list, stat, open and glob call and logged each
   path. Each repo test ran alone under it: `vitest run --project repo <file>`, 12 runs, all green.
2. esbuild bundled each repo test file and each Vitest config with third-party packages left out, and its metafile
   listed the in-repo modules each one imports.
3. `createVitest` loaded the root config, and each project's `vite.config.configFileDependencies` listed the files
   Vitest's own loader read for every config.

Then the 200 most recent merged pull requests (merged 2026-11-30 to 2026-12-05) were matched against the draft input
globs with picomatch (Vitest's matcher).

**Per file.** CI times come from the `check` step of run
https://github.com/kamp-us/tea-fabrika/actions/runs/47495723936 (Vitest's `Duration` 13.82 s, 2 workers; the step's
median is 14.9 s in the ticket).

| File                                                        | CI time | What it reads beyond its own code                                                                                                                                                     |
| ----------------------------------------------------------- | ------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `next/apps/fabrika/src/exam/alchemy-lifecycle.repo.test.ts` | 10.88 s | `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `patches/@alchemy.run__cloudflare-runtime@2.0.0-beta.85.patch`, `next/packages/vitest/src/*` (4), the installed `@alchemy.run` runtime       |
| `.github/ci/changesets.repo.test.ts`                        |  5.19 s | `.changeset/*.{md,json}` (17), every workspace `package.json` (through `pnpm -r ls` and direct reads), `pnpm-workspace.yaml`; spawns `git` and the Changesets CLI in temp folders     |
| `.github/ci/fast-times.repo.test.ts`                        |  1.61 s | `.github/workflows/check.yaml`, `turbo.json`, every `kalfa/*` and `next/*/*` `vitest.config.ts` (dynamic import), `fast-times.ts`                                                     |
| `.github/ci/integration-split.repo.test.ts`                 |  1.07 s | the root config and every project config through `createVitest`, 18 `vitest.integration.config.ts`, every package's `*.integration.test.*` file by name (174), `package.json` scripts |
| `.github/ci/gate.repo.test.ts`                              |  0.81 s | `gate.mjs`, `scheduled.mjs`, `.github/workflows/scheduled.yaml`                                                                                                                       |
| `.github/ci/depth.repo.test.ts`                             |  0.66 s | `.github/workflows/*`, `.github/actions/*/action.yml`; spawns `turbo run test --dry=json` (every `turbo.json` and manifest)                                                           |
| `kalfa/effect-peers/4.2.0/src/LowEnd.repo.test.ts`          |  0.52 s | `pnpm-workspace.yaml`, every workspace `package.json` by the workspace globs, the `kalfa/effect-peers` folder list, `LowEnd.ts`, `Run.ts`, the root config                            |
| `next/apps/fabrika/src/exam/rows.repo.test.ts`              |  0.43 s | `layer-rules.json`, `rows.ts`                                                                                                                                                         |
| `.github/ci/lint.repo.test.ts`                              |  0.07 s | `check.yaml`, `scheduled.yaml`, root `package.json`, `turbo.json`                                                                                                                     |
| `.github/ci/release.repo.test.ts`                           |  0.05 s | `.github/workflows/*`                                                                                                                                                                 |
| `.github/ci/jobs.repo.test.ts`                              |  0.03 s | `check.yaml`                                                                                                                                                                          |
| `.github/ci/mutants.repo.test.ts`                           | 0.005 s | `stryker.config.json`                                                                                                                                                                 |

Every run also loads, before any test: the root `vitest.config.ts` and its 49 project configs, the 10 files of
`kalfa/quality/src/vitest/` they import, `scripts/vitest.setup.ts`, `scripts/testhome.ts` and about 46 manifests.

**Totals.** The draft inputs below match 476 of 5,432 tracked files (8.8%): 174 integration test files, 59
`tsconfig*.json`, 52 manifests, 53 Vitest configs, 30 files of `.github/ci/`, 17 changeset notes, and the rest one
to a few each. Today the root task's default inputs are every file in the repo: a dry run lists 5,530.

| Over 200 merged pull requests           |     Count |
| --------------------------------------- | --------: |
| Change at least one input: `check` runs |  80 (40%) |
| Change none: `check` replays            | 120 (60%) |
| ... a `package.json`                    |        39 |
| ... an `*.integration.test.*` file      |        37 |
| ... a `.changeset/` note                |        36 |
| ... `pnpm-lock.yaml`                    |        26 |
| ... `layer-rules.json`                  |        12 |

**Turbo fact, checked on the installed 2.11.13.** An explicit `inputs` list does not skip ignored files: a dry run
with `inputs: ["**/package.json"]` on `//#check` hashed 1,989 files, 1,929 of them under `node_modules`. With
`"!**/node_modules/**"` added it hashed 227, the tracked ones plus one untracked file. The Turborepo reference says the
same: using `inputs` "opts you out of `turbo`'s default behavior of considering `.gitignore`". So the list needs its
negations, and law CI5 holds them.

## How others do it

- **Bazel** declares every input of an action and runs it in a sandbox, which "prevents the action from accidentally
  using any input files that are not declared"; without it "Bazel doesn't know if a tool uses undeclared input files"
  (https://bazel.build/docs/sandboxing). Turbo and Vitest have no sandbox, so the recorder below is the check a
  sandbox gives for free.
- **Nx** hashes a target's `inputs`, and "if any of the `inputs` change, the cache is invalidated". It advises narrow
  `{workspaceRoot}` globs, since broad ones pull in every ignored file (https://nx.dev/docs/reference/inputs).
- **Turborepo** reruns a task only when a file its `inputs` cover changes; `$TURBO_ROOT$` starts a glob at the repo root,
  and explicit inputs drop `.gitignore` (https://turborepo.dev/docs/reference/configuration#inputs). Its task guide
  lists root tasks for "scripts without a package scope" and says nothing against caching them
  (https://turborepo.dev/docs/crafting-your-repository/configuring-tasks).
- **Our own precedent.** M4 (https://github.com/kamp-us/tea-fabrika/pull/2569) made package tests declare root reads as
  `$TURBO_ROOT$` inputs, held by the `fabrika/declared-reads` lint rule. https://github.com/kamp-us/tea-fabrika/pull/2639
  deleted that rule when lint became plain oxlint, and the 2576 plan found that a dependency's declared inputs never
  reach a dependent's hash. Today `kalfa/program`, `kalfa/github` and `scripts` keep declared root inputs with no guard.
  A lint rule could only see literal paths; the repo tests build paths from globs, workspace lists and child
  processes, so this plan checks what actually runs.
- Elm and Erlang/OTP have no counterpart: build caching is outside them.

Decision 0099 is the rule this follows: turbo picks what runs and replays unchanged tasks from the cache. Decision 0098
(each package owns its parts) argues for moving tests into packages over time; Q2 names the one move that pays now.

## The shape

### `turbo.json`

```jsonc
// Sketch. The root's whole-repo tests (the `repo` Vitest project). The inputs are every file they read; the
// `repo-inputs` project's law (.github/ci/check.inputs.test.ts) fails when one is missing. Explicit inputs hash
// ignored files too, so the negations stay.
"//#check": {
  "inputs": [
    "**/*.repo.test.{ts,tsx}",
    "vitest.config.ts", "scripts/vitest.setup.ts", "scripts/testhome.ts",
    "**/vitest.config.ts", "**/vitest.integration.config.ts", "**/*.integration.test.*",
    "kalfa/quality/src/vitest/**", "next/packages/vitest/src/**",
    "**/package.json", "pnpm-workspace.yaml", "pnpm-lock.yaml", "patches/**",
    "**/turbo.json", "**/tsconfig*.json",
    ".github/workflows/**", ".github/actions/**", ".github/ci/**",
    ".changeset/**", "layer-rules.json", "stryker.config.json",
    "next/apps/fabrika/src/exam/rows.ts", "kalfa/effect-peers/*/src/**",
    "!**/node_modules/**", "!**/.turbo/**"
  ]
}
```

- No `outputs` key: turbo caches the logs alone, and the run summary keeps `"outputs": null` for `//#check`, which
  FT7 in `fast-times.repo.test.ts` pins. The build checks a real summary.
- No `dependsOn`: the root package depends on no workspace package, and every workspace file the tests import is
  listed. CI1 holds that.
- `globalDependencies` (`tsconfig.base.json`, `.oxfmtrc.json`) and `globalEnv` (both depth names) already reach the
  hash. So main's full-depth run caches apart from the pull requests' fast-depth runs.
- `**/tsconfig*.json` is listed though no traced JS read one: Vite's transform reads them in native code, which no
  Node hook sees. It is listed by hand, with that reason in the comment.
- The list starts from the measured reads. The build may narrow or widen a glob; CI1 to CI6 decide.

### The read recorder (`.github/ci/reads.ts`)

A setup file of the `repo` project starts it in each worker before the test file loads, and writes the worker's
records into the run folder that `@kalfa/quality/vitest` already provides (`inject("runFolder")`).

```ts
// Sketch. One thing a repo test touched, as the recorder saw it.
const Read = Schema.Union([
  Schema.TaggedStruct("file", { path: Schema.String }), // bytes read: readFile*, createReadStream, open "r"
  Schema.TaggedStruct("glob", { cwd: Schema.String, patterns: Schema.Array(Schema.String) }), // fs.globSync, fs.promises.glob
  Schema.TaggedStruct("spawn", {
    command: Schema.String,
    args: Schema.Array(Schema.String),
    cwd: Schema.String,
  }),
]);
type Read = typeof Read.Type;

// One record file per test file: the file it ran for, and what it touched.
const Trace = Schema.Struct({ test: Schema.String, reads: Schema.Array(Read) });

/** Wraps node:fs and node:child_process, then syncs the ESM bindings (syncBuiltinESMExports), so a test's
 *  `import { readFileSync } from "node:fs"` goes through the wrap. `stop` puts the originals back. */
declare const record: () => { readonly stop: () => ReadonlyArray<Read> };
```

- Lists and stats are not records. A `readdir` alone does not decide an outcome the tests check (integration-split
  lists every package folder, yet only the `*.integration.test.*` names matter, and those come from its glob). A stat
  of a missing file (Vite looks for 10 `postcss` config names) is not a read.
- `alchemy-lifecycle.repo.test.ts` also mocks `childProcess.spawn` and calls `syncBuiltinESMExports`. The recorder
  wraps first, so the mock wraps the recorder's wrapper, and its restore puts the wrapper back. The build runs the
  file to confirm.

### The `repo-inputs` project and `pnpm check`

```ts
// vitest.config.ts, sketch
{ extends: true, test: { name: "repo", include: ["**/*.repo.test.{ts,tsx}"],
    setupFiles: [/* shared ones */, ".github/ci/reads.setup.ts"] } },
// Runs after `repo` (Vitest's sequence.groupOrder): its law reads what the repo tests touched.
{ extends: true, test: { name: "repo-inputs", include: [".github/ci/*.inputs.test.ts"], sequence: { groupOrder: 1 } } },
```

`package.json`: `"check": "vitest run --project repo --project repo-inputs"`. `.github/ci/package.json`'s `test`
script excludes `*.inputs.test.*` as it already excludes `*.repo.test.*`. `check.yaml` keeps its step unchanged; the
step's comment and the root config's comment stop saying "uncached, on every run".

**Why the law holds itself.** `check` runs only when an input changes. Any change that adds a read has to change an
input: a test file (`**/*.repo.test.*`), a module it imports (CI1 makes each one an input), a config (CI1), data a path
is built from (an input, because it is itself read), a new file a glob finds (CI2) or an installed package (the
lockfile). So the run that adds a read is a run where CI1 runs and sees it.

## One value traced through

1. A pull request changes `kalfa/ledger/src/MemoryLedger.ts` alone. No input glob matches it. `turbo run check`
   computes the same hash as main's last run and prints `cache hit, replaying logs`. The step takes turbo's startup
   and the remote fetch (the 3 s doubt).
2. A pull request adds `.changeset/ledger-fast-count.md`. `.changeset/**` matches, the hash changes, and Vitest runs
   the `repo` project (about 14 s in CI). The recorder logs the changesets test's `glob` over `.changeset/*.{md,json}`
   and its `file` reads. Then `repo-inputs` runs CI1 to CI6: each read is in the dry run's inputs, and green.
3. A later pull request adds `readFileSync(join(repo, "README.md"))` to `jobs.repo.test.ts`. The test file is an
   input, so `check` runs. CI1 finds `README.md` in the trace but not in the dry run's inputs, and fails:
   `README.md is read by .github/ci/jobs.repo.test.ts and is not an input of //#check`.

## Laws

All live in `.github/ci/check.inputs.test.ts` (project `repo-inputs`) except CI7. The input for CI1 to CI6 is the one
real tree, as for CJ1 and R1 in `.github/ci`: a drawn tree would test turbo, not our list. CI2 and CI7 draw inputs.
Seeds are fixed, and counts read `runsFor` from `@kampus/vitest`, as `lint.repo.test.ts` does.

| Law                                                                                                         | Kind                                                           | What it checks                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Plants (each must turn it red)                                                                                                                                                                                                                                                                                              |
| ----------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CI1: every file the repo tests read is an input of `//#check`                                               | test                                                           | The union of (a) each `file` record inside the repo, (b) each module the repo tests and the `repo` project's setup files import (esbuild metafile, third-party left out), (c) each file Vitest's loader reads for the root config's projects and for every `**/vitest.integration.config.ts` (`configFileDependencies`, through `createVitest` as integration-split does), is a key of `inputs` in `turbo run check --dry=json`'s `//#check` entry. A read under `node_modules` (d) requires `pnpm-lock.yaml` among the inputs instead. Every `**/*.repo.test.*` file has a trace, or CI1 fails and says to run the whole project. | Drop `.changeset/**` (a). Drop `next/apps/fabrika/src/exam/rows.ts` (b). Drop `kalfa/quality/src/vitest/**` (c). Drop `pnpm-lock.yaml` (d). Add a `README.md` read to `jobs.repo.test.ts` (a). Run with one repo test left out (no trace).                                                                                  |
| CI2: every file a repo test's glob would find is an input                                                   | test, property                                                 | For each glob source, (g) a traced `glob` inside the repo, the `repo` project's `include`, and a `git ls-files <pattern>` spawn, draw paths that the pattern matches, rebased to the repo root, and assert the input list (read from `turbo.json`, negations applied) matches each.                                                                                                                                                                                                                                                                                                                                                | Narrow `**/package.json` to `kalfa/*/package.json` (g1, LowEnd's `next/apps/*/package.json`). Narrow `**/*.integration.test.*` to `**/*.integration.test.ts` (g2). Narrow `**/*.repo.test.{ts,tsx}` to `.github/ci/*.repo.test.ts` (g3). Narrow `.github/workflows/**` to `.github/workflows/*.yaml` (g4, depth's `*.yml`). |
| CI3: the law's reading of the input globs agrees with turbo's on every tracked file                         | test                                                           | For every file of `git ls-files`, picomatch over the `turbo.json` list (`dot: true`, negations) says "in" exactly when the dry run lists it. CI2 evaluates drawn paths with picomatch, so this keeps that reader honest.                                                                                                                                                                                                                                                                                                                                                                                                           | Test-side only, since the plant is in the law's own reader: drop `dot: true` (every `.github/` and `.changeset/` file disagrees).                                                                                                                                                                                           |
| CI4: every child process a repo test starts in the repo is one the law knows, and what it reads is an input | test                                                           | Each `spawn` record whose `cwd` is inside the repo matches a row of a table: `git ls-files <patterns>` (its patterns go to CI2), `pnpm -r ls` (needs `pnpm-workspace.yaml`, `**/package.json`), turbo's binary with `--dry=json` (needs `**/turbo.json`, `**/package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`). A spawn in a temp folder needs nothing. Any other spawn in the repo fails, naming it.                                                                                                                                                                                                                        | Add `spawnSync("cat", ["README.md"], { cwd: repo })` to a repo test (e). Drop `**/turbo.json` from the inputs.                                                                                                                                                                                                              |
| CI5: the hash holds no ignored file                                                                         | test                                                           | Every key of the dry run's `//#check` inputs is in `git ls-files --cached --others --exclude-standard`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Drop `!**/node_modules/**` (1,929 files, measured).                                                                                                                                                                                                                                                                         |
| CI6: the task is cached and narrow                                                                          | test                                                           | The dry run's `resolvedTaskDefinition.cache` is `true`, and neither `README.md` nor any tracked file under `kalfa/ledger/src/` is an input (pinned: none is read, per the trace).                                                                                                                                                                                                                                                                                                                                                                                                                                                  | Put back `"cache": false`. Replace the list with `["$TURBO_DEFAULT$"]`.                                                                                                                                                                                                                                                     |
| CI7: the recorder records each kind of read                                                                 | test, property, plain `@tea-fabrika/ci` test (`reads.test.ts`) | Drawn calls over the API kinds (r1 to r6) with drawn path forms (p1 to p3) on a temp folder: the records equal the model's list; `stop` restores every original function.                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Skip `fs.promises` (r3). Skip the URL form (p2). Leave out `syncBuiltinESMExports` (a named ESM import goes unrecorded, r1). Record a `stat` as a `file` (r7).                                                                                                                                                              |

No law is a lint rule: the check is on what runs, not on the shape of code. No law is host-only: CI1 to CI6 start only
`turbo --dry=json` and `git`, which the repo tests already start on the laptop.

## Generators

- (a) A file a repo test reads by path (trace).
- (b) A module a repo test or a setup file imports (static).
- (c) A file Vitest's loader reads for a config.
- (d) A read under `node_modules`.
- (e) A child process with its `cwd` in the repo.
- (g1) A glob with a `*` folder segment: draw a fresh folder name.
- (g2) A glob with a `*` extension: draw `ts`, `tsx`, `mts`, `js`, `mjs`.
- (g3) A glob with `**`: draw 0 to 3 folder segments.
- (g4) A glob with `{a,b}`: draw each side.
- (g5) A drawn segment that starts with a dot (`.agents`), for every glob above.
- (r1) Sync read: `readFileSync`, `openSync(path, "r")`. (r2) Callback: `readFile`. (r3) `fs.promises.readFile`,
  `fs.promises.open`. (r4) `createReadStream`. (r5) `globSync` and `fs.promises.glob`, one pattern or a list. (r6)
  `spawnSync`, `spawn`, `execFileSync`. (r7) `statSync` and `readdirSync`, which must not be recorded.
- (p1) Path as a string. (p2) As a `file:` URL. (p3) As a Buffer.

## Files

| File                              | Change                                                                           | Product lines expected |
| --------------------------------- | -------------------------------------------------------------------------------- | ---------------------: |
| `turbo.json`                      | `//#check`: drop `cache: false`, add the inputs and their comment                |                     30 |
| `vitest.config.ts`                | `repo` gets the recorder's setup file; new `repo-inputs` project; header comment |                     12 |
| `package.json`                    | `check` runs both projects                                                       |                      1 |
| `.github/ci/reads.ts`             | The recorder: `Read`, `Trace`, `record`                                          |                     90 |
| `.github/ci/reads.setup.ts`       | Starts the recorder per test file and writes its `Trace` to the run folder       |                     25 |
| `.github/ci/package.json`         | `test` excludes `*.inputs.test.*`                                                |                      1 |
| `.github/workflows/check.yaml`    | The `check` step's comment only                                                  |                      2 |
| `.github/ci/check.inputs.test.ts` | CI1 to CI6                                                                       |     0 (about 260 test) |
| `.github/ci/reads.test.ts`        | CI7                                                                              |     0 (about 120 test) |

`kalfa/effect-peers/**` and `.github/ci/config.json` stay untouched (ticket 3339's lane).

## Size

About 160 product lines and 380 test lines, about 4 agent hours with the CI evidence. One pull request, in the
laws-and-build order.

1. **The laws.** `reads.test.ts` (CI7) and `check.inputs.test.ts` (CI1 to CI6), seen red on main: CI1 has no trace,
   CI6 sees `cache: false`. Each plant is run and named in the commit body.
2. **The build.** `reads.ts`, `reads.setup.ts`, the two projects, the `check` script, the `turbo.json` inputs and the
   comments. `pnpm check` green, then `nice -n 15 pnpm exec vitest run .github/ci/reads.test.ts`, `pnpm lint`,
   `nice -n 15 pnpm exec turbo run test typecheck --affected`.
3. **CI evidence**, below. The work is not done until it is in the pull request body.

## CI evidence (the ticket's third criterion)

- **Before**, by the ticket's method: step timestamps of the `check` step, median 14.9 s over 12 all-cached pull
  request turbo jobs on 2026-12-05. The lead recomputes it over the last 10 such jobs before the merge, with the
  script below, so before and after use one method.
- **On the pull request (the build).** The first run's `check` is a miss, since `turbo.json` changed. Then
  `gh run rerun <run> --job <turbo job>`: the same tree, so `check` must log `cache hit, replaying logs`. Record both
  step times. If the hit takes 3 s or more, say so in the body with the step's log lines (that is Q1's doubt
  landing).
- **After the merge (the lead).** The first 10 passing `check.yaml` pull request runs on a base that holds this merge,
  whose turbo step shows every `test` and `typecheck` task cached and whose `check` step replayed. Median of the
  `check` step's time, posted on the ticket with each run's URL.

```sh
# Sketch: one run's check step time, and whether it was a hit.
job=$(gh run view "$run" --repo kamp-us/tea-fabrika --json jobs -q '.jobs[] | select(.name=="turbo") | .databaseId')
gh api "repos/kamp-us/tea-fabrika/actions/jobs/$job" \
  -q '.steps[] | select(.name=="check") | [.started_at, .completed_at] | @tsv'
gh run view "$run" --repo kamp-us/tea-fabrika --job "$job" --log | grep -E 'Cached:|cache hit, replaying logs'
```

## Words

No new domain word: today's tooling in `.github/ci` has no glossary context. New code names, said plainly:
`Read`, one file, glob or child process a repo test touched; `Trace`, one test file's reads; `record`, start
recording; `repo-inputs`, the Vitest project whose law checks the cache inputs of `//#check`. The industry word for
the list is turbo's own: inputs.

## Open questions

Each has a lean the lead can take. None needs the owner: no person sees a change, nothing runs on the owner's Mac, no
paid account.

- **Q1. Is a hit under 3 s by median?** Lean: ship and measure, 70%. If it is not, the next step is to run `check` in
  the same turbo call as `test` and `typecheck`, which saves a startup and a graph build. That is a change to
  `check.yaml`'s step, so it gets its own ticket.
- **Q2. Take the Alchemy law out of the repo tests now?** It is 10.9 of the 13.8 s, and only its first case reads root
  files. Its runtime case is a plain test of the installed package. Moved into `@kampus/fabrika`'s own test with
  `$TURBO_ROOT$/pnpm-workspace.yaml`, `$TURBO_ROOT$/pnpm-lock.yaml` and `$TURBO_ROOT$/patches/**` declared, a miss of
  `check` would take about 4 s instead of 14 s. Lean: a follow-up ticket, not this pull request, 75%: it changes
  `next/`, it needs the same guard for a package task, and this plan's numbers hold without it. Cost of waiting: about
  4 s on 40% of pull requests.
- **Q3. Where does the recorder live?** In `.github/ci/` now (lean, 75%), and in `@kalfa/quality/vitest` once a second
  user appears: the three packages that declare `$TURBO_ROOT$` inputs have no guard since the `declared-reads` rule
  went. Moving it later is a `git mv` plus a release note.
- **Q4. Does the law's extra time on a miss pay?** CI1 to CI6 add one `createVitest` load, 18 integration config
  loads, an esbuild pass and one turbo dry run, about 4 to 5 s after the repo tests, on the 40% of pull requests that
  miss. Lean: yes, 80%. A silent skip is worse than today, and the alternative, a hand list, goes stale unseen.

## What this plan cannot tell us

- A read the recorder cannot see: native code (Vite's transform reading `tsconfig*.json`, listed by hand), a child
  process outside CI4's table that only reads (CI4 fails on it, so the gap is closed by a red run, not silence), and
  environment variables. The repo tests read only the two depth names, which `globalEnv` hashes; a new variable is not
  caught.
- The runner image's own tools (git, the turbo binary's behavior) are not in the hash.
- The 40% comes from 200 pull requests over six days, after the ledger joined the low-end run; a quieter week may change
  more `.changeset/` notes and fewer manifests.
- picomatch and turbo's glob reader may differ on a path no tracked file has; CI3 proves agreement only on real files.
- The hit time in CI is not measured until the build's rerun.

## Findings

- `scripts/tsconfig.json` lines 3 to 4 point at `oxlint-plugins/duplicate-packages.repo.test.ts`, which
  https://github.com/kamp-us/tea-fabrika/pull/2639 deleted (`git log -1 -- oxlint-plugins/duplicate-packages.repo.test.ts`
  gives 20d91b98a).
- `kalfa/program`, `kalfa/github` and `scripts` declare `$TURBO_ROOT$` inputs in their `turbo.json`, and no check has
  held such lists since the `fabrika/declared-reads` rule was deleted in https://github.com/kamp-us/tea-fabrika/pull/2639.
  Ticket 3339's branch adds a `kalfa/effect-peers/4.2.0/turbo.json` of 65 lines in the same unguarded way.
- Ticket 3339's branch (`umut/t3339-low-end-per-package`) adds a `git ls-files '*turbo.json'` spawn and a second turbo
  dry run to repo tests. Both are covered by the draft inputs (`**/turbo.json`) and by CI4's table, whichever pull
  request lands second.
