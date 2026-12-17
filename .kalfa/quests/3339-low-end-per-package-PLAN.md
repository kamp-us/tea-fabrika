# 3339: one low-end turbo task per listed package

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3339. Today's tooling (`kalfa/`, `.github/`), not `next/`.

## The answer

The low-end folder keeps its one package and gets nine turbo tasks, one per listed package, each named
`low-end:<slug>`. Each task runs one vitest project of the run it already has, and depends on that package's
`transit` alone, so its hash moves only when that package or its own dependencies change. The folder's `test` task
`dependsOn` all nine, so CI's unchanged `turbo run test --affected` reaches them, and the eight a change does not reach
replay from the remote cache. The step limit goes back to its default of 30.

```jsonc
// kalfa/effect-peers/4.2.0/turbo.json (sketch, two of nine tasks shown)
{
  "extends": ["//"],
  "tasks": {
    "test": {
      "dependsOn": ["$TURBO_EXTENDS$", "low-end:codehost", "low-end:github", "...seven more"],
    },
    "low-end:github": {
      "dependsOn": ["@kalfa/github#transit", "@kalfa/quality#transit"],
      "inputs": ["$TURBO_DEFAULT$", "$TURBO_ROOT$/pnpm-workspace.yaml"],
      "outputs": [".turbo/low-end/github/test-report.json"],
    },
    "low-end:markdown": {
      "dependsOn": ["@kalfa/markdown#transit", "@kalfa/quality#transit"],
      "inputs": ["$TURBO_DEFAULT$"],
      "outputs": [".turbo/low-end/markdown/test-report.json"],
    },
  },
}
```

```jsonc
// kalfa/effect-peers/4.2.0/package.json scripts (sketch)
"test": "vitest run --project @kalfa/effect-peers-4.2.0 --exclude '**/*.{visual,repo}.test.*'",
"low-end:github": "vitest run --project '@kalfa/github on effect 4.2.0' --outputFile.json=.turbo/low-end/github/test-report.json",
"low-end:markdown": "vitest run --project '@kalfa/markdown on effect 4.2.0' --outputFile.json=.turbo/low-end/markdown/test-report.json",
```

The ticket's open point, "can turbo name a task per package without arguments after `--`": yes. The arguments live in
the package's own scripts, which turbo hashes as part of `package.json` the same way on every machine. Nothing is passed
after turbo's `--`, and the CI line does not change.

## Doubts first

