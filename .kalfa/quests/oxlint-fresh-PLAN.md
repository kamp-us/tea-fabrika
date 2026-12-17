Plancheck-Version: 3

# Plan for ticket 3660: oxlint set up fresh, with the React Compiler rules

oxlint goes back to its own defaults. One shared baseline in `@kalfa/quality` turns warnings into failures and fails a
stale disable comment; the root config extends it by path and only adds what to skip. The four `fabrika/` packages with
`.tsx` get a small config that adds the `react` plugin and the five React Compiler rules. The 11 hand-written Effect
rules, every hand-set ban but one, `--disable-nested-config`, `lint:compiler`, its ledger and its canary all go. The
one ban kept is the fabrikalfa X1 lock, in `fabrikalfa/app/.oxlintrc.json`: a rule on files, which code-graph cannot
hold. The build keeps
failing on the Compiler's own findings. Both versions: root tooling, `kalfa/`, `fabrikalfa/`, `fabrika/`, and `frozen/`
(which only stops being skipped). Read on main at `22bb625`.
[Ticket 3660](https://github.com/kamp-us/tea-fabrika/issues/3660) ·
[Spec 3649](https://github.com/kamp-us/tea-fabrika/issues/3649) ·
details [3456](https://github.com/kamp-us/tea-fabrika/issues/3456),
[3455](https://github.com/kamp-us/tea-fabrika/issues/3455),
[3454](https://github.com/kamp-us/tea-fabrika/issues/3454) · research
[3446](https://github.com/kamp-us/tea-fabrika/issues/3446)

```jsonc
// The whole idea, as the files will read.
// kalfa/quality/src/oxlint/baseline.json   (export "./oxlint")
{ "options": { "denyWarnings": true, "reportUnusedDisableDirectives": "error" } }

// .oxlintrc.json (root): the baseline by path, plus what this repo skips. frozen/ is no longer skipped. No package path.
{ "extends": ["./kalfa/quality/src/oxlint/baseline.json"],
  "ignorePatterns": ["**/fixtures/**", "**/experiments/results/**", ".claude/**"] }

// fabrikalfa/app/.oxlintrc.json: the X1 lock, with oxlint's own no-restricted-imports, in the package it guards
// (lead, after review; decision 2563). It extends the root and repeats its skip list, as the React configs do.
{ "extends": ["../../.oxlintrc.json"], "ignorePatterns": ["<the root's>"],
  "overrides": [{ "files": ["src/**"], "excludeFiles": ["<test files>"],
                  "rules": { "no-restricted-imports": ["error", { "paths": ["<the X1 imports>"] }] } }] }

// kalfa/quality/src/oxlint/react.json   (export "./oxlint/react")
{ "plugins": ["react"],
  "rules": { "react/todo": "error", "react/invariant": "error", "react/hooks": "error",
             "react/rule-suppression": "error", "react/unsupported-syntax": "error" } }

// fabrika/packages/tuval/.oxlintrc.json, and the same in apps/fabrika, programs/counter, programs/checklist
{ "extends": ["../../../.oxlintrc.json", "../../../kalfa/quality/src/oxlint/react.json"],
  // The root's skip list again: a nested config drops it for its folder (found in the build, see Calls made).
  "ignorePatterns": ["**/fixtures/**", "**/experiments/results/**", ".claude/**"] }

// package.json (root): one line changes, one goes.
"lint:oxlint": "oxlint",            // was: oxlint --deny-warnings --disable-nested-config
// "lint:compiler" is deleted
```

## Doubts, settled by the lead

The lead took all three leans. Doubt 1: the spec says every custom check goes first and comes back only after a
missed real catch (3649), so the file-level bans go with the folder blocks; the pull request body names each lost
lock. One exception, settled by the lead after: the fabrikalfa X1 lock stays, as the one override in
`fabrikalfa/app/.oxlintrc.json` (each package owns its own parts, decision 2563), with oxlint's own
`no-restricted-imports` and a comment that says why. It is a rule on files, and code-graph holds only package
edges, so no other tool can hold it. Law L8 guards it, and its 12 disable comments in `fabrikalfa/app/src/` stay. Doubt 2: "a root task" in the spec is set against a per-package task, and a root script meets it. Doubt 3: one
shared file.

1. **Every hand-set ban in today's root config goes, not only the folder blocks, except X1 (settled above).** Lean, 75%. The ticket says "one root
   oxlint config on oxlint's default categories and plugins" and "the folder blocks are gone", and the spec says no rule
   is turned on in place of what goes. Today's 532-line `.oxlintrc.json` is two top-level bans (`no-restricted-imports`
   for the five memory test tools, `no-restricted-properties` for `mapUnsafe`) plus nine `overrides` blocks. The
   top-level bans cannot stand alone: the block that lets tests import the memory tools is itself a folder block, so
   keeping the bans without it fails every test file that imports one. So all of it goes but X1, and the 12 disable comments that
   name `no-restricted-imports` (all X1's) stay in use. **What is lost, by name:** the memory
   tools kept out of product code; `SuiteRoot` for fabrika's fixtures; the Records service's import list (ticket 2268);
   `DocsOnly.ts` importing nothing (lane 3663 deletes that file anyway). `boundary-rules.json` holds package edges only,
   so none of these file-level rules survives elsewhere. **Kept:** the fabrikalfa X1 lock (only
   `fabrikalfa/app/src/Grant.ts` may reach the grant adapter, `Secrets` and the Worker's env, ticket 2667), the one a
   security reader would miss, so the lead kept it, in fabrikalfa/app's own config (above). The other
   way: keep the bans as they are and call them "not hand-written rules". That contradicts the ticket's "default
   categories and plugins". The lead or owner picks; the slices work either way (slice 5 shrinks).
2. **oxlint stays a plain root script, not a Turborepo `//#` root task.** Lean, 70%. Turborepo's Oxc guide says to
   register oxlint as a root task (`"//#lint": {}`,
   [guide source](https://raw.githubusercontent.com/vercel/turborepo/main/apps/docs/content/docs/guides/tools/oxc.mdx)).
   Why not here: the whole run takes 0.25 s on this repo (measured, oxlint 1.98.0, 3,245 files), so a cache hit saves
   nothing; a cached root task needs inputs that reach every package's files, and a wrong list passes stale lint; and
   lane [3661](https://github.com/kamp-us/tea-fabrika/issues/3661) owns how `pnpm lint` calls its passes. It is still
   "once from the root": `pnpm lint` runs `pnpm run lint:oxlint` at the root, and no package has a lint script. The cost:
   the ticket's "about 3 turbo tasks" reads as 2 turbo tasks (quality's `test` and `typecheck`) plus the root oxlint run,
   which always runs. If the lead wants the `//#lint:oxlint` entry, it is one line in `turbo.json` with
   `"cache": false`, and nothing else changes.
3. **The four React configs share one file in `@kalfa/quality`.** Lean, 75%. The other way is the plugin and five rules
   written out in each of the four package configs (9 lines each). The shared file gives one place for the law that runs
   the planted files (L3), and decision 2563 allows "small modules of shared settings that a package imports". Either way
   satisfies "a package has its own config, extending the root, only to add a plugin it needs".

## Calls made (the known way, or a note already decides)

- **No `vitest` plugin.** The ticket allows a package config "to add a plugin it needs: ... `vitest` for tests". None
  needs it: with it on, oxlint 1.98.0 reports 15,811 findings over `fabrika/`, `kalfa/` and `fabrikalfa/`, 14,109 of
  them `vitest/no-standalone-expect`, which is a false alarm on `@effect/vitest`'s `it.effect`. Turning those rules off
  is not allowed, and rewriting 14,000 test lines to please a rule that misreads them is not a catch. 85%.
- **The baseline is JSON, and the root's skip list stays in the root file.** Tested on oxlint 1.98.0 in scratch:
  `options` in an extended file apply (a warning-only file exits 1), but `ignorePatterns` in an extended file are not
  applied; oxlint reads them from the nearest config only. So the baseline holds `options`, and `.oxlintrc.json` holds
  the skip list. **Amended in the build:** a nested config drops the root's skip list for its whole folder (oxlint 1.98.0
  linted `fabrika/apps/fabrika/fixtures/packs/schedules/beat.ts` once the app had its own config, and not without it). So
  each of the four package configs repeats the root's `ignorePatterns`, word for word, and L2 checks they match. 85%. A nested config's `plugins` add to the defaults (`unicorn`, `typescript`, `oxc` stay on next to `react`,
  tested with `--print-config`). JSON over `oxlint.config.ts`: the TS form needs Node to run oxlint and is newer; the
  root's oxfmt config is TS only because oxfmt reads a TS file natively. 90%.
- **Name it `baseline.json`, never `.oxlintrc.json`, inside `kalfa/quality/src/oxlint/`.** A file named `.oxlintrc.json`
  there would be found as a nested config for that folder. Certain.
- **`kalfa/ledger/.oxlintrc.json` and `kalfa/telemetry/.oxlintrc.json` go, with the two `lint` scripts that read them.**
  Both add bans, not plugins. Neither runs today: the root passes `--disable-nested-config`, and no turbo task or CI step
  calls `pnpm --filter ... lint` (`turbo.json` has no `lint` task). So nothing that runs is lost, and with nested configs
  on they would start running without the baseline. Their `oxlint` dev dependency goes too. 90%.
- **The build compiles each `.tsx` once and fails on that pass's diagnostics.** Today the build's Rolldown plugin calls
  `compile` and then `check` compiles every file again. Ticket 3455: "It uses the Compiler's own `reportDiagnostics`
  output and nothing on top." So `compile` answers the code and its findings together, and the build reads the findings
  from the pass it already ran ("Fast by default", designing.md). 80%.
- **The build has no way out once the ledger goes.** Tested on `oxc-transform-react` 0.163.0: a function with
  `"use no memo"` still reports its finding (`p20` below). An oxlint disable comment quiets lint, not the build. So a
  real exception needs a new ticket the day one appears; there are 0 ledger rows today. This follows from 3455's two
  lines read together; written down so nobody is surprised. 80%.
- **oxlint 1.98.0 and `oxc-transform-react` 0.163.0.** Both released 2026-12-14, from one oxc release (npm `time`).
  Recheck `npm view oxlint version` on the build day and take the newest pair released together. `@oxlint/plugins`
  leaves the catalog with the plugin code, its only user. `oxc-parser` (0.161.0) stays: other packages use it and the
  ticket names only the pair. Certain on the pair, 80% on leaving `oxc-parser`.
- **Two new findings on main, fixed or marked in code.** oxlint 1.98.0 over the whole repo on the new baseline gives 110
  problems: 109 stale disable comments and 1 real one (counted 2026-12-17, see Evidence plan). Plus 1 with the React
  config on `fabrika/`. Each is below in "Findings this pull request must clear".
- **The decision that says "a lint task per package" is 2523** (it was 0099 before the renumbering). It gets one line
  naming oxlint as its exception, as the spec says. No new decision record: the spec is the ruling, and this build only
  carries it out (the decisions kind's prompt in `.kalfa/kalfa.toml`).

## How others do it

- **oxlint, monorepo.** Run `oxlint` once at the root; each file uses the nearest config, and a nested config that wants
  the root's settings says `extends` ([nested config](https://oxc.rs/docs/guide/usage/linter/nested-config.html), as
  read in `.kalfa/research/rtfm-monorepo-audit.md` lines 306 to 310). `-c` and `--disable-nested-config` turn the
  lookup off. `options.denyWarnings` and `options.reportUnusedDisableDirectives` are the config forms of the flags
  (oxlint 1.98.0 `configuration_schema.json`, `OxlintOptions`).
- **Turborepo.** oxlint and oxfmt run as root tasks, since they are fast; a config change then misses the cache for
  tasks that hash it ([guide source](https://raw.githubusercontent.com/vercel/turborepo/main/apps/docs/content/docs/guides/tools/oxc.mdx)).
  We keep the configs out of dependents' hashes the way #3673 did for oxfmt: `kalfa/quality/turbo.json` drops the folder
  from `transit`'s inputs.
- **React.** React's own lint plugin surfaces the Compiler's diagnostics so a team sees skips before a build
  ([react.dev](https://react.dev/reference/eslint-plugin-react-hooks)); oxlint ships the same rules natively on oxc's
  Rust port, with no Babel (research 3446, section 2.1). React advises against failing production builds on a finding;
  decision 0038 and guideline `react-compiler.md` chose strict on purpose, and 3455 keeps it.
- **ESLint** has `reportUnusedDisableDirectives` for the same reason we turn it on: a disable comment that no longer
  quiets anything is a lie in the code.
- Elm and Erlang/OTP have nothing to say about a linter's config layout; no tea or Effect piece is involved.

## The shape

### oxlint config, after

| File                                        | Holds                                                     | Why it exists                                               |
| ------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------- |
| `kalfa/quality/src/oxlint/baseline.json`    | `options` only                                            | the shared baseline, export `./oxlint`                      |
| `kalfa/quality/src/oxlint/react.json`       | `plugins: ["react"]` and the five rules                   | shared by the four `.tsx` packages, export `./oxlint/react` |
| `.oxlintrc.json`                            | `$schema`, `extends` the baseline, `ignorePatterns`       | oxlint reads the skip list from the nearest config          |
| `fabrikalfa/app/.oxlintrc.json`             | `$schema`, `extends` root, the root's skip list, X1       | the X1 override on its `src/**`, tests left out             |
| `fabrika/apps/fabrika/.oxlintrc.json`       | `$schema`, `extends` root and react, the root's skip list | has `src/entry/browser.tsx`                                 |
| `fabrika/packages/tuval/.oxlintrc.json`     | same                                                      | has `src/window/{Layout,main}.tsx`                          |
| `fabrika/programs/counter/.oxlintrc.json`   | same                                                      | has `src/window.tsx`                                        |
| `fabrika/programs/checklist/.oxlintrc.json` | same                                                      | has `src/window.tsx`                                        |

No other `.oxlintrc.json` exists. The root names no package path. `frozen/` has none and is no longer in `ignorePatterns`: it gets the root baseline,
with no `react` plugin. On defaults it has 0 findings today (989 files linted).

`$schema` in a package config is `../../../node_modules/oxlint/configuration_schema.json` (the path from that folder).

### The Compiler check, after (sketch)

```ts
// fabrika/packages/libfabrika/src/node/build/compiler.ts, the whole module after. A sketch: names may move.
import { type OxcError, transformSync } from "oxc-transform-react";

/** One diagnostic the Compiler reported in a file, at a line, in its own words. */
export interface Finding {
  readonly line: number;
  readonly reason: string;
}

/** The compiled code and every diagnostic the Compiler reported while compiling it. */
export interface Compiled {
  readonly code: string;
  readonly findings: ReadonlyArray<Finding>;
}

export const compile = (file: string, text: string): Compiled => {
  const out = transformSync(file, text, {
    jsx: { runtime: "automatic" },
    reactCompiler: {
      panicThreshold: "none",
      reportDiagnostics: true,
      environment: { validateNoImpureFunctionsInRender: true },
    },
  });

  return {
    code: out.code,
    findings: out.errors.map((e) => ({ line: lineOf(text, e), reason: e.message })),
  };
};
// lineOf: today's lineAt + utf16 helpers, kept (the non-ASCII law holds them).
```

Gone from the module: `Row`, the ledger, `functions` and its tree walk, `saysNoMemo`, `opensWithCache`, `outermost`,
the stale-row and canary findings, and the `oxc-parser` import (libfabrika's tests still use `oxc-parser`, so it moves
to `devDependencies` if no product file imports it).

The build (`build.ts`), after: `Options.ledger` goes; `buildPrograms` and `build` collect `{ path, line }` from each
`compile(id, code).findings` inside the Rolldown `transform` hook, keyed by the file's path from the root, and fail with
`BuildError({ reason: "compiler", cause })` when any exist. The `check(files, ledger)` calls and both ledger reads go.
`build`'s listed `options.files` are compiled through the same `compile` (today they are checked through `check`).
`watch.ts` keeps reading `compile(...).code`. The app's `build.ts` drops `ledger` from its `Options` and the spread.

## One value traced

A view writer adds `Date.now()` to render in `fabrika/programs/counter/src/window.tsx`.

1. `pnpm lint` runs `pnpm run lint:oxlint` at the root, which runs `oxlint` with no flags.
2. oxlint walks the repo, skipping the nearest config's `ignorePatterns` (each repeats the root's) and `.gitignore`. For `window.tsx` it finds the nearest
   config, `fabrika/programs/counter/.oxlintrc.json`.
3. That config extends the root `.oxlintrc.json` (which extends `baseline.json`: `denyWarnings`, unused directives as
   errors) and `react.json` (plugin `react` plus the five rules). Default plugins stay on.
4. `react/purity` (default `correctness`, so a warning) reports "Cannot call impure function during render" at the line.
   `denyWarnings` makes the run exit 1. `pnpm lint` fails.
5. If the writer adds `// oxlint-disable-next-line react/purity -- <reason>`, lint passes; once the line is fixed, the
   comment is reported as unused, an error.
6. The build: Rolldown's `transform` hook calls `compile(id, code)`; `findings` holds the same message and line; the
   build fails with `BuildError` reason `compiler` and the path and line. Hot reload writes `code.failed` with reason
   `compiler`, as today. The disable comment does not change this.

## Laws

Kind, generated or why not, and the plant (the wrong product change that turns the law red). Plants are run once each
and undone; the laws commit lands before the build commits.

| #   | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Kind                                                                    | Inputs                                                                                                                                                                   | Plant                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L1  | The baseline fails a warning-only file (exit 1) and reports an unused disable comment as an error; it sets no rule, category, plugin, JS plugin or override. `kalfa/quality/src/oxlint/baseline.integration.test.ts` runs the installed `oxlint -c <baseline.json> -f json` on two fixtures under `kalfa/quality/fixtures/baseline/` and reads the JSON.                                                                                                                                                                                                                                                                                   | test (integration: starts a process)                                    | (a), (b); fixed files, since the property is the config's, not the input's                                                                                               | `denyWarnings: false` → (a) exits 0. Drop `reportUnusedDisableDirectives` → (b) reports nothing. Add `"rules": {"no-console": "error"}` → the key check fails.                                                                                                                             |
| L2  | The four packages with `.tsx` under `fabrika/`, and only they, have an `.oxlintrc.json` whose `extends` resolves to the root `.oxlintrc.json` and `react.json`, and whose keys are only `$schema`, `extends` and `ignorePatterns`, the last equal to the root's. The root's `ignorePatterns` holds no `frozen/` entry, its `extends` resolves to `baseline.json`, and it holds no override. `fabrikalfa/app/.oxlintrc.json` extends the root, repeats its skip list, and holds one override, X1's, on `src/**`, with only `no-restricted-imports`. `fabrika/apps/fabrika/src/exam/oxlint.test.ts` reads `git ls-files` and the JSON files. | test (repo layout; no oxlint rule reads config files)                   | (c) every tracked `.tsx` under `fabrika/`; (d) every tracked `.oxlintrc.json`                                                                                            | Delete `fabrika/packages/tuval/.oxlintrc.json` → (c) red. Restore `kalfa/ledger/.oxlintrc.json` → (d) red. Put `"rules"` in a package config → red. Put `frozen/**` back in `ignorePatterns` → red.                                                                                        |
| L3  | `react.json` flags each of the research's 22 planted views with the expected `react/*` rule and line, and flags nothing in the 7 clean or silent ones. And `react.json` holds exactly the `react` plugin and the five rules, as errors (two of them fire on no planted view). `kalfa/quality/src/oxlint/react.integration.test.ts` runs `oxlint -c <react.json> -f json kalfa/quality/fixtures/react-compiler/` and compares `(file, rule, line)` sets, filtered to `react/` and `react-hooks/` codes.                                                                                                                                     | test (integration)                                                      | (e) the 22 planted files, fixed: each is one Compiler category, and no generator of React programs maps to expected categories                                           | Drop `react/todo` → `p12` (this in an object method) unflagged. Drop `react/unsupported-syntax` → `p08` (eval) loses its react code. Drop `react/hooks` → `p05`, `p06` unflagged. Drop the plugin → every row red. Drop `react/rule-suppression` or `react/invariant` → the key check red. |
| L4  | `compile` answers a finding for each Compiler diagnostic, with its line counted in UTF-16 units, and none for a clean view; `"use no memo"` does not hide a finding. Rework of `fabrika/packages/libfabrika/src/node/build/compiler.test.ts`.                                                                                                                                                                                                                                                                                                                                                                                              | test                                                                    | (f) the existing fixed views (clean, ref in render, clock in render, non-ASCII prefix, dropped store value) plus `"use no memo"` on a ref read. Fixed: same reason as L3 | Filter out diagnostics inside a `"use no memo"` function → red. Set `reportDiagnostics: false` → red. Count lines in bytes → the non-ASCII case red.                                                                                                                                       |
| L5  | The build refuses a `.tsx` the Compiler reports on, with reason `compiler`, and publishes nothing; `"use no memo"` does not let it through; a clean view builds. Rework of the two ledger laws in `fabrika/apps/fabrika/src/build.integration.test.ts` (the "approved row" law and the "stale row" law) into one law over generated view names.                                                                                                                                                                                                                                                                                            | test (integration, as today)                                            | (g) a generated component name, in a clean view and in a ref-in-render view, with and without `"use no memo"`                                                            | Let the build skip findings in `"use no memo"` functions → red. Drop the findings check from the `transform` hook → red.                                                                                                                                                                   |
| L6  | No `ledger` option exists on `build`, `buildPrograms` or the app's `build`, and `@kampus/libfabrika/compiler` exports no `Row`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | type (`tsc`: every caller's `ledger: []` stops compiling until it goes) | every call site                                                                                                                                                          | Leave `ledger?` on `Options` → the 25 call sites compile with it; the reviewer reads the diff for it. No separate types test: the deletion holds itself.                                                                                                                                   |
| L7  | `pnpm lint:oxlint` exits 0 over the whole repo, `frozen/` included, and fails on: a `Date.now()` in render in `fabrika/programs/counter/src/window.tsx`; an unused `oxlint-disable-next-line no-debugger` in a `kalfa/` file; a warning-only finding (`let unused = 1`) in a `frozen/` file.                                                                                                                                                                                                                                                                                                                                               | lint (the run itself)                                                   | three manual plants, each undone; recorded in the PR body                                                                                                                | Each plant is the law's own red.                                                                                                                                                                                                                                                           |
| L8  | X1 holds: a new module under `fabrikalfa/app/src/` that imports the grant, the grant adapter, the App's login, `Secret`/`Secrets`, the Cloudflare store or the Worker's env fails `oxlint` run with no flags; the same import in a test file there, or in a module outside, passes. `fabrikalfa/app/src/grant-lock.integration.test.ts` copies every tracked oxlint config and what each extends into a temp tree.                                                                                                                                                                                                                         | test (integration: starts a process, writes a temp tree)                | a drawn module name and a drawn banned import from X1's list                                                                                                             | Point the override's `files` at no folder → red.                                                                                                                                                                                                                                           |

Existing laws that go with their code: `fabrika/apps/fabrika/src/exam/compiler.ts`'s command; the ledger read order and
the invalid-ledger law in `fabrika/apps/fabrika/src/file-services.laws.integration.test.ts` (the build no longer reads
`compiler-ledger.json`, so the "only reads come before the ledger read" step reads "only reads come before the first
write", keyed on the source file instead); the dead `vi.mock("./exam/compiler.ts", ...)` in the same file; the
`compiler-ledger.json` lines in `fabrika/packages/libfabrika/src/node/build/build-assets.integration.test.ts`; every
`kalfa/quality/src/oxlint/*.test.ts` (the 11 rules and the plugin's O12, O13). B3 in `exam/compiler.test.ts` tests
`sourceFiles`, which the app's build still uses: `git mv` it to `fabrika/apps/fabrika/src/sources.test.ts` and reword
its first line ("the build's file filter", not "`pnpm lint:compiler` reads").

## Generators

- (a) A warning-only file: `let unused = 1;` (`no-unused-vars` warns by default).
- (b) A file with `// oxlint-disable-next-line no-debugger` above a line that has no `debugger`.
- (c) Every tracked `.tsx` under `fabrika/` (5 today), each mapped to its package folder (the nearest `package.json`).
- (d) Every tracked `.oxlintrc.json` in the repo.
- (e) The 22 planted views, rebuilt from the research table
  ([write-up](https://github.com/kamp-us/tea-fabrika/blob/research/react-compiler-lint/.kalfa/research/react-compiler-lint.md),
  section 3), one file each, `p01` to `p22`. 17 of them were rebuilt in scratch for this plan and run (Evidence plan);
  the other 5 are the research's silent rows (props `push`, state `push`, array mutated after JSX, `try`/`catch` around
  `?.`, dropped hook result).
- (f) The fixed views in today's `compiler.test.ts`, minus the ledger cases, plus `"use no memo"` on a ref read.
- (g) `fc.uuid()`-based component names (capitalized), each written into a clean view and a ref-in-render view.

## Findings this pull request must clear

Counted with oxlint 1.98.0 in scratch on 2026-12-17, baseline options only, the root's skip list on the command line.

- **109 stale disable comments**, in `kalfa/` (93), `fabrikalfa/` (15) and `fabrika/` (1), less the 12 X1 ones that stay
  in use now that X1 is kept: 97 go. By rule they name:
  `fabrika/no-type-assertions` 39, `fabrika/no-effect-run-outside-edge` 20, `fabrika/no-promises` 15,
  `no-restricted-imports` 12, `import/no-default-export` 11, `fabrika/no-hand-tag` 9,
  `anti-slop-effect/no-manual-tagged-construction` 3. Each names a rule that no longer runs, so the fix is to delete the
  comment, and any comment line around it that only explains that exception (for example an `edge:` reason). Rerun
  oxlint until none is left. `.kalfa/` Markdown is not linted and is left alone.
- **`kalfa/ci/src/Slots.ts:280`, `no-unused-private-class-members`, a false alarm new in oxlint 1.98.0** (1.96.0 is
  clean on the same file). `withEnding` is private and called as `slots.withEnding(...)` on another instance of the same
  class (lines 244 and 253), which TypeScript allows. Fix: one disable comment that says so and links an upstream oxc
  issue, filed the same day with this three-line repro (designing.md, "Never wait on upstream"). The other fix, making
  the method public, widens the class to please a tool bug. 75%.
- **`fabrika/packages/tuval/src/window/Layout.laws.test.ts:190`, `react/no-children-prop`**, once tuval's config turns
  `react` on. The test passes a render function as `children` through `createElement`'s props. First try the third
  argument of `createElement`; if `tsc` refuses a function there (its type is `ReactNode`), a disable comment that says
  so. 65% the comment is needed.
- `frozen/`: 0 findings. `fabrika/`'s 5 real `.tsx` files: 0 findings on the React config (the research's
  `main.tsx:327` was `react/exhaustive-effect-dependencies`, a `suspicious` rule that stays off).

## Evidence plan (goes in the PR body)

1. **The planted files.** Keep the 22 rebuilt files under `kalfa/quality/fixtures/react-compiler/` (L3 reads them).
   Before deleting the old check, run main's `check()` on them: a scratch script `t3660-old-check.mjs`, outside the repo,
   that imports `fabrika/packages/libfabrika/src/node/build/compiler.ts` from a main checkout (`git worktree add`) and
   calls `check(new Map([[path, text]]), [])` per file. Then run the head's `oxlint -c kalfa/quality/src/oxlint/react.json
   -f unix kalfa/quality/fixtures/react-compiler/`. The PR body gets a 22-row table: file, old check (flagged, line),
   oxlint (rule, line). Expected, from this plan's scratch run on 1.98.0: the old check's 13 flagged files are all
   flagged by oxlint at the same line, plus `p13` (component made in render, `react/static-components`) and `p14`
   (`setState` in an effect, `react/set-state-in-effect`). Do the same for the 5 real `.tsx` files: both 0.
2. **Turbo reruns.** The method #3673 used: plant one line in a file, leave it uncommitted, run
   `TURBO_SCM_BASE=HEAD pnpm exec turbo run typecheck test --affected --dry=json | jq '.tasks | length'`, undo. Rows:
   `baseline.json` (expect 2: quality's `test` and `typecheck`), `react.json` (expect 2), root `.oxlintrc.json`
   (expect 0), `fabrika/packages/tuval/.oxlintrc.json` (expect tuval's own tasks only). The root oxlint run is not a
   turbo task and always runs (Doubt 2), so "about 3" reads as 2 plus that run. Also the same rows on main for
   `kalfa/quality/src/oxlint/index.ts`, for the before column.
3. **`pnpm lint` time.** On one machine, with nothing else running, median of 3 runs of `pnpm lint` on main (a worktree
   at the merge base) and on the head, each after one warm-up run; `/usr/bin/time -f %e`. Also `pnpm lint:oxlint` alone,
   main and head. The criterion is head minus main of at most 1.0 s. Expected faster: `lint:compiler` (about 0.8 s in
   the research) is gone, and oxlint takes 0.25 s for the whole repo with `frozen/`. If lane 3661 has changed `pnpm lint`
   in between, measure both sides on the same base commit and say so.
4. L7's three manual plants, each with the command and its exit code.

## Files

| File                                                                                                                                                                                                                                                                | Change                                                                                                                                                                                                                                         | Product lines expected |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `pnpm-workspace.yaml`                                                                                                                                                                                                                                               | oxlint 1.98.0, `oxc-transform-react` 0.163.0, `@oxlint/plugins` out, comments that name `exam/compiler.ts` or `.oxlintrc.json` reworded                                                                                                        | 6                      |
| `package.json` (root)                                                                                                                                                                                                                                               | `lint:oxlint` is `oxlint`; `lint:compiler` deleted                                                                                                                                                                                             | 2                      |
| `.oxlintrc.json`                                                                                                                                                                                                                                                    | 532 lines down to `$schema`, `extends`, `ignorePatterns`; X1 moves to `fabrikalfa/app/.oxlintrc.json`                                                                                                                                          | -520                   |
| `kalfa/quality/src/oxlint/baseline.json`                                                                                                                                                                                                                            | new                                                                                                                                                                                                                                            | 6                      |
| `kalfa/quality/src/oxlint/react.json`                                                                                                                                                                                                                               | new                                                                                                                                                                                                                                            | 12                     |
| `kalfa/quality/src/oxlint/*.ts`, `internal/Syntax.ts`                                                                                                                                                                                                               | deleted: the plugin, the 11 rules, `Tester.test-support.ts`, their tests                                                                                                                                                                       | -2,278                 |
| `kalfa/quality/package.json`                                                                                                                                                                                                                                        | exports `./oxlint` → `baseline.json`, `./oxlint/react` → `react.json`; `@oxlint/plugins` out of dev and peer deps; description reworded                                                                                                        | 8                      |
| `kalfa/quality/turbo.json`                                                                                                                                                                                                                                          | `transit` inputs add `"!src/oxlint/**"`                                                                                                                                                                                                        | 1                      |
| `kalfa/quality/src/oxlint/{baseline,react}.integration.test.ts`                                                                                                                                                                                                     | L1, L3                                                                                                                                                                                                                                         | 0 (tests)              |
| `kalfa/quality/fixtures/{baseline,react-compiler}/`                                                                                                                                                                                                                 | (a), (b), and the 22 planted `.tsx` files; outside `src`, so `tsc` does not read them                                                                                                                                                          | 0 (fixtures)           |
| `kalfa/quality/README.md`, `GLOSSARY.md`                                                                                                                                                                                                                            | the "Lint rules" section becomes the baseline and the React file; the 1.90.0 notes go; **Baseline** added                                                                                                                                      | 40                     |
| `fabrika/{apps/fabrika,packages/tuval,programs/counter,programs/checklist}/.oxlintrc.json`                                                                                                                                                                          | new, 4 files                                                                                                                                                                                                                                   | 16                     |
| `fabrikalfa/app/.oxlintrc.json`                                                                                                                                                                                                                                     | new: extends the root, repeats its skip list, holds the X1 override (moved from the root, lead after review)                                                                                                                                   | 60                     |
| `fabrika/apps/fabrika/src/exam/oxlint.test.ts`                                                                                                                                                                                                                      | L2                                                                                                                                                                                                                                             | 0 (test)               |
| `fabrika/apps/fabrika/turbo.json`                                                                                                                                                                                                                                   | `test` inputs add `$TURBO_ROOT$/**/.oxlintrc.json` and `$TURBO_ROOT$/fabrika/**/*.tsx`, so L2 reruns when they change                                                                                                                          | 1                      |
| `kalfa/ledger/.oxlintrc.json`, `kalfa/telemetry/.oxlintrc.json`                                                                                                                                                                                                     | deleted                                                                                                                                                                                                                                        | -150                   |
| `kalfa/ledger/package.json`, `kalfa/telemetry/package.json`                                                                                                                                                                                                         | `lint` script and `oxlint` dev dependency out                                                                                                                                                                                                  | -4                     |
| `compiler-ledger.json`                                                                                                                                                                                                                                              | deleted                                                                                                                                                                                                                                        | -1                     |
| `fabrika/packages/libfabrika/src/node/build/compiler.ts`                                                                                                                                                                                                            | the sketch above                                                                                                                                                                                                                               | -240                   |
| `fabrika/packages/libfabrika/src/node/build/build.ts`                                                                                                                                                                                                               | `ledger` option, both ledger reads and `check` calls out; findings from the one compile                                                                                                                                                        | -40                    |
| `fabrika/packages/libfabrika/package.json`                                                                                                                                                                                                                          | `oxc-parser` to dev deps if no product file imports it                                                                                                                                                                                         | 1                      |
| `fabrika/apps/fabrika/src/build.ts`                                                                                                                                                                                                                                 | `ledger` out of `Options` and the spread; `Row` import out                                                                                                                                                                                     | -3                     |
| `fabrika/apps/fabrika/src/exam/compiler.ts`                                                                                                                                                                                                                         | deleted                                                                                                                                                                                                                                        | -72                    |
| `fabrika/apps/fabrika/src/exam/compiler.test.ts`                                                                                                                                                                                                                    | `git mv` to `src/sources.test.ts`, first line reworded                                                                                                                                                                                         | 0 (test)               |
| `fabrika/apps/fabrika/src/sources.ts`                                                                                                                                                                                                                               | doc comment: "for the build", not "and for `pnpm lint:compiler`"                                                                                                                                                                               | 2                      |
| tests passing `ledger: [...]` to a build (about 25 call sites: `rg -n "ledger: \[" fabrika`, kept to calls of `build` or `buildPrograms`; `tsc` lists them)                                                                                                         | drop the option; rework L4, L5 and the laws above                                                                                                                                                                                              | 0 (tests)              |
| 97 stale disable comments in about 45 files                                                                                                                                                                                                                         | deleted                                                                                                                                                                                                                                        | -150                   |
| `kalfa/ci/src/Slots.ts`                                                                                                                                                                                                                                             | one disable comment with its reason and the upstream link                                                                                                                                                                                      | 1                      |
| `fabrika/packages/tuval/src/window/Layout.laws.test.ts`                                                                                                                                                                                                             | children fix or disable comment                                                                                                                                                                                                                | 0 (test)               |
| Comments that say a removed ban holds: `kalfa/codehost/src/MemoryHost.ts`, `fabrikalfa/app/src/Relationships.ts`, `kalfa/ledger/tsdown.config.ts`, `scripts/tsconfig.json`, `kalfa/ci/src/DocsOnly.ts` and `kalfa/ci/README.md` (if lane 3663 has not deleted them) | reword to what holds now, or drop the clause                                                                                                                                                                                                   | 8                      |
| `.kalfa/decisions/2523-turborepo-on-pnpm-workspaces-with-a-self-hosted-cache.md`                                                                                                                                                                                    | one Consequences line: oxlint runs once from the root, no `lint` task per package (spec 3649)                                                                                                                                                  | 1                      |
| `.kalfa/decisions/2892-fabrikalfa-holds-its-relationships-in-its-settings-file.md`                                                                                                                                                                                  | line 14 reworded with a pointer: the override went with the greenfield reset (ticket 3660)                                                                                                                                                     | 1                      |
| `.kalfa/guidelines/practice/react-compiler.md`                                                                                                                                                                                                                      | "The check" section and the opening trace rewritten to the build gate plus oxlint's rules; the ledger, `lint:compiler` and canary rules removed; `react/refs` and `react/immutability` move from Designed to Built; the "not run" gap answered | 30                     |
| `fabrika/AGENTS.md`                                                                                                                                                                                                                                                 | "What lint holds" names the React config                                                                                                                                                                                                       | 2                      |

Not touched: `.github/` (lane 3663), `layer-rules.json`, `boundary-rules.json`, code-graph config and the other `lint:*`
scripts (lane 3661), `lint:twin` (the spec deletes it elsewhere), `oxfmt.config.ts`.

## Size

About 10 agent hours. Each slice is one or more commits in this one pull request, each green on its own.

1. **Laws.** L1 to L5 and L2's turbo input, red where the code is not there yet. The fixtures.
2. **Bump.** oxlint 1.98.0 and `oxc-transform-react` 0.163.0 together; `pnpm install`. Check the transform's
   `reactCompiler` options in its `index.d.ts` (read for this plan: `panicThreshold`, `reportDiagnostics`,
   `validateNoImpureFunctionsInRender` are all still there in 0.163.0). Clear the `Slots.ts` false alarm, which fires on
   today's config too. File the upstream issue.
3. **The Compiler check shrinks.** `compiler.ts` to the sketch; the build reads findings from its one compile; `ledger`
   out of every `Options` and caller; `exam/compiler.ts`, `compiler-ledger.json` and `lint:compiler` out; B3 moved;
   L4, L5 green.
4. **The Effect rules go.** `kalfa/quality/src/oxlint/` emptied of code; `@oxlint/plugins` out of the catalog and the
   package. The 74 disable comments that name a `fabrika/*` rule and the 3 `anti-slop-effect/*` ones go here.
5. **oxlint fresh.** `baseline.json`, `react.json`, the root config, the four package configs, the two kalfa configs and
   scripts out, `lint:oxlint` without flags, `frozen/**` out of the skip list, quality's `turbo.json`. The 12
   `import/no-default-export` stale comments go; the 12 X1 `no-restricted-imports` comments stay. The `Layout.laws.test.ts` finding. L1,
   L2, L3 green; `pnpm lint:oxlint` exit 0.
6. **Words.** The decision lines, the guideline page, `fabrika/AGENTS.md`, quality's README and glossary, the code
   comments.
7. **Evidence.** The four items of the Evidence plan, into the PR body. Then `pnpm format`, `pnpm lint`,
   `nice -n 15 pnpm exec turbo run test typecheck --affected`.

## Glossary

`kalfa/quality/GLOSSARY.md`, under "Lint":

- **Baseline**: The oxlint settings every config in a repo starts from, shared from this package. It sets how oxlint
  fails (warnings fail, a disable comment that quiets nothing fails) and turns on no rule of its own.
  _Avoid_: base config, preset, shared rules, recommended

"Edge" stays: a disable comment with its reason is still the one way past a rule.

## Open questions

None. The lead settled the three doubts at the top.

## Findings

Outside this ticket, with proof. Not fixed here.

- **Decision 2486 still says oxlint rules refuse the em dash and home paths.** Those two rules now live as gitleaks rules
  (`.github/workflows/text-rules.yaml`, lines 1 to 4), and no oxlint rule or `oxlint-plugins/` folder exists. The
  decision's bullets are stale.
- **Four pattern docs cite `.oxlintrc.json` lines and rules that do not exist on main.** `effect-state-and-time.md:93`
  (`fabrika/no-numeric-duration`, `fabrika/no-clock-in-view`), `effect-swallowed-failures-leave-a-trace.md:92`
  (`fabrika/effect-functions`), `effect-tests-run-in-it-effect.md:96` (`.oxlintrc.json:375`),
  `effect-crypto-through-services.md:130` (a "mock lock"). None is in today's 532-line config.
- **`kalfa/quality/GLOSSARY.md` still defines "Size limit" and "Banned characters"**, for pieces #3673 and #2639
  removed.
- **`pnpm-workspace.yaml` holds `oxc-parser` 0.161.0 next to `oxc-transform-react`, both from oxc's repo**, and the
  comment says they move together; after this bump they are two releases apart. Bumping `oxc-parser` touches other
  packages' tests, so it is its own small change.
- **The React Compiler build gate has no exception path** once the ledger goes (Calls made). If a real view ever needs
  one, it is a new design, not a config line.
