---
summary: What pnpm, Turborepo, Vitest and TypeScript each say a monorepo should look like, read live from their own doc sites on 2026-12-06 and set next to this repo's real files; every place we add glue or a stricter rule, what moving to the default takes, and a measured result that a root dependency list makes turbo treat 28% of recent commits as touching every package
---

# What the four tools say a monorepo looks like, next to ours (2026-12-06)

Question (map [#3442](https://github.com/kamp-us/tea-fabrika/issues/3442), ticket
[#3444](https://github.com/kamp-us/tea-fabrika/issues/3444)): what does each tool we run the repo with recommend as its
default monorepo layout, how does this repo differ, and what would moving each difference to the default take?

Read on 2026-12-06 against `origin/main` at `96697b61c`. Tools pinned here: pnpm 12.16.1, Turborepo 2.11.13, Vitest 5.1.2,
TypeScript 7.0.2. Every doc page below was fetched from its live site today. I did not check which tool version each page
describes. Turborepo's `turborepo.com` now redirects to `turborepo.dev`.

This builds on [rtfm-monorepo-audit.md](./rtfm-monorepo-audit.md) (2026-11-29). It does not redo it. The next section says
what changed since.

## Answer first

The repo is already close to the documented setup. The pieces that follow each tool's docs: pnpm catalogs and the
`workspace:` protocol, one lockfile, Vitest `projects` with `extends`, per-package `test` and `typecheck` scripts, Turborepo
transit nodes, package `turbo.json` files that extend the root, and root tasks (`//#check`, `//#lint:dead`).

What still departs from the docs, in order of what it costs us:

1. **The root `package.json` still depends on internal packages, so a change to them makes turbo rerun everything.**
   Measured: an edit to `@kalfa/records` or `@kalfa/cli` runs 34 of 34 tasks. Without the root dependency it would run 1 or
   2. Of the last 25 commits on main, 7 made `turbo --affected` select all 49 packages. All 7 touched a package the root
   depends on, or the lockfile. The other 18 selected 0 to 11.
2. **`.oxfmtrc.json` is a `globalDependencies` entry, and no turbo task reads it.** An edit reruns every task (34 of 34).
   One line to delete.
3. **`tsconfig.base.json` is also global, and it is a 325-line file with lists of folders in it.** Turborepo says to keep a
   shared tsconfig in a package, and decision 0098 says each package owns its part. This one needs an owner call.
4. **Two packages carry their own oxlint config and `lint` script, and nothing in CI runs either script.** The root runs
   oxlint with `--disable-nested-config`. I found no workflow step that runs a package `lint` script. This is the map's own
   known item, now with a reason to hurry.
5. **TypeScript's handbook and Turborepo's guide disagree on project references.** Turborepo's guide says "We don't
   recommend using TypeScript Project References". We already follow it. The earlier audit's `tsc -b` option goes against
   the tool that runs our tasks, so drop it.

Everything else in the glue list below is either a documented option used as documented, or glue with a reason that holds.
I keep it and say why.

## What changed since the audit (2026-11-29)

| Audit said | Now | Evidence |
|---|---|---|
| Turborepo "not used today" | In use: root `turbo.json`, 5 package `turbo.json` files, CI runs `turbo run test` and `typecheck --affected` against a self-hosted remote cache | `turbo.json`, `.github/workflows/check.yaml` |
| No package has a `test` or `lint` script | 32 packages have `test`, 35 have `typecheck`, 2 have `lint`, 32 have their own `vitest.config.ts` | scan of `package.json` files |
| Root depends on 12 internal packages | 2 directly (`@kalfa/cli`, `@kalfa/records`), 5 with what they pull in (adds `@kalfa/diagnostics`, `@kalfa/quality`, `@kampus/vitest`) | `package.json`, closure read from each `package.json` |
| `turbo --affected` marked 42 to 44 of 45 packages on 18 of 19 pull requests | 7 of the last 25 main commits mark all 49, 18 mark 0 to 11 | measured below |
| `concurrencyGroups`: "nobody ran it" | Configured (`tasks.typecheck.concurrencyGroup: tsc` in `pnpm-workspace.yaml`), with a measurement in its comment; the lock code in `scripts/typecheck/` is gone (607 lines now, tests included, against 1,128) | `pnpm-workspace.yaml`, `scripts/typecheck/` |
| `vitest.changed.ts`, `vitest.shards.ts`, shard tables, `oxlint-plugins/parallel.ts` | Gone. Root `vitest.config.ts` is 41 lines (was 365 plus plugins) | `ls`, `wc -l` |
| Doc sites did not resolve; docs read from source repos | All pages read live from the sites | this file's sources |
| `tsc -b` listed as an option | Dropped: Turborepo's guide advises against project references (see TypeScript) | below |

## Measured: what turbo selects now

Method. Turborepo 2.11.13, installed in a scratch folder outside the repo, run against this tree with the repo's own
`turbo.json`. No CI started, no cache used, nothing committed.

- **History.** For each of the last 25 commits on main, `TURBO_SCM_BASE=<commit>~1 TURBO_SCM_HEAD=<commit> turbo ls
  --affected`. `turbo ls` counts 49 workspace packages: 34 current and 15 frozen.
- **Planted edits.** One comment line appended to one file, `TURBO_SCM_BASE=HEAD`, then reverted. I read task counts from
  `turbo run test typecheck --affected --dry=json` with CI's three `--filter='!./...'` flags, so 34 is the most it can be.

History, 25 commits:

| Packages marked | Commits | What they touched |
|---|---|---|
| 49 of 49 | 7 | every one touched `kalfa/diagnostics`, `kalfa/cli`, `kalfa/records`, `kalfa/quality`, `pnpm-lock.yaml` or `pnpm-workspace.yaml` |
| 0 to 11 | 18 | none of those |

Planted edits (task counts are `test` plus `typecheck`, each over 34 packages):

| Edit | Tasks run | Packages that import it |
|---|---|---|
| `kalfa/git/src/Commit.ts` | 6 + 6 | 6 |
| `kalfa/ledger/src/index.ts` | 10 + 10 | 10 |
| `kalfa/config/src/index.ts` | 24 + 24 | 24 |
| `kalfa/diagnostics/src/Diagnostic.ts` | 34 + 34 | 27 (itself and 26 dependents) |
| `kalfa/records/src/Finding.ts` | 34 + 34 | 1 (itself) |
| `kalfa/cli/src/Package.test.ts` | 34 + 34 | 2 (itself and `@kalfa/records`) |
| `kalfa/quality/src/vitest/index.ts` | 34 + 34 | 34 (itself and 33 dependents), so no extra cost |
| `next/packages/vitest/src/index.ts` | 34 + 34 | 27 |
| `.oxfmtrc.json` | 34 + 34 | 0 (no task reads it) |
| `tsconfig.base.json` | 34 + 34 | 34 typecheck, and tests only by the global rule |
| `pnpm-workspace.yaml` | 3 + 0 | 3, which name it in their `inputs` |

The dependents column is read from each `package.json` (dependencies, dev, optional and peer), not from turbo.

Why. Turborepo's caching page says the internal packages the root depends on, directly or transitively, feed into the
global hash. The dry-run's `globalCacheInputs` shows the same: three global files (`.gitattributes`, `.oxfmtrc.json`,
`tsconfig.base.json`) and a `hashOfInternalDependencies`. A change to any package in the root's closure changes the global
hash, so every task misses cache.

Not measured: wall time, and what a cache hit saves. This only counts what turbo would select.

## pnpm

**What the docs say.**

- A workspace has a `pnpm-workspace.yaml` in its root, and `packages` is the list of folders
  ([pnpm.io/workspaces](https://pnpm.io/workspaces)). The page shows `packages/*` as its only example and gives no required
  layout.
- The `workspace:` protocol "will refuse to resolve to anything other than a local workspace package". A shared lockfile is
  the default and "each project gets symlinks only to the dependencies declared in its `package.json`" (same page).
- Catalogs are a default `catalog:` plus any number of named ones, written in `pnpm-workspace.yaml`. They exist so "only one
  line needs to be changed instead of many" ([pnpm.io/catalogs](https://pnpm.io/catalogs)).
- `pnpm run "/^lint:/"` runs every matching script, concurrently since 12.2.0, capped by `--workspace-concurrency`. The
  selector is an unanchored regex literal without flags ([pnpm.io/cli/run](https://pnpm.io/cli/run)).
- `pnpm -r run` uses a dependency-aware task graph. `concurrencyGroups` (12.5.0) cap tasks of one group "across pnpm
  processes sharing the same stateDir". "A recursive `pnpm run` never restores a task from the cache"
  ([pnpm.io/workspace-task-orchestration](https://pnpm.io/workspace-task-orchestration)).
- `--filter "...[origin/main]"` selects changed packages and their dependents, against the merge base since 12.7.0. A catalog
  version change counts as a change to every user ([pnpm.io/filtering](https://pnpm.io/filtering)).

**What we do.** One `pnpm-workspace.yaml`: 16 `packages` globs, a default catalog, three named catalogs (`peers`,
`effect-4.2.0`, `old`), `savePrefix: ''`, `verifyDepsBeforeRun: warn`, the `tasks.typecheck.concurrencyGroup`, `allowBuilds`,
`overrides`, `patchedDependencies`. All of these are documented keys used as documented. `catalogs.old` is the piecemeal
upgrade the catalogs page describes.

**Where we differ.**

| Place | Default | Cost to match |
|---|---|---|
| `.agents/skills/*/scripts` glob matches no `package.json` (the one folder is a shell template) | a glob names folders that hold packages | delete one line, 5 minutes |
| `adapters/` has its own `package.json` and lockfile, installed with `--ignore-workspace` | one shared lockfile | keep: its own file says why (pinned ACP adapters, installed apart). I did not check whether it could join. |
| Folder layout: `kalfa/`, `next/{packages,programs,apps}`, frozen `packages/ programs/ apps/`, plus `.github/ci`, `.agents`, `scripts`, `fabrikalfa` | Turborepo: `apps/*` for apps, `packages/*` for the rest, no deep globs like `apps/**` | keep. None of ours is a `**` glob and no tool needs the names. Renaming 49 packages gains nothing a tool reports. |
| Root `lint` is `pnpm run --no-bail "/^lint:(?!dead$)/"` plus two more regexes (`lint-pr`, `lint-queue`) and one for prose | the documented regex runner | keep: this is the doc'd way. The three variants are three name lists. |

## Turborepo

**What the docs say.**

- Layout. Use `apps/*` for applications and services and `packages/*` for everything else, and avoid nested globs like
  `apps/**`. Each package's `package.json` `scripts` name the tasks. Root `package.json` scripts call `turbo run`, and "You only
  want to write `turbo` commands in your root `package.json`"
  ([structuring a repository](https://turborepo.dev/docs/crafting-your-repository/structuring-a-repository),
  [running tasks](https://turborepo.dev/docs/crafting-your-repository/running-tasks)).
- Dependencies. "you should install it directly in the package that uses it". Only repository management tools belong in
  the root, and a changing root dependency list causes unnecessary cache misses
  ([managing dependencies](https://turborepo.dev/docs/crafting-your-repository/managing-dependencies)).
- Root files. A shared tsconfig lives in a package that others extend. "each package should have its own `tsconfig.json`".
  A root config is discouraged because root changes invalidate all caches
  ([TypeScript guide](https://turborepo.dev/docs/guides/tools/typescript)).
- Tasks. `dependsOn`, `outputs`, `inputs`. Transit nodes: `transit` depends on `^transit`, and the typecheck task depends on
  `transit`, so it "run[s] in parallel while respecting source code changes from other packages". Root tasks (`//#name`)
  are for linting root files, incremental migration, and scripts that do not belong to a package
  ([configuring tasks](https://turborepo.dev/docs/crafting-your-repository/configuring-tasks)).
- Package configurations. A package `turbo.json` starts with `"extends": ["//"]`, can override only `tasks`, arrays replace
  the root's unless the first item is `$TURBO_EXTENDS$`, and global keys "are not truly global and should be configured
  differently" ([package configurations](https://turborepo.dev/docs/reference/package-configurations)).
- Hashing. The global hash holds root lockfile changes, `globalDependencies`, `globalEnv`, and the internal packages the root
  depends on, directly or transitively; "The root package's external dependencies from the lockfile are part of the same global hash". Setting `inputs` drops the default input set unless you add `$TURBO_DEFAULT$`
  ([caching](https://turborepo.dev/docs/crafting-your-repository/caching),
  [configuration](https://turborepo.dev/docs/reference/configuration)).
- `--affected` is `--filter=...[main...HEAD]` at package level. With `futureFlags.affectedUsingTaskInputs` it works per task,
  and changes to root config files, the lockfile or `globalDependencies` still select all tasks
  ([run reference](https://turborepo.dev/docs/reference/run)). In CI use `fetch-depth: 0` and `filter: blob:none`
  ([constructing CI](https://turborepo.dev/docs/crafting-your-repository/constructing-ci)).
- Environment. `envMode` is `strict` by default. `globalPassThroughEnv` makes variables available without hashing them.

**What we do.** Matches the docs: `transit` and `typecheck`/`test` shaped as the guide shows, `test` outputs
`.turbo/test-report.json`, package `turbo.json` files that extend `//` and add `$TURBO_DEFAULT$` plus `$TURBO_ROOT$/...`
inputs, `//#check` and `//#lint:dead` root tasks with explicit `inputs`, the future flag, strict env with a short
pass-through list, CI checkout as the docs say, `TURBO_SCM_BASE` set to the event's base.

**Where we differ.**

| Place | Default | Cost to match |
|---|---|---|
| Root `package.json` depends on `@kalfa/cli` and `@kalfa/records` (and holds `effect`, `@demlik/tea`, `@effect/platform-node`, `@demlik/code-graph` in `dependencies`) | root holds repo tools only; internal packages come in through the package that uses them | See "The root's dependencies" below. About 1 to 2 agent hours. |
| `globalDependencies: [tsconfig.base.json, .oxfmtrc.json]` | rarely needed; a shared config belongs in a package | `.oxfmtrc.json`: delete the entry, 1 line. `tsconfig.base.json`: see TypeScript. |
| Root scripts `typecheck`, `check`, `lint` do not call `turbo run` (CI calls turbo directly; `lint:dead` is the one that does) | root scripts call `turbo run` | `typecheck` is the question; see TypeScript. `check` is a plain script that the `//#check` root task runs, which is how root tasks work. |
| CI adds `--filter='!./packages/*' --filter='!./programs/*' --filter='!./apps/*'` to two commands (6 flags) | no filter; turbo runs the tasks a package has a script for | The frozen folders hold one `typecheck` script (`@kampus/fabrika-design`, which `next/packages/tuval` and `next/apps/fabrika` use) and no `test` script. So the flags skip one typecheck. Delete the flags and accept that one run. |
| No `lint` task in `turbo.json` | per-package `lint` scripts and `turbo run lint` | only matters once oxlint's nested configs are on (the map's own item). Then add the task. |
| `//#check` has a 26-glob `inputs` list that names package paths (`kalfa/quality/src/vitest/**`, `next/packages/vitest/src/**`, `kalfa/effect-peers/*/src/**`, an exam file) | package configurations: each package declares what it reads | Decision 0098 says "never listed in a root file". There are 12 `*.repo.test.ts` files: 9 in `.github/ci` (a package), 2 in `next/apps`, 1 in `kalfa/effect-peers`. Give each owner its own `inputs` in its package `turbo.json`, run them in that package's `test`, drop the `repo` project and `//#check`. About 3 to 4 agent hours. Risk: a missed input gives a false cache hit. |
| `kalfa/effect-peers/4.2.0/turbo.json` lists 9 `low-end:*` tasks that name other packages | documented syntax (`pkg#task`, `$TURBO_EXTENDS$`) | keep. It is the documented way to run one package's tests twice on another dependency version. It does name nine packages in one place. |

**The root's dependencies.** The root's two internal packages serve one script: `lint:records` (`kalfa records check`).
Dependents counts above: `@kalfa/records` has none, `@kalfa/cli` has one. So today a README edit under `kalfa/records`
reruns all 34 packages' tests and typechecks. Options, cheapest first:

1. Run the command from the package's own folder, with `pnpm --filter @kalfa/cli exec` or `node kalfa/cli/src/<bin>`, and
   drop both root entries. The bin is not on the root's path any more, so the script path changes. Not tried.
2. Install the published `@kalfa/cli` from npm (the nine kalfa packages are published, as the history above shows). Then it
   is a tool the root installs, which is what the docs allow. Costs a release before each rule change.
3. Make `lint:records` a root task with explicit `inputs`. Does not help: the hash cost comes from the dependency, not the
   task.

I would take option 1. Why: smallest change, uses what is already in the workspace. Cost: 1 to 2 agent hours. Confidence: 80%
that it removes the extra reruns (measured), 60% that option 1 works without a second wrapper script (not tried).

The four root `dependencies` (`effect`, `@demlik/tea`, `@effect/platform-node`, `@demlik/code-graph`) also feed the global
hash through the lockfile. A bump of `effect` or tea reruns everything, and one of the 7 recent commits (`265af84c5`, a tea
version change in the lockfile and catalog) is probably this. `code-graph` is a lint tool, so it belongs. `stylelint.config.ts` imports `effect`.
I found no importer of `@demlik/tea` or `@effect/platform-node` in the root-level folders I searched. That is a grep, not a
proof. Check before removing.

## Vitest

**What the docs say.**

- One root config with `projects`; "workspace" is "deprecated since 3.2 and replaced with the `projects` configuration".
  A glob of folders makes each folder a project, a glob of config files makes each file one, and inline objects work too
  ([vitest.dev/guide/projects](https://vitest.dev/guide/projects)).
- "Projects defined with an inline configuration inherit all options from the root-level configuration", `extends` is on by
  default since 5.0, `name` and `projects` are never inherited. "Projects referenced as config files or directories do not
  inherit any options from the root config". Share through `mergeConfig`.
- Root-only options: `coverage`, `reporters`, `resolveSnapshotPath`, `attachmentsDir`. Run one project with `--project`.
- `forceRerunTriggers` defaults to `['**/package.json', '**/vitest.config.*', '**/vite.config.*']` and exists for cases
  "Vite cannot build a module graph for"
  ([vitest.dev/config/forcereruntriggers](https://vitest.dev/config/forcereruntriggers)).
- Sharding splits test files with `--shard=N/M`, `--reporter=blob`, merged with `--merge-reports`
  ([improving performance](https://vitest.dev/guide/improving-performance)).
- Turborepo's own Vitest guide gives three setups. Per-package `test` tasks: strong caching, merged coverage is manual.
  Root projects: "you can't rely on Turborepo's caching" and a root task's inputs "include all packages by default". A
  hybrid: projects for local runs, per-package tasks in CI ([turborepo.dev/docs/guides/tools/vitest](https://turborepo.dev/docs/guides/tools/vitest)).

**What we do.** The hybrid. Each of 32 packages has a `vitest.config.ts` that merges `base` from `@kalfa/quality/vitest` and a
`test` script. The root `vitest.config.ts` lists them as `projects` by glob, so `vitest run <path>` from the root works, and
adds two inline projects (`repo`, `today`). Turbo caches each package's `test` task. The shared package is a plain source
package (Turborepo's "just-in-time" kind), the same shape as the guide's `@repo/vitest-config`.

**Where we differ.**

| Place | Default | Cost to match / call |
|---|---|---|
| `changed` bridge in `kalfa/quality/src/vitest/Base.ts`: inside a turbo run, Vitest's own `changed` is set from `TURBO_SCM_BASE` (or `origin/main` when turbo sets `TURBO_HASH`) | no second selection layer: turbo picks packages, each runs all its tests | Keep. `changed` is a documented Vitest option, and it narrows below package level. Without it a change to `next/packages/libfabrika` runs every test in its 270-odd files (the audit's count). Caveat in "cannot tell". |
| Base adds 8 globs to `forceRerunTriggers` (lockfile, workspace file, patches, tsconfigs, fixtures, two rule files, `turbo.json`) | the documented default list | Keep for now. Each one is a read the import graph cannot see, which is the option's stated use. It duplicates what turbo's per-package `inputs` do for the 3 packages that declare them. Decide when the `//#check` question above is settled. |
| 32 `package.json` files carry the same `vitest run --exclude '**/*.{visual,repo}.test.*'` | exclude patterns live in config | Move the pattern into `base.test.exclude` (it already holds the integration glob). The root config builds its own `exclude`, so the `repo` project would not lose its files. 0.5 to 1 agent hour. Not tried; confidence 70%. |
| Root config strips four keys from `base` (`reporters`, `outputFile`, `changed`, `passWithNoTests`) before reuse | `extends` or `mergeConfig` | Keep: ten lines, and the docs say reporters are root-only anyway. |
| Root `projects` names three explicit groups beyond the one glob (`kalfa/effect-peers/*`, `fabrikalfa`, `{.github/ci,scripts,.agents/skills/*/scripts}`) | one folder glob | Keep. Adds a line when a package lives outside `kalfa/` and `next/`. Decision 0098 prefers convention over a list. 3 lines, low value. |
| No `--shard`, no `--merge-reports` | docs' split for one big suite | No glue left here. The audit's sequencer and tables are gone. The biggest single package (libfabrika) is one turbo task on one machine. I did not re-measure its time. |

## TypeScript

**What the docs say.**

- TypeScript's handbook: share settings through `extends` ("configuration file inheritance ... to centralize common compiler
  options"). Project references with `composite`, a solution `tsconfig.json` (`"files": []` plus `references`) and `tsc -b`
  "allows you to structure your TypeScript programs into smaller pieces". Importing from a referenced project "will instead
  load its _output_ declaration file". Listed downsides: build or check in outputs before the editor is right, `tsc -b`
  never emits on errors, and composite needs `declaration` plus every file matched by `include`
  ([project references](https://www.typescriptlang.org/docs/handbook/project-references.html),
  [tsconfig](https://www.typescriptlang.org/docs/handbook/tsconfig-json.html)).
- TypeScript 7.0 supports `--build` and adds `--builders` (projects at once) and `--checkers` (default 4). They multiply:
  "`--checkers 4 --builders 4` allows up to 16 type-checkers to run at once". `--singleThreaded` turns it off. Changed
  defaults: `strict` true, `types` `[]`, `rootDir` `./`
  ([Announcing TypeScript 7.0](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/)).
- Turborepo's TypeScript guide: "We don't recommend using TypeScript Project References", because they add "another point
  of configuration" and "another caching layer". The task is `tsc --noEmit` per package. A shared base lives in a package
  and each package extends it ([turborepo.dev/docs/guides/tools/typescript](https://turborepo.dev/docs/guides/tools/typescript)).

**What we do.** 59 `tsconfig*.json` files outside fixtures. Each package has one that extends `../../tsconfig.base.json` and runs
`tsc --noEmit -p .` as its `typecheck`. No `references`, no `composite`. Turbo runs `typecheck` through a transit node. The
base file is 325 lines, mostly the Effect language-service plugin's severity lists, with `overrides` keyed by folder globs
such as `next/packages/libfabrika/src/ci/**/*.ts`.

**Where we differ.**

| Place | Default | Cost to match / call |
|---|---|---|
| No project references | handbook: use them; Turborepo: do not | **Keep as is.** Turbo already orders and caches typechecks, so references would be a second cache. The audit's `tsc -b` path (4 to 6 agent hours, plus an unproven Effect check under `-b`) is not worth it. 85% sure. Reason to reopen: a package's typecheck time, which I did not measure. |
| Shared base is a root file in `globalDependencies`, with folder lists in it | a package holds it; each package owns its own file | Move the base into a small workspace package that packages extend, and move each folder's `overrides` into that folder's own tsconfig. That also meets 0098. About 3 to 5 agent hours, mostly scripted edits to about 35 files. Gain: a base edit runs typecheck only where it reaches, and test no longer reruns for it. Owner call. 65% it is worth it. |
| 16 `kalfa/*/tsconfig.json` files of 29 lines in 5 distinct contents (6, 4, 3, 2 and 1 files) | one shared preset, each file extends it | Fold with `extends`. `plugins` arrays replace rather than merge under `extends`, so the preset must hold the whole plugin block once. About 1 agent hour. 80%. |
| `pnpm typecheck` is `node scripts/typecheck.ts` (36 lines, 607 with its helpers and tests): install repair, the Effect patch, a wait for stray compilers, then `pnpm -r typecheck --incremental` | root script is `turbo run typecheck` | CI already calls turbo directly. The wrapper's three jobs: fix a linked `node_modules`, patch (the root `prepare` script already patches on install), wait for stray `tsgo`. The pnpm concurrency group now covers compilers that pnpm starts. Keep the wrapper until the stray-compiler wait is shown redundant. Confidence 55% it can go. |
| Frozen folders have 15 `tsconfig.json` and run no CI typecheck except `@kampus/fabrika-design` | one setup | Nothing to change. They follow the same shape. |

## Where the tools disagree

- **TypeScript against Turborepo on project references.** TypeScript's handbook builds its monorepo story on them.
  Turborepo's guide says not to. The tool that runs our tasks wins: we run `tsc --noEmit` per package under turbo.
- **pnpm against Turborepo on task running.** pnpm 12 has its own task graph, `concurrencyGroups` and a cache in
  `pnpm pipeline`, and says "A recursive `pnpm run` never restores a task from the cache". I did not read `pnpm pipeline`'s
  page. We use pnpm for scripts and the concurrency group, and Turborepo for the graph, the cache and `--affected`. That
  split holds today, and the `concurrencyGroup` comment says it was measured under `turbo run`.
- **Vitest against Turborepo on project layout.** Vitest wants one root config with `projects`. Turborepo says root projects
  give weak caching. Our hybrid is the guide's third option, and its cost (a mixed task model) is the one the guide names.

## Decisions this research leaves, in order

1. Take `@kalfa/cli` and `@kalfa/records` out of the root dependencies. Delete the `.oxfmtrc.json` global entry. Both are
   small and measured. 85% sure.
2. Fold the `kalfa` tsconfigs through `extends`. 80%.
3. Run the two package `lint` scripts in CI, or fold their configs into the oxlint nested-config work, so their rules are
   not silent. 75% that they are silent today (reading only; no run).
4. Per-owner `inputs` for the 12 `*.repo.test.ts` files, retiring `//#check`. 60%.
5. Move `tsconfig.base.json` into a package. Owner call. 65%.
6. Drop the six frozen `--filter` flags in CI. 80%.

## What this cannot tell us

- **Task counts, not time.** The selection numbers count tasks turbo would run, not minutes or what a remote cache hit saves.
- **25 commits from one stretch of main**, a busy week of kalfa version bumps and docs. A quieter week would show fewer
  whole-repo selections. The measurement says the root closure sets the floor, not how often it triggers.
- **`turbo ls --affected` is package level.** The task counts come from `--dry=json` with the future flag, which turbo
  documents as task level. I did not run an actual task.
- **The caching risk in the `changed` bridge is a reading, not a test.** `TURBO_SCM_BASE` is in `globalPassThroughEnv`, so
  it is not hashed, but it decides which test files run. A package run on a recent base can pass with a small selection and
  that pass can be replayed for a run with an older base and the same file hashes. Same file hashes means the same code, and
  untouched files were green on main, so the risk looks small. I did not test it.
- **No lint or typecheck was run.** The claim that no CI step runs a package `lint` script comes from reading the workflow
  files, not from a log. The two packages are `kalfa/ledger` and `kalfa/telemetry`.
- **I did not read pnpm's `pnpm pipeline` page or Turborepo's remote-cache docs**, which the audit and the cache runbook
  cover.
- **Which tool version each doc page describes was not checked.** pnpm's filter page says "since v12.7.0", Turborepo's
  `affectedUsingTaskInputs` default is quoted from the configuration page, and our pins are above.
- **Options 1 and 2 for the root dependency are untried.** No edit was made to the repo.