1. **The step limit back to 30 holds for a change that reaches one or a few packages. It may not hold for one that
   reaches everything (70%).** The split does not shrink the total work; it lets turbo skip what a change misses, and
   it runs two low-end tasks at once (2 tasks x 2 workers, the 4 cores `config-value.mjs` allows) where today one task
   uses 2 workers. A change to `@kalfa/quality` or `@kalfa/diagnostics`, or to this folder, still misses all nine. The
   measured queue run (https://github.com/kamp-us/tea-fabrika/actions/runs/47486859392, job 145570415656) timed out at
   **45** minutes, with ledger's own `test` at 1,350 s and the low-end task still running. My estimate for that run
   after the split: about 34 minutes of 4-core work, so over 30. My call: drop the key, as the ticket says, because
   every pull request that reaches one package gets the fast path and a whole-reach run is rare. The build reads this
   pull request's own turbo step (it misses all nine low-end tasks). If that step alone passes 25 minutes, the build
   keeps 45, says so in the body, and files a ticket. The limit is a setting either way.
2. **"Ledger's suite stops running twice" is read as "stops running when the change does not reach ledger" (80%).**
   When a change does reach ledger, its suite runs twice: once in `@kalfa/ledger#test` on the pin, once in
   `low-end:ledger` at the low end. While both are effect 4.2.0 that is the same bytes twice, but the 3197 call says
   the low-end run is never skipped, "because a check that never runs rots, and as a turbo task with the same inputs it
   is mostly a cache hit" (https://github.com/kamp-us/tea-fabrika/issues/3197, first comment). That reason was wrong
   for one task over nine packages. This plan makes it true. Skipping while pin and low end match would reverse a
   call, so it is not done here.

## What I read

- `AGENTS.md`, the plan skill, `.agents/skills/plan/references/design.md`, the ticket (no comments, no parent).
- `kalfa/effect-peers/4.2.0/{package.json,vitest.config.ts,src/Run.ts,src/LowEnd.ts,src/version.setup.ts}` and its
  three law files, LE1 to LE15.
- `turbo.json`, every package `turbo.json` (`scripts/`, `.github/ci/`, `kalfa/github/`, `kalfa/program/`),
  `.github/workflows/check.yaml` (turbo job), `.github/ci/config.json`, `.github/ci/config-value.mjs`,
  `.github/ci/fast-times.ts` and FT4 in `.github/ci/fast-times.repo.test.ts`, `.github/ci/depth.repo.test.ts` (it
  already dry-runs turbo in a repo test), `.github/ci/integration-split.repo.test.ts`, `kalfa/quality/src/vitest/Base.ts`.
- Decisions [2563](../decisions/2563-each-package-owns-its-own-parts.md),
  [2523](../decisions/2523-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md); the 3197 plan
  (`.kalfa/quests/3197-effect-4-2-PLAN.md`) and its calls; PR https://github.com/kamp-us/tea-fabrika/pull/3325.
- Settled search: `rg -il` for "low end", "low-end", "turbo", "affected", "per package", "cache hit" over decisions,
  glossaries, patterns and runbooks. Hits: 2523 only (plus 1878 and 1885, which are about the ledger, not CI). No
  glossary holds "low end"; its words live in `LowEnd.ts`'s header.
- Versions from `pnpm-lock.yaml`: turbo 2.11.13, vitest 5.1.2. Turbo's docs ship inside the installed package
  (`node_modules/turbo/docs/`), so every turbo claim below is from that version's own docs.

## How others do it

- **Turborepo (read, 2.11.13 docs).** The unit of caching and selection is one package's task.
  - `reference/package-configurations.mdx`: a package `turbo.json` with `"extends": ["//"]` may add "New task specific
    to this package". `dependsOn` takes `$TURBO_EXTENDS$` as its first entry to add to the root's list.
  - `reference/configuration.mdx`, "Arbitrary task relationships": `dependsOn` may name `pkg#task`.
  - `crafting-your-repository/configuring-tasks.mdx`: transit nodes, scriptless tasks whose only job is to carry a
    dependency's hash. This repo already uses them (`transit`, `^transit`).
  - `crafting-your-repository/caching.mdx`: a task's hash takes its package's files, its package's lockfile slice and
    its resolved task definition. Arguments after `--` change every task's hash, which is why CI passes none.
  - `reference/run.mdx`: `--affected` is `--filter=...[base...HEAD]`, changed packages plus their dependents, and with
    `futureFlags.affectedUsingTaskInputs` (on here) it works task by task.
- **Our own run proves the hashing.** `turbo run test --filter=@kalfa/effect-peers-4.2.0 --dry=json` on the worktree
  gives `@kalfa/effect-peers-4.2.0#test` hash `e48463a4705683e7`, the same hash CI executed on PR
  https://github.com/kamp-us/tea-fabrika/pull/3356. Its only dependency is the folder's own `transit`, which depends on
  all ten `@kalfa/*#transit` tasks. That is the whole bug: one hash over nine packages.
- **Bazel and Nx (known, not re-read today).** Bazel gives each test its own target, hashed from its own dependency
  graph. Nx's "atomizer" splits one big target into one cached task per unit for the same reason. Both match
  the shape here: one cached unit per thing that changes on its own.
- Elm and Erlang/OTP have nothing to say about build caching; nothing borrowed.

## Options weighed

| Option                                                             | What holds                                                                                                                                                       | What is lost                                                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **(A) Nine tasks in the low-end package (picked)**                 | One folder is the low end, as `LowEnd.ts` and the 3197 plan say. CI line unchanged. Each package's tests run on the low end only when that package's hash moves. | Nine scripts and nine task entries must match `listed`, so a law holds them together. Reports need their own paths, so the fast-times glob widens by one `**`.                                                                                                                                                                   |
| (a) A `test:low-end` script in each listed package                 | turbo's plain package-level `--affected`                                                                                                                         | Each published package reaches into a private sibling's `node_modules` and `Run.ts`, against 2563. The listed package cannot depend on the low-end package (a cycle), so its hash would need `$TURBO_ROOT$` globs into another package. Running `turbo run test --filter=@kalfa/ledger` would also start the low end every time. |
| (b) One task, inputs narrowed per vitest project                   |                                                                                                                                                                  | Not possible: turbo hashes a task, not a vitest project. One task is one hash.                                                                                                                                                                                                                                                   |
| (c) One workspace package per listed package under `4.2.0/<slug>/` | Standard `test` task, no new task names, no glob change                                                                                                          | Nine more packages, each with its own manifest, config and `boundary-rules.json` row. `version.setup.ts` reads its version from its folder name, so it moves. `LowEnd`'s inputs change from devDependencies to folders, so LE11's reading changes too. Every new published package becomes a new folder.                         |
| (d) Anything else in turbo's docs                                  |                                                                                                                                                                  | Nothing per-subtask exists. `with` is for sidecar tasks, and tags only select.                                                                                                                                                                                                                                                   |

Call: (A), 80% sure. It is turbo's own documented shape (package-added tasks, `pkg#task` dependencies, transit nodes),
it keeps one owner for the low end (2563), and it changes no CI command (2523: the tool picks, the cache replays).

## The shape

Sketch of the one new pure function, in `src/Run.ts` beside `listed`, `project` and `run`:

```ts
/** One low-end turbo task: one listed package's unit tests on this folder's effect, hashed on that package alone. */
export interface LowEndTask {
  /** The listed package, `@kalfa/ledger`. */
  readonly name: string;
  /** The turbo task and package.json script, `low-end:ledger`. */
  readonly task: string;
  /** The script: the package's one vitest project, its report at `report`. */
  readonly script: string;
  /** The listed package's transit, then each test tool's: what this task's hash reads beside this folder. */
  readonly dependsOn: ReadonlyArray<string>;
  /** `$TURBO_DEFAULT$`, then the `$TURBO_ROOT$` reads the package's own `test` task declares. */
  readonly inputs: ReadonlyArray<string>;
  /** This task's own report, under `.turbo/`, where the fast-times step reads it. */
  readonly report: string;
}

/** The test tools: this folder's @kalfa/* dev dependencies that are not listed (today, @kalfa/quality). */
export const tools = (manifest: Manifest): ReadonlyArray<string>;

/**
 * The low-end tasks, one per listed package, in `listed` order. `rootReads` is each listed package's own
 * `tasks.test.inputs`, from its turbo.json, or nothing when it has none; only the `$TURBO_ROOT$` entries are copied,
 * since a package-relative glob would resolve against this folder.
 */
export const tasks = (
  listed: ReadonlyArray<string>,
  tools: ReadonlyArray<string>,
  lowEnd: string,
  rootReads: (name: string) => ReadonlyArray<string>,
): ReadonlyArray<LowEndTask>;
```

The slug is the name without `@kalfa/` (`listed` already keeps only `@kalfa/*` names, so slugs are unique). The project
name is the one `project` already sets: `` `${name} on effect ${lowEnd}` ``. A test that runs in a listed package's
project and reads a root file (today: `kalfa/github/src/Package.test.ts` and `kalfa/program/src/Package.test.ts` read
`pnpm-workspace.yaml`) is read by the low-end task too, so the task declares the same root read. Without this a
workspace-file change replays a stale low-end pass. Today's single task has that gap as well (Findings 1).

What changes in each file:

- `package.json`: `test` runs only the folder's own project (`--project @kalfa/effect-peers-4.2.0`). One
  `low-end:<slug>` script per listed package, written exactly as `tasks` gives it. `vitest.config.ts` stays as it is:
  one config, all projects, and each script picks one.
- `turbo.json` (new): `test.dependsOn` is `["$TURBO_EXTENDS$", ...task names]`. Each task carries its `dependsOn`,
  `inputs` and `outputs: [report]`. Plain JSON, no comments, so laws read it with `JSON.parse`.
- `.github/workflows/check.yaml`, the "fast times" step: `--files '**/.turbo/test-report.json'` becomes
  `--files '**/.turbo/**/test-report.json'`, so the per-task reports are tabled. The comment above the turbo job
  that says "each package's test run writes its JSON report" gains "and each low-end task its own".
- `.github/ci/config.json`: back to `{}`, as it was before PR 3325, so `turbo_run_timeout_minutes` is the default 30 in
  `config-value.mjs` (see Doubt 1).
- Comments: `Run.ts`'s header and `vitest.config.ts`'s say the run is split into one turbo task per package, and why.

Settings check ("is this a setting?"): the step limit already is one. The task names, report paths and dependencies are
derived from `listed`, never chosen, so they are not settings. Turbo concurrency and vitest workers stay where they are
(`config-value.mjs`).

## One change traced

A pull request edits `kalfa/markdown/src/Heading.ts` only.

1. `turbo run test --affected`: `@kalfa/markdown#transit` and `#test` match the changed file. The low-end package
   depends on markdown, so `@kalfa/effect-peers-4.2.0#test` is selected too.
2. Its `dependsOn` schedules `transit` and all nine `low-end:*` tasks.
3. `low-end:markdown`'s hash reads this folder's files, its script, `@kalfa/markdown#transit` (changed) and
   `@kalfa/quality#transit`. New hash, cache miss: runs `vitest run --project '@kalfa/markdown on effect 4.2.0'`,
   about 80 s of wall time (163 s of file time on 2 workers in PR 3356's run).
4. `low-end:ledger`'s hash reads `@kalfa/ledger#transit`, whose chain is ledger, diagnostics, transport, config and
   quality, and not markdown. Same hash as main's last run, a remote-cache hit, replayed in under a second with its
   report. The same holds for the other seven.
5. `@kalfa/effect-peers-4.2.0#test` misses (its dependency `low-end:markdown` moved) and runs the folder's own laws,
   about 2 s.
6. The fast-times step reads `kalfa/effect-peers/4.2.0/.turbo/low-end/markdown/test-report.json` as measured, and
   names the eight replayed tasks as left out, as it does for any replayed task.

Today the same change reruns all nine: 1,666 s for the one task in PR 3356's run.

## Laws

| Id   | Kind                                            | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | Generators                                                                                                  | Plant (the wrong product rule that turns it red)                                                                                                                                                                                                                                                                                                                      |
| ---- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| LE16 | test, property, `src/config.test.ts`            | `tasks` gives one task per listed name, in order. Each has `task` `low-end:<slug>`. Its `script` runs exactly the project `<name> on effect <lowEnd>` (no wildcard) and writes its report to its own `report` under `.turbo/`. Its `dependsOn` is exactly `<name>#transit` then each tool's `#transit`, with no bare `transit` or `^transit` and no other listed name. Its `inputs` are `$TURBO_DEFAULT$` then exactly the `$TURBO_ROOT$` entries of its own `rootReads`. Task names and reports are all distinct.                                                                              | (n), (p), (r), (t), (v)                                                                                     | (a) `dependsOn: ["transit", ...]`: every listed package feeds every task. (b) `--project '<name>*'`, red on (p): `@kalfa/git*` takes github too. (c) copy every `rootReads` entry, red on (r): a package-relative glob leaks in. (d) tools left out of `dependsOn`, red on (t). (e) slug cut to the part before the first `-`, red on (p) names like `a-b` and `a-c`. |
| LE17 | test, `src/config.test.ts`                      | This folder's files match `tasks(listed(manifest), tools(manifest), "4.2.0", <each listed package's turbo.json test inputs, read through node_modules/<name>/turbo.json>)`: `scripts` hold `test`, `typecheck` and exactly one `low-end:*` per task, each equal to its `script`. `turbo.json`'s `test.dependsOn` is `$TURBO_EXTENDS$` then every task name, and each task entry is exactly `{dependsOn, inputs, outputs: [report]}`. `test` runs only the folder's own project. A mismatch prints the expected script and task entry, so a new listed package's fix is a paste.                 | none: the input is this folder's two real files; a draw over made-up files would test `JSON.parse`.         | (f) drop `low-end:markdown` from `test.dependsOn`. (g) add a devDependency `@kalfa/x` with no script. (h) `test` script without `--project`, so the folder's `test` runs all nine again. (i) drop `$TURBO_ROOT$/pnpm-workspace.yaml` from `low-end:github`.                                                                                                           |
| LE18 | repo test, `src/LowEnd.repo.test.ts`            | Turbo itself reads the config as LE17 means it: `turbo run test --filter=@kalfa/effect-peers-4.2.0 --dry=json` (spawned as `depth.repo.test.ts` does) lists every `low-end:*` task among `#test`'s dependencies, each with the script as its command and its report as its one output. For each listed package, the packages whose `#transit` its low-end task reaches, by walking the dry run's `dependencies`, are exactly that package, its workspace dependency closure (from the `package.json` files' `workspace:` specs) and the tools' closures. No other listed package is in the set. | none: the input is the real repo's nine packages, all checked on every run (finite list, as FT4 does).      | (a) again, seen by turbo: `low-end:markdown` reaches all ten. (j) `dependsOn: ["@kalfa/quality#transit"]` only: markdown missing from its own task's reach. (f) again: the task is not reached from `test`.                                                                                                                                                           |
| FT10 | repo test, `.github/ci/fast-times.repo.test.ts` | Every `test-report.json` output declared in the root `turbo.json` or any package's `turbo.json` sits under a `--files` glob of check.yaml's "fast times" step (picomatch, as FT4 matches). The program, given that glob in a folder that holds `a/.turbo/test-report.json` and `a/.turbo/low-end/x/test-report.json`, tables both files (Node's `globSync`, as the step runs it).                                                                                                                                                                                                               | none: the outputs are the repo's real files, all checked; the scenario is one folder of two shapes, as FT6. | (k) leave the glob at `**/.turbo/test-report.json`: the low-end reports go untabled.                                                                                                                                                                                                                                                                                  |

No law for `config.json`: "a setting is code: its value lives in its config file" (`.kalfa/kalfa.toml`, the
decisions prompt), and `config-value.mjs` already has its laws. No host-only law: nothing here starts a process past `turbo --dry` and
`node fast-times.ts`, which the repo's tests already spawn.

## Generators

- **(n)** Listed names: unique arrays of 0 to 12 `@kalfa/<slug>`, slug `^[a-z][a-z0-9-]{0,10}$`, never `quality`.
  Zero names gives zero tasks.
- **(p)** Prefix and shared-head pairs: two slugs where one is the other's prefix (`git`, `github`) or both share a
  head before a `-` (`a-b`, `a-c`). They pass the `@kalfa/` filter and the uniqueness of names, and reach the check
  that each task's project, task name and report are its own (plants b and e).
- **(r)** Root reads: per name, 0 to 3 `$TURBO_ROOT$/<file>` entries mixed with package-relative entries
  (`$TURBO_DEFAULT$`, `src/**`, `!**/*.md`). Reaches the copy rule (plant c).
- **(t)** Tools: `@kalfa/quality` plus 0 to 2 other `@kalfa/*` names not in the listed draw. Reaches the tools part of
  `dependsOn` (plant d).
- **(v)** The low end: `X.Y.0`, X 1 to 9, Y 0 to 20. Reaches the project name and the version in each script.

## One-time proofs (in the pull request body, not laws)

Each needs a file edited outside a test, which a law must not do. LE18 guards the structure afterward.

1. **Hash.** With the build in place, run the dry run, edit one line in `kalfa/markdown/src/`, run it again, and undo
   the edit. Only `low-end:markdown`'s and `@kalfa/effect-peers-4.2.0#test`'s hashes move. Repeat with a line in
   `kalfa/diagnostics/src/`: every low-end task moves except `git`'s and `markdown`'s.
2. **Selection.** `nice -n 15 pnpm exec turbo run test --affected --dry=json` with the same markdown edit uncommitted:
   all nine `low-end:*` tasks are in the graph, so the CI line reaches them.
3. **Report folders.** One `pnpm run low-end:diagnostics` (the smallest, 26 s of file time) through turbo writes
   `.turbo/low-end/diagnostics/test-report.json`, which shows vitest makes the folder. Laptop-safe: unit tests only,
   no workerd. Run it with `nice -n 15`.

## How before and after are shown

- **Before** (cited, already measured):
  - PR https://github.com/kamp-us/tea-fabrika/pull/3356 touched `kalfa/program` only. Its turbo job,
    https://github.com/kamp-us/tea-fabrika/actions/runs/47492558227/job/145588522925, spent 27m48s on the test run:
    `@kalfa/program#test` 197 s and `@kalfa/effect-peers-4.2.0#test` 1,666 s, both misses.
  - The queue run from the ticket, https://github.com/kamp-us/tea-fabrika/actions/runs/47486859392 (job
    145570415656), hit the 45-minute limit. Its `pnpm-lock.yaml` change selected every package. Ledger's own `test`
    took 1,350 s, and the low-end task was still running when the step stopped.
  - The low end's file time per package in PR 3356's run, summed from its per-file lines: ledger 1,512 s, codehost
    511, git 361, program 183, config 182, markdown 163, transport 127, github 69, diagnostics 26.
- **After, in this pull request.** Once its first run is green (that run misses all nine low-end tasks and writes them
  to the remote cache), push one probe commit that changes one line of `kalfa/program/README.md` only. The PR's run
  then shows `@kalfa/program#test` and `low-end:program` as misses, the other eight `low-end:*` as `cache hit`, and the
  turbo step's time. Revert the probe in the next commit. Its run should be all hits for the low end.
- The body holds one table: task, cache status and seconds, for PR 3356's job and the probe's job, plus the turbo
  step's wall time for each, plus this PR's own all-miss run (which settles Doubt 1). Each cell links its job. Expected
  from the numbers above: the probe's step about 4 minutes against 27m48s.

## Files

| File                                               | Change                                                                           | Product lines expected |
| -------------------------------------------------- | -------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/effect-peers/4.2.0/src/Run.ts`              | `LowEndTask`, `tools`, `tasks`; header says the run is split per package and why | ~45                    |
| `kalfa/effect-peers/4.2.0/package.json`            | `test` runs the folder's project only; nine `low-end:*` scripts                  | ~10                    |
| `kalfa/effect-peers/4.2.0/turbo.json`              | new: `test.dependsOn` plus nine tasks                                            | ~60 (JSON)             |
| `kalfa/effect-peers/4.2.0/vitest.config.ts`        | comment only                                                                     | 2                      |
| `kalfa/effect-peers/4.2.0/src/config.test.ts`      | LE16, LE17                                                                       | 0 (~150 test)          |
| `kalfa/effect-peers/4.2.0/src/LowEnd.repo.test.ts` | LE18                                                                             | 0 (~70 test)           |
| `.github/workflows/check.yaml`                     | fast-times glob, one comment line                                                | 2                      |
| `.github/ci/fast-times.repo.test.ts`               | FT10                                                                             | 0 (~50 test)           |
| `.github/ci/config.json`                           | `{}`                                                                             | 1                      |

## Size

1. **The derivation.** `tasks` and `tools` in `Run.ts`, with LE16 red then green. About half an agent hour.
2. **The files.** `package.json` scripts, the new `turbo.json`, LE17 and LE18 red then green, and one-time proofs 1 to 3.
   About one agent hour.
3. **CI.** The fast-times glob with FT10, `config.json` back to `{}`, comments. About half an agent hour.
4. **Evidence.** The probe commit, its revert, and the before and after table in the body. Mostly CI wait time.

Checks at the end: `pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --affected`, `pnpm check`.
Note that `turbo run test` in the low-end package now runs nine tasks; on the laptop that is the whole low end (ledger's
included), so run it once, at the end.

## Words

No new caller-facing word, so nothing goes in a `GLOSSARY.md`: the low end has none, and its words live in
`LowEnd.ts`'s header. `Run.ts`'s header gains one, beside them:

- **Low-end task:** one listed package's unit tests at the low end, as its own turbo task, `low-end:<slug>`. _Avoid_:
  shard, lane, sub-run, job (a job is GitHub's).

## Open questions

1. Step limit back to 30 although a whole-reach run may need ~34 min? Lean yes, with the 25-minute rule in Doubt 1
   (70%).
2. Skip the low-end ledger run while pin and low end are one copy? Lean no: the 3197 call stands (85%).

## Findings

1. **Today's low-end task can replay a stale pass after a `pnpm-workspace.yaml` change.** `kalfa/github/turbo.json`
   and `kalfa/program/turbo.json` add `$TURBO_ROOT$/pnpm-workspace.yaml` to their own `test` inputs because their
   `src/Package.test.ts` reads it. The low-end run runs those same files, but `@kalfa/effect-peers-4.2.0#test` has
   default inputs, and `pnpm-workspace.yaml` is not in `globalDependencies`. This plan's `inputs` rule closes it for
   the new tasks.
2. **The fast-times tables name a low-end file by the package it lives in.** `packageOf` maps a report row by its file
   path, so `kalfa/ledger/src/X.test.ts` run at the low end is labeled `kalfa/ledger`, the same as ledger's own run.
   The two rows look like one file measured twice. A label from the report's task would fix it. Not done here.
3. **The M4 rule that held declared root reads is gone.** Commit e0550c538 added a lint rule (`declared-reads`) that
   required a test's root-file reads in its package's `turbo.json`. Commit 20d91b98a ("Lint is plain oxlint with its
   recommended rules", PR 2639) removed it. The two `turbo.json` files it caused are still there. Nothing stops a new
   test from reading a root file undeclared. That may be a known trade-off of 2639; worth a check, not a fix here.
4. **Ledger's own unit tests are the long pole.** 1,350 s in the queue run under contention, 566 to 1,042 s by the
   ticket. With both copies of the run, a change that reaches ledger pays it twice. That is its own ticket.
