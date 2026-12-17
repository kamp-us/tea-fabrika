Plancheck-Version: 3

# Plan for ticket 3665: mutation testing on `@mizchi/mutator`, and the `kalfa/quality` glossary cleanup

The mutation job stops running StrykerJS over awk-made line ranges and runs `@mizchi/mutator` once per changed
package, through pnpm's own changed-package filter. `mutants.ts`, `step-env.ts`, their test, Stryker's config and
both Stryker packages go. Each package's tests run with its own Vitest config less its integration and visual laws,
through mutator's `--config` and one shared file in `@kalfa/quality`. `kalfa/quality`'s glossary drops the words for
pieces that are gone. Today's tooling only: the root, `.github/`, `kalfa/quality`. Read on main at `54247f2`.

[Ticket 3665](https://github.com/kamp-us/tea-fabrika/issues/3665) ·
[Spec 3649](https://github.com/kamp-us/tea-fabrika/issues/3649) ·
[Benchmark 3620](https://github.com/kamp-us/tea-fabrika/issues/3620) and
[its write-up](https://github.com/kamp-us/tea-fabrika/blob/9a81aa81624642ad40a11efe8d9a071f8e2f98d8/.kalfa/research/mutation-tool-benchmark.md) ·
[Glossary 3605](https://github.com/kamp-us/tea-fabrika/issues/3605) ·
[Crash 3680](https://github.com/kamp-us/tea-fabrika/issues/3680)

## Doubts to settle first (each under 80%)

1. **The shared Vitest config loads the package's own config with a plain `import()` of
   `<package>/vitest.config.ts`.** 70% sure it works on CI as is. Vite bundles the shared file; the computed import
   stays a native Node import, which strips types itself. Every package config imports only `vitest/config`, Node
   built-ins and `@kalfa/quality/vitest`, whose package sets `erasableSyntaxOnly`, so Node can load them. If CI says
   otherwise, the fallback is Vite's own `loadConfigFromFile` in the same helper (same laws, one more import).
2. **Wall time on the scratch change beats StrykerJS's.** 75% sure. The benchmark had mutator faster on every case
   both tools finished (13 s against 25 s on this very change), but on one box, run once. If PR B is slower than PR A,
   the build reports it whole and the lead decides; the ticket names StrykerJS as the fallback.
3. **The pull request may touch more of `mutation.yaml` than the job's steps.** The header comment, the job's id
   (`stryker`) and the comment above `timeout-minutes` all name StrykerJS. My call: rewrite those three, keep `on`,
   `concurrency`, `permissions` and the `timeout-minutes` value as they are. 80% sure this stays clear of
   [3663](https://github.com/kamp-us/tea-fabrika/issues/3663), whose ticket names no change to `mutation.yaml`.
   The lead may narrow it.

## What I checked on the real tool (`@mizchi/mutator` 0.5.9, installed in a scratch folder)

- **Version.** 0.5.9 is the newest, released 2026-12-15 (the benchmark ran 0.5.8). Needs Node 24 or later; we run
  26.13.0. The Vitest adapter peers `vitest ^5.0.0`; we have 5.1.2. No package in its tree has an install script, so
  `allowBuilds` needs nothing. It brings a TypeScript 6.0.3 of its own (through `@mizchi/test-impact`), but type-checks
  mutants with the TypeScript it resolves from the package's folder: ours is 7.0.2, which it reads through
  `typescript/unstable/sync`.
- **`--since <ref>`**: only mutants inside `git diff <ref>`. `--scope node` (the default) keeps every mutant whose node
  touches a changed line, which is why a condition over several lines gets one.
- **`--reporter text|json|html|agent|simplify`**, repeatable. `json` writes `<root>/.mutator/report/mutation.json` in
  the mutation-testing-elements schema (StrykerJS's format). `--report-dir` moves it.
- **`--config <file>`** is the Vitest config file (config key `vitestConfig`). **`--config-file <file>`** is
  mutator's own config (default `<root>/mutator.config.{ts,mts,mjs,js,json}`).
- **How it finds tests.** It starts Vitest itself (`createVitest('test', { root, config })`) and takes the test files
  that Vitest's config collects. Mutator's own config has no key for which tests run: only `vitestConfig`. With
  `--include` set it asks Vitest for the tests related to the sources, and falls back to all of the package's tests
  when a file loads code it cannot follow. A changed test file that Vitest does not collect only gets a warning.
- **Its sources.** Default include `src/**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}`. It always excludes `**/node_modules/**`,
  `**/*.d.ts`, `**/*.{test,spec}.*` and `**/__tests__/**`; `--exclude` adds more.
- **Exit codes.** 0 ok, 1 bad options or a runner that cannot start, 2 a gate failed (only with
  `--fail-on-survived`, `--threshold-break` or `--critical`), 4 the tests fail with no mutant.
- **On GitHub Actions** it also prints each undetected mutant as a `::warning` annotation on the diff.

**`--config` or `--config-file`: `--config`.** Mutator's config file cannot leave a test out by itself: it can only
name a Vitest config, so either way a Vitest config does the leaving out. `--config-file` would add a second file and
a second format around the same Vitest config, and it would need an absolute path to name a Vitest config shared by
every package. `--config` names the one file that does the work. 85% sure.

## What I checked on pnpm 12 (the repo pins 12.26.0)

- `pnpm --filter "[HEAD~8]" exec pwd` on main picks the **root project** (`tea-fabrika`) whenever a root file changed,
  and `--no-include-workspace-root` does not stop it. A mutator run at the root reads the root Vitest config, whose
  projects are every package: the benchmark's root run had not finished after 60 minutes. So the line adds
  `--filter "!tea-fabrika"`. Checked: on a commit that changed only a root file, the two filters together pick nothing
  and exit 0.
- `--changed-files-ignore-pattern <glob>` works, repeatable, braces included (`**/*.{md,json}`). Extglob such as
  `!(...)` is refused. On the docs-only commit `7cd0ceb`, `**/*.md` takes the selection from 3 projects to none.
- Flags after `exec <command>` reach the command unchanged; pnpm does not take `--reporter` or `--config` for itself.
- A root dev dependency's bin runs from `pnpm --filter <pkg> exec` (shown on a scratch workspace).
- A failure in one package stops the rest (`ERR_PNPM_RECURSIVE_EXEC_FIRST_FAIL`). In one probe `--no-bail` did not
  run the next package either, so the line does not use it.

## How others do it

- **Mutation on the diff is the industry's way.** Google runs mutants only on the lines a change touches and shows the
  survivors as review comments (Petrović and Ivanković, "State of Mutation Testing at Google", ICSE-SEIP 2018). PIT's
  Maven plugin has a `scmMutationCoverage` goal for the same. mutator's own CI page
  (`references/ci.md` in its package) says the same: run on the diff with `--since`, warnings first, no gate until the
  baseline is known.
- **Mutator's documented setup** is one run from the project root, with a `.mutator/` cache. Here that root run falls
  back to all 1,312 test files ([write-up](https://github.com/kamp-us/tea-fabrika/blob/9a81aa81624642ad40a11efe8d9a071f8e2f98d8/.kalfa/research/mutation-tool-benchmark.md#why-mutators-root-run-fails-here)),
  so we take its `--root`-per-project shape, with pnpm's changed-package filter as the loop
  ([pnpm filtering](https://pnpm.io/filtering#--filter-since)).
- **A Vitest config per kind of run** is how this repo already splits integration laws: `base` leaves them out and
  `integration(config)` makes the config that runs only them (`kalfa/quality/src/vitest/Base.ts`, ticket 3275). The
  mutation config is the same move: `mutation(config)` beside it.
- Elm and Erlang/OTP have nothing to say about a CI test tool.

## Settled notes this builds on

- Spec [3649](https://github.com/kamp-us/tea-fabrika/issues/3649), "Mutation testing": the line, root dev dependency,
  advisory, report folder as the artifact, integration and visual tests out.
- [3620](https://github.com/kamp-us/tea-fabrika/issues/3620)'s answer: per-package runs, the benchmark's includes and
  excludes, upload `.mutator/report`.
- [3613](https://github.com/kamp-us/tea-fabrika/issues/3613): `mutants.ts` and `step-env.ts` are dead code either way.
- [3605](https://github.com/kamp-us/tea-fabrika/issues/3605)'s resolution: the glossary words, word for word.
- Decision [0100](../decisions/0100-skills-say-what-good-looks-like.md): standard tools first; a custom piece only
  where no tool holds the line. The shared Vitest config is the one new piece, and Vitest's config is the tool's own
  place for it.
- Decision [0098](../decisions/0098-each-package-owns-its-own-parts.md) and the spec: shared tool configs live in
  `@kalfa/quality`.
- Settled-record search (`rg -il` over decisions, glossary, patterns, runbooks and guidelines, for "stryker",
  "mutant", "mutation test", "visual test", "integration law"): no decision covers mutation tooling; the one runbook
  hit (`run-a-pipeline-ticket.md`) is about the frozen app's pipeline step and needs no change.

## The shape

### The workflow (sketch)

```yaml
name: mutation

# The mutation score of what a pull request changes: @mizchi/mutator, once per changed package, each on its own
# tests. pnpm's own filter picks the packages: a change since the merge base's first parent, less the files that are
# no source (docs, data, tests, test support, type declarations, configs, fixtures). The root is left out (its Vitest
# config is every package's tests at once), and `frozen/` is its own workspace, so it is never picked. mutator's
# sources are each package's TypeScript and JavaScript, less test support, configs, fixtures and built files (it
# leaves out tests, type declarations and node_modules by itself). Each package's tests run with its own Vitest
# config less its integration and visual laws (kalfa/quality's vitest.mutation.config.ts), even where its `test` script
# runs an integration law, as .github/ci's does: a mutation run starts no real thing.
#
# It never blocks a merge: no ruleset requires this check, and with no `--fail-on-survived` or `--threshold-break` a
# survivor still exits 0. Undetected mutants are warnings on the diff; each package's report is the `mutation`
# artifact.
# on, concurrency and permissions: unchanged

jobs:
  mutator:
    runs-on: ubuntu-latest
    # The line passes no list of files or ranges, so a diff of any size starts. One over many packages, such as a
    # whole-repo reformat, runs long and stops here (ticket 3680).
    timeout-minutes: 120
    steps:
      # The merge commit and its first parent, so the diff is what the pull request changes on today's main.
      - uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          fetch-depth: 2
          persist-credentials: false
      - uses: ./.github/actions/pnpm
      - run: pnpm install --frozen-lockfile
      - name: mutator
        run: >-
          pnpm --filter "[HEAD^1]" --filter "!tea-fabrika" --workspace-concurrency=1
          --changed-files-ignore-pattern "**/*.{md,json,yaml,yml,toml,css}"
          --changed-files-ignore-pattern "**/*.{test,test-support}.*"
          --changed-files-ignore-pattern "**/*.{d.ts,config.*}"
          --changed-files-ignore-pattern "**/fixtures/**"
          exec mutator --since HEAD^1 --reporter text --reporter json
          --config "$GITHUB_WORKSPACE/kalfa/quality/vitest.mutation.config.ts"
          --include "**/*.{ts,tsx,mts,cts,js,jsx,mjs,cjs}"
          --exclude "**/*.test-support.*" --exclude "**/*.config.*" --exclude "**/fixtures/**" --exclude "dist/**"
      # Every package that ran left its report, also when a later one failed. They are gathered into one folder first,
      # under each package's path: an upload glob such as `**/.mutator/report/` follows pnpm's workspace links, so it
      # found the one report of a run 652 times and walked every node_modules for 5 minutes. find follows no link.
      - if: ${{ !cancelled() }}
        name: gather reports
        run: |
          mkdir -p "$RUNNER_TEMP/mutation"
          find . -name node_modules -prune -o -type d -path '*/.mutator/report' \
            -exec cp -r --parents -t "$RUNNER_TEMP/mutation" {} +
      - if: ${{ !cancelled() }}
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: mutation
          path: ${{ runner.temp }}/mutation
          include-hidden-files: true
          if-no-files-found: ignore
```

- The ticket's line is the core; the rest is "today's source includes and excludes" said in each tool's own flags.
  The awk pathspec decided which changes count; pnpm's ignore patterns now do that at the package level, and
  mutator's `--include`/`--exclude` at the file level.
- `include-hidden-files: true` is needed: `upload-artifact` leaves out dot folders such as `.mutator/` by default.
- Amendment after PR B's first run: the upload does not glob the checkout. `**/.mutator/report/` followed pnpm's
  workspace links (`<pkg>/node_modules/@kalfa/quality` points at `kalfa/quality`), so one report was found by 652
  paths, 43 MB, after a 5 min 29 s walk. A `find` that prunes `node_modules` and follows no link copies each report,
  under its package's path, into one temp folder, and that folder is uploaded.
- Checked on main's last commit (`54247f2`, 30 projects changed): these four ignore patterns leave one project,
  `.github/ci`, the only one with a changed source file. The brace pattern `**/*.{d.ts,config.*}` picks the same as
  two separate flags.
- The Stryker summary table in the job summary goes. Mutator's own output is the log, the warnings on the diff and the
  artifact.

### The Vitest config for a mutation run (sketch)

```ts
// kalfa/quality/src/vitest/Base.ts, beside INTEGRATION_GLOB and integration()

/** A visual law's file name: it opens a real window or browser, so it runs only through a package's `test:visual`. */
const VISUAL_GLOB = "**/*.visual.test.?(c|m)[jt]s?(x)";

/**
 * A package's mutation config, from its default config: the same settings with its integration and visual laws left
 * out, even where the package's own config keeps an integration law in its plain run. mutator runs each package's
 * tests with it (`--config`).
 *
 * @category config
 */
export const mutation = (config: ViteUserConfig): ViteUserConfig => ({
  ...config,
  test: {
    ...config.test,
    exclude: [...(config.test?.exclude ?? configDefaults.exclude), INTEGRATION_GLOB, VISUAL_GLOB],
  },
});

/** The config `folder/vitest.config.ts` exports, or none when the folder has no Vitest config. */
export const packageConfig = async (folder: string): Promise<ViteUserConfig> => {
  const file = join(folder, "vitest.config.ts");
  return existsSync(file)
    ? ((await import(pathToFileURL(file).href)) as { default: ViteUserConfig }).default
    : {};
};
```

```ts
// kalfa/quality/vitest.mutation.config.ts: one file for every package, named by mutator's --config
// The config mutator runs a package's tests with: the package's own vitest.config.ts, read from the folder mutator
// runs in (pnpm's exec runs it in each package's folder), less its integration and visual laws.
import { mutation, packageConfig } from "./src/vitest/index.ts";

export default mutation(await packageConfig(process.cwd()));
```

- `packageConfig` returns `{}` for a package with no Vitest config (`fabrika/apps/turbo-cache`, `.agents`), so
  mutator still starts, finds no tests and reports every mutant there as not reached, the same as Stryker's
  `testFiles`, which never named them.
- The type cast in `packageConfig` is the one place an unknown module becomes a config. It is a sketch; a `Schema`
  check is not worth it for a file Vitest itself validates next.
- `kalfa/quality/tsconfig.json` adds `vitest.mutation.config.ts` to `include`, as it lists the integration config.
- `index.ts`'s doc block for `Base.ts` adds one clause: "`mutation` makes the config a mutation run uses".

### What leaves

| Thing                                                      | Where                                                                |
| ---------------------------------------------------------- | -------------------------------------------------------------------- |
| `@stryker-mutator/core`, `@stryker-mutator/vitest-runner`  | root `package.json` devDependencies; `pnpm-workspace.yaml` catalog   |
| `@stryker-mutator/instrumenter`                            | `.github/ci/package.json` dependencies; catalog                      |
| StrykerJS's config                                         | `stryker.config.json`                                                |
| the awk step, `mutants.ts`, the incremental cache, Stryker | `.github/workflows/mutation.yaml`                                    |
| `mutants.ts`, its test, `step-env.ts`                      | `.github/ci/` (nothing else imports `step-env.ts`; it has no test)   |
| `.stryker-tmp/**` exclude and two Stryker sentences        | root `vitest.config.ts`                                              |
| the `mutation` skill row (StrykerJS, a skill already gone) | `.agents/skills/README.md`                                           |
| the dangling `mutation` link                               | `.claude/skills/mutation` (points at a folder that no longer exists) |

What comes in: `"@mizchi/mutator": 0.5.9` in the catalog (exact, with a one-line reason, as the Stryker entries had),
`"@mizchi/mutator": "catalog:"` in the root devDependencies, and `.mutator` in `.gitignore` (mutator's docs ask for it:
its cache and reports land there in each package).

### Every other mention of Stryker, `mutants.ts` or `step-env.ts` outside `frozen/` and `.kalfa/quests`

| Place                                                         | What it says                                        | Change?                                                             |
| ------------------------------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------------- |
| root `vitest.config.ts` lines 4, 10-11, 24-25, 32             | "Stryker reads this config", `.stryker-tmp/**`      | yes: drop the Stryker sentences and the exclude                     |
| `.github/ci/package.json`                                     | `@stryker-mutator/instrumenter`                     | yes: remove                                                         |
| `pnpm-workspace.yaml` lines 88-91                             | the three Stryker catalog entries and their comment | yes: replace with mutator's                                         |
| `.agents/skills/README.md` line 12, `.claude/skills/mutation` | a mutation skill that is gone                       | yes: remove both                                                    |
| `kalfa/quality/GLOSSARY.md` "Mutant"                          | "Stryker's word"                                    | yes: "mutator's word"                                               |
| `kalfa/identity/src/Package.test.ts` lines 353, 539-542       | why law L1 exists: a real Stryker CI run            | no: the law still guards that shape, and the comment is its history |
| `kalfa/config/src/SettingGroup.edit.test.ts` line 144         | `quality.stryker.runs` as a sample setting name     | no: test data                                                       |
| `fabrika/packages/libfabrika/src/Id.test.ts` line 85          | `"Stryker was here!"` as a sample string            | no: test data, and `fabrika/`                                       |
| `.kalfa/research/*` (inventory, rtfm audit)                   | measurements of their day                           | no: research records stay as written                                |
| `pnpm-lock.yaml`                                              | Stryker's packages                                  | yes: by `pnpm install`                                              |

No skill other than the gone `mutation` one names Stryker, `mutants.ts` or `step-env.ts`.

## One value traced: PR B, the scratch change on the new workflow

The scratch change (a `t3665-` commit, the benchmark's own): in `kalfa/quality/src/boundaries/Input.ts`, line 13 of the
`RepoPath` filter becomes `!path.endsWith("/") && !path.includes(" ") &&`, and `Input.test.ts` gains a case that a
library root holding a space is refused. The condition spans lines 10 to 16.

1. PR B's head is this branch plus the scratch commit; its base is this branch. GitHub's merge commit `M` has
   `HEAD^1` = this branch's tip, so the diff is the scratch commit alone.
2. pnpm's filter sees `Input.ts` and `Input.test.ts` changed. The test pattern drops `Input.test.ts`; `Input.ts` picks
   `@kalfa/quality`. `!tea-fabrika` changes nothing here. One project.
3. pnpm runs `mutator` with the flags above in `kalfa/quality/`. Mutator's sources: every `.ts` there, less tests, test support, configs,
   fixtures.
4. Mutator starts Vitest with `root: kalfa/quality` and `config: <workspace>/kalfa/quality/vitest.mutation.config.ts`. Vite loads that file;
   `packageConfig(process.cwd())` imports `kalfa/quality/vitest.config.ts` (which is `base`); `mutation(base)` adds
   the visual glob to the base's excludes.
5. Dry run: the related tests, or all of `kalfa/quality`'s collected tests.
6. `git diff HEAD^1` gives line 13. Mutants whose node touches it: the new `includes(" ")` pieces, `endsWith` to
   `startsWith`, the `&&` that joins line 13's check, and the whole condition to `true` and to `false`. The last three
   span several lines; StrykerJS cannot make them.
7. They are type-checked with `kalfa/quality`'s TypeScript 7.0.2, then run. Expected from the benchmark: all killed
   but `endsWith` to `startsWith`.
8. The log prints the text summary; the survivor is a warning on `Input.ts` line 13; the report is
   `kalfa/quality/.mutator/report/mutation.json`. Exit 0, pnpm exit 0, the artifact holds that one file.

## Laws

All in `kalfa/quality/src/vitest/Base.test.ts`, beside VB1 to VB3, with Effect Schema arbitraries as VB1 uses.

| Law | Kind           | Says                                                                                                      | Inputs        | Plant (the wrong rule that turns it red)                                                                                                                |
| --- | -------------- | --------------------------------------------------------------------------------------------------------- | ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| VB4 | test, property | `mutation(config)` excludes every integration law and every visual law                                    | (c), (v), (i) | drop `VISUAL_GLOB` from the list (red on (v)); drop `INTEGRATION_GLOB` (red on (i))                                                                     |
| VB5 | test, property | every glob the config already excluded stays excluded; with no exclude of its own, Vitest's defaults stay | (c)           | `exclude: [INTEGRATION_GLOB, VISUAL_GLOB]` (red on (c) with own globs); `config.test?.exclude ?? []` (red on (c) without, `node_modules` no longer out) |
| VB6 | test, property | every other setting is unchanged, inside `test` and outside it                                            | (c)           | build the result as `{ test: { exclude } }` without the spreads                                                                                         |
| VB7 | test, property | a plain test file stays in, even with "visual" or "integration" elsewhere in its name                     | (p)           | `VISUAL_GLOB = "**/*visual*"`                                                                                                                           |
| VB8 | test, scenario | `packageConfig(folder)` returns what the folder's `vitest.config.ts` exports                              | (f1)          | `packageConfig` always returns `{}`                                                                                                                     |
| VB9 | test, scenario | `packageConfig(folder)` of a folder with no `vitest.config.ts` is `{}`, not an error                      | (f0)          | drop the `existsSync` check (the import rejects)                                                                                                        |

VB4, VB5 and VB7 check names against the result's globs with `node:path`'s `matchesGlob`, which reads the same
glob syntax as Vitest's matcher (extglob included). VB8 and VB9 write into the test's fresh home (the test base gives
each file one), so they touch no package folder. VB8's file is a plain object export with no imports, so the law does
not depend on resolving packages from a temp folder.

No law for the workflow line: the spec drops CI-shape tests (3614). The line is proven by real runs, below.

## Generators

- **(c)** a Vitest config: no `test` key; `test` with no `exclude`; `exclude` from VB1's `Glob` literals, which may
  already hold the integration glob (a duplicate); other `test` fields (`name`, `include`, `testTimeout`) and a
  top-level field (`resolve.alias`) that must come through untouched.
- **(v)** visual law names: `<dirs>/<name>.visual.test.<ext>` and `<name>.laws.visual.test.<ext>`, over all eight
  extensions (`ts tsx mts cts js jsx mjs cjs`), at any folder depth, including `e2e/`.
- **(i)** integration law names, the same shapes with `.integration.test.`.
- **(p)** plain test names that pass every earlier check and reach the glob: `<name>.test.<ext>`,
  `visualize.test.ts`, `Browser.visualTest.test.ts`, `integration-ish.test.ts`, a folder named `visual/` or
  `integration/` holding `a.test.ts`.
- **(f1)** a temp folder with a `vitest.config.ts` whose default export sets `testTimeout` and `exclude` to generated
  values. **(f0)** a temp folder with no `vitest.config.ts`.

## Shown on real pull requests (never committed)

Two short-lived draft pull requests, each with one scratch commit whose message starts with `t3665-`, closed and their branches deleted
once read. This PR never carries the scratch commit, so nothing has to be reverted before it lands.

- **PR A, the StrykerJS baseline.** Branch `t3665-stryker-baseline` from main, plus the scratch commit, against main.
  The mutation workflow there is still today's StrykerJS one. Open it as soon as the build starts, before anything
  else changes main's `mutation.yaml`. Record: the job's wall time, the `stryker` step's time, the mutants on lines
  10 to 16, and that none is for the joining `&&` or the whole condition.
- **PR B, the new workflow.** Branch `t3665-mutator-scratch` from this branch's finished head, plus the same scratch
  commit, against `fabrikalfa/mutator-3665`. The trace above. Record the same numbers, and quote from the artifact's
  `mutation.json` the mutant for the joining `&&` (`LogicalOperator`, its location spanning lines) and for the whole
  condition, each with its status.
- **The bar.** PR B's job wall time is no worse than PR A's. Both run the same install and the same change on the same
  runner type. A second number, so one noisy run cannot decide it: the cold StrykerJS run of
  [#3560](https://github.com/kamp-us/tea-fabrika/pull/3560)'s first push,
  [run 48016772304](https://github.com/kamp-us/tea-fabrika/actions/runs/48016772304): job 88 s, `stryker` step 52 s,
  30 mutants in `.github/ci`. Its incremental cache key is per pull request, so the first push restored nothing. Its
  numbers and PR A's go in the PR body side by side with PR B's.
- **Visual laws stay out, on a host that cannot run them.** A second push to PR B (after its timing is read) changes
  one line in `kalfa/transport/src/cloudflare/MemoryGateway.ts`, which `Browser.visual.test.ts` imports. The mutation
  runner has no Playwright browser. Green means the visual law was never collected. Its red is the benchmark's #3273 row: the same
  run without the exclusion stopped on the missing browser. Re-running that red is not needed.
- **The artifact** holds one `mutation.json` per package that ran, under its package's path.
- **Advisory**: the line has no `--fail-on-survived`, `--threshold-break` or `--critical`, and PR B's survivor leaves
  the job green.
- **Ticket 3680 closes with this PR** ("Closes #3680" in the body). The crash came from the ranges passed in one
  environment variable. The new line passes no file list or range at all, so its size does not grow with the diff;
  mutator reads `git diff` itself. A reformat-sized diff becomes a long run that the job's 120-minute limit stops.
  Shown by reading the line; no run, since a whole-repo diff would cost about two runner hours to show a timeout. 85%
  sure that meets 3680's "a slow run or a clear skip, never a crash".

Cost: GitHub-hosted runner minutes only, about 10 to 15 minutes in all. No paid model run.

## Slices (in order, each lands whole as one commit)

1. **Laws, then the mutation config.** VB4 to VB9 first (red), then `mutation`, `packageConfig`, `VISUAL_GLOB`,
   `vitest.mutation.config.ts`, the tsconfig line and the index doc clause.
2. **The tool swap.** Catalog, root and `.github/ci` manifests, `pnpm install` for the lockfile, `.gitignore`, the
   new `mutation.yaml`, the deletes (`stryker.config.json`, `mutants.ts`, `mutants.test.ts`, `step-env.ts`), root
   `vitest.config.ts`.
3. **Words.** `kalfa/quality/GLOSSARY.md`, the glossary map's two lines, the skills README row and the dangling link.
4. **Evidence.** PR A as soon as the build starts; PR B after slice 3 is pushed; numbers into this PR's body.

## Files

| File                                              | Change                                                                   | Product lines expected |
| ------------------------------------------------- | ------------------------------------------------------------------------ | ---------------------- |
| `kalfa/quality/src/vitest/Base.ts`                | `VISUAL_GLOB`, `mutation`, `packageConfig`                               | +25                    |
| `kalfa/quality/src/vitest/Base.test.ts`           | VB4 to VB9                                                               | 0 (about +100 test)    |
| `kalfa/quality/vitest.mutation.config.ts`         | new                                                                      | +5                     |
| `kalfa/quality/tsconfig.json`                     | include the new config                                                   | 1                      |
| `kalfa/quality/src/vitest/index.ts`               | one doc clause                                                           | 1                      |
| `.github/workflows/mutation.yaml`                 | rewrite of the job                                                       | about -55 / +30        |
| `package.json`                                    | two Stryker devDependencies out, mutator in                              | -2 / +1                |
| `pnpm-workspace.yaml`                             | catalog                                                                  | -4 / +2                |
| `.github/ci/package.json`                         | `@stryker-mutator/instrumenter` out                                      | -1                     |
| `pnpm-lock.yaml`                                  | by `pnpm install`                                                        | generated              |
| `stryker.config.json`                             | deleted                                                                  | -13                    |
| `.github/ci/mutants.ts`, `.github/ci/step-env.ts` | deleted                                                                  | -221                   |
| `.github/ci/mutants.test.ts`                      | deleted                                                                  | 0 (-514 test)          |
| `vitest.config.ts` (root)                         | Stryker sentences and `.stryker-tmp/**` out                              | about -5               |
| `.gitignore`                                      | `.mutator` with a one-line comment                                       | +2                     |
| `kalfa/quality/GLOSSARY.md`                       | see Glossary                                                             | about -40 / +6         |
| `.kalfa/glossary/GLOSSARY-MAP.md`                 | line 104 "plants, lint rules and size limits"; line 246 Host gate bullet | -2 / +1                |
| `.agents/skills/README.md`                        | the `mutation` row                                                       | -1                     |
| `.claude/skills/mutation`                         | dangling link, `git rm`                                                  | -1                     |

## Size

About 35 product lines added and about 300 deleted, plus about 100 test lines added and 514 deleted. Two to three
agent hours, most of it waiting on the two evidence runs.

## Glossary (`kalfa/quality/GLOSSARY.md`)

- Top line: "What a repo's tests are built from, and the checks that show its code and tests are good: test helpers, mutation
  checks and lint rules." ("and size limits" goes.)
- **Law**: "A test that must hold. A plant must make it fail, which shows the law can fail at all." ("A law carries
  its own plants." goes.)
- **Mutant**: "A copy of product code with one small break in it, made by a mutation tool. mutator's word." (was "Stryker's word").
- **Plant**: "A break made by hand in a scratch copy of product code, to see a law fail. It is never committed."
  _Avoid_: seeded bug, fault injection, mutant.
- **Gone**: Catalog, Survey, Answer, Elsewhere, Host gate, Banned characters, Size limit.
- **Stay as written**: Killed, Survived, No coverage, Label. mutator reports `Killed`, `Survived` and `NoCoverage`
  with the same meanings.
- **New, under Tests, after Integration config**: **Mutation config**: "The config a mutation tool runs a package's
  tests with: its own test settings, less its integration and visual laws. One file serves every package; it reads
  the package's config from the folder the tool runs in." _Avoid_: mutator config (mutator's own config file is
  another thing), stryker config.

## Calls I made (one line each)

- `--config`, not `--config-file`: only a Vitest config can leave tests out (85%).
- One shared Vitest config in `@kalfa/quality` that reads the package's own config, not a file per package: one file,
  and it mirrors `integration(config)` (80%).
- `--filter "!tea-fabrika"`: pnpm 12 picks the root on any root file change, and a root run never ends (95%).
- `--changed-files-ignore-pattern` for docs, data, tests, test support, declarations, configs and fixtures: today's
  pathspec, at the package level, so a docs or test change runs no package's tests (75%).
- Pin `@mizchi/mutator` 0.5.9, the newest, exact as the other 0.x tools in the catalog (85%).
- No `.mutator` cache in CI: the ticket drops the incremental cache; every run is cold, as the benchmark ran (90%).
- Gather the reports with `find` into one temp folder, then upload it with `if: !cancelled()` and
  `include-hidden-files: true` (90%).
- Two scratch pull requests instead of a scratch commit on this branch: the diffs are the same size by construction,
  and this branch never carries a commit to revert (75%; the lead may prefer one PR).
- Leave `kalfa/identity`'s L1 comments, test data strings and research records as they are (85%).
- No workflow `paths:` filter: a docs-only pull request now pays one install (about 35 s) in an advisory job. A
  `paths:` filter would touch `on:`, which the brief keeps out (70%; a follow-up ticket if runner time matters).

## Findings (outside the ticket, not fixed here)

- `.kalfa/guidelines/practice/rules-and-records.md` line 73 names `mutation-heartbeat.yaml`, which is not in
  `.github/workflows/` on main.
- `.claude/skills/sev` is a dangling link too (`.agents/skills/sev` is gone). The spec already gives it to the
  `kalfa records check` delete ("the stale sev skill link").
- pnpm 12.26: `--no-include-workspace-root` does not keep the root out of a `[since]` filter, and in one probe
  `--no-bail` did not run the next project after a failure in `exec`. Both seen once, with `exec pwd` and `sh -c`.
- `fabrika/packages/fabrika-design` and `kalfa/telemetry` run `vitest run` with no visual exclude. They have no visual
  laws today, so nothing breaks. A follow-up could give visual laws the integration split (`base` leaves them out,
  `visual(config)` runs them), which would retire the `--exclude` flag in 30 `test` scripts.

## What this plan cannot tell us

- Whether the native `import()` inside the bundled config works on CI (doubt 1). It is the first thing PR B shows.
- The real wall times. The benchmark's are from one box, each run once; CI's runners differ.
- Whether 0.5.9 behaves like 0.5.8 on this repo. Its changes were not read.
- How often a flaky package test stops the whole run: one package's exit 4 stops the rest, as StrykerJS's failed dry
  run stopped its job today.
- The per-package blind spot (a test in another package that would kill a mutant) was measured on three pull requests
  and one package in the benchmark, not in general.
- `mutator` is a 0.x tool with one maintainer. If it stops working, StrykerJS as set up before this ticket is the
  fallback, from this PR's parent commit.

## Unresolved questions

- Lead: header comment, job id and timeout comment in `mutation.yaml` too, or steps only? Lean: all three.
- Lead: two scratch PRs ok, or one scratch commit on this branch, reverted? Lean: two PRs.
- Owner: none.
