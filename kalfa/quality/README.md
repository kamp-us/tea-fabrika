# @kalfa/quality

Our testing, linting and formatting tooling, one subpath per tool: `@kalfa/quality/vitest`, the test helpers,
`@kalfa/quality/oxlint`, the oxlint baseline, `@kalfa/quality/oxlint/react`, the React Compiler rules,
`@kalfa/quality/oxfmt`, the shared formatter settings, and
`@kalfa/quality/tsconfig`, the TypeScript base every package extends. The package
is private, imports no product code and no path into the repo (lint holds that), and reads every repo-specific value as
data from its edge.

## Lint settings

`@kalfa/quality/oxlint` is the oxlint **baseline**, `src/oxlint/baseline.json`: how oxlint fails, and nothing else.
Warnings fail the run (`denyWarnings`), and a disable comment that quiets nothing is an error
(`reportUnusedDisableDirectives`). It turns on no rule, category or plugin: the rules are oxlint's own defaults.

`@kalfa/quality/oxlint/react`, `src/oxlint/react.json`, is for a package with React views. It adds the `react` plugin
and turns on the five React Compiler rules that no default category does: `react/todo`, `react/invariant`,
`react/hooks`, `react/rule-suppression` and `react/unsupported-syntax`. The plugin's other Compiler rules, such as
`react/purity` and `react/refs`, are `correctness` rules and fire as warnings, which the baseline fails.

### Load them

```jsonc
// .oxlintrc.json, the repo's root
{
  "extends": ["./node_modules/@kalfa/quality/src/oxlint/baseline.json"],
  "ignorePatterns": ["**/fixtures/**"],
}

// <package>/.oxlintrc.json, a package with views
{
  "extends": ["../../.oxlintrc.json", "../../node_modules/@kalfa/quality/src/oxlint/react.json"],
  "ignorePatterns": ["**/fixtures/**"],
}
```

oxlint's `extends` takes a path, not a package name, so a config names the file. Run `oxlint` once from the root:
each file takes its nearest config.

### What oxlint 1.98.0 does that its docs do not say plainly

Tried against the installed version; the laws lean on the first two.

- **`options` carry through `extends`; `ignorePatterns` do not.** oxlint reads the skip list only from a file's nearest
  config, so a package config repeats the root's.
- **A disable comment that names a rule that no longer runs is reported as unused**, and the baseline makes that an
  error. So a stale name fails `pnpm lint` by itself.
- **The React rules run the Compiler's lint mode**, the same port the build compiles with, so lint and the build report
  the same findings at the same line.

### Where the code is

| File                                             | Job                                                                         |
| ------------------------------------------------ | --------------------------------------------------------------------------- |
| `src/oxlint/baseline.json`                       | the baseline                                                                |
| `src/oxlint/react.json`                          | the React Compiler rules                                                    |
| `src/oxlint/baseline.integration.test.ts`        | L1: the baseline fails a warning and an unused disable comment, and no more |
| `src/oxlint/react.integration.test.ts`           | L3: the React file flags each planted view at its rule and line             |
| `fixtures/baseline/`, `fixtures/react-compiler/` | the files those laws lint                                                   |

## Test helpers

`@kalfa/quality/vitest` holds four helpers for a law in any repo, and `base`, the test settings a package's
Vitest config merges. It imports no other kalfa package
(lint holds that), so a repo's tests stay light.

```ts
import { Recorder, runsFor, Stub } from "@kalfa/quality/vitest";
import * as TestDatabase from "@kalfa/quality/vitest/TestDatabase";

fc.assert(property, { seed, numRuns: runsFor({ fast: 10, full: 100 }) });
```

- **The depth and `runsFor({ fast, full })`.** A law reads its case count here, never as a number of its own:
  `fast` on a pull request, `full` on a deeper run. The depth is read once, while the module loads, from
  `KALFA_QUALITY_VITEST_DEPTH` (exported as `DEPTH_VARIABLE`) and from nothing else. Unset is `fast`, `fast` and `full`
  are the two words, and any other value, the empty string too, fails the import of the test file, so no law runs at a
  depth nobody asked for. `fast` may not be above `full` or under 3 (or under `full`, when that is smaller), and both
  must be whole numbers. A Turborepo repo lists the name in `turbo.json`'s `globalEnv`: strict env mode strips any name
  not listed, and the hash then keeps a fast run's cached result from replaying for a full one.
- **`Recorder`.** `Recorder.layer(Service, impl, { fails })` provides a service from `impl` and records each run of its
  effectful members as `{ method, args }`, in run order. `Recorder.calls(Service)` reads them back, typed from the
  service's own interface. It starts no span.
- **`Stub`.** `Stub.make(rest, own)` is a stand-in for a platform object: a member of `own` answers as given, every other
  method name answers `rest(name)`, and `then` and symbol keys answer `undefined`, so awaiting a stub never hangs.
- **`base`, the test base.** `mergeConfig(base, defineConfig({ test: { ... } }))` gives a package's config one time
  limit for every test and hook, a global setup, and a setup file that runs before each test file. The global setup
  runs in main Vitest: it makes one run folder (`vr-*`) in the temp folder for each project and removes it when the run
  ends, on a plain end and on Ctrl+C or a kill. The setup file gives each test file a fresh empty `HOME` inside that
  run folder, no XDG folder, and one seed for fast-check and Effect, so a failing case replays the same way
  everywhere. When a property law fails, its error and what replays it go to stderr at once, under `First failure of
  <law>, before shrinking:`, so look there when a law shows only a timeout. A config that loses
  the base's global setup fails every test file with `RunFolderMissing`; one that adds its own keeps the base's, since
  `mergeConfig` joins the lists. A config's own setup file that makes a home of its own reads the run folder with
  `provided(inject("runFolder"))` from the root, and makes the home inside it. A law never sets the seed or its own
  time limit.
- **The integration split.** The base leaves out every `*.integration.test.*` file, so a bare
  `vitest run`, a folder path or a file path never starts the real thing an integration law starts. A package with
  integration laws adds `vitest.integration.config.ts`, `export default integration(config)` over its own config, which
  collects only those files, and its `test:integration` script runs `vitest run --config vitest.integration.config.ts`
  (`fabrikalfa/app` has two such scripts, one for each half of its files).
  To run one integration file where that is allowed (CI, a cloud box), run from the package's folder with the same
  `--config` and the file's path: Vitest's root is the folder it starts in.
- **`TestDatabase`, on its own subpath.** `make(file)` opens a SQLite file the test owns, with its journal in memory and
  no disk sync; `open(file, { readOnly, wait })` opens one that something else owns and changes nothing in it. Both close
  the connection when the scope closes. It is the one file that imports `node:sqlite`, so the root never loads it, and
  lint holds that too.

| File                         | Job                                                                                                    |
| ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| `src/vitest/index.ts`        | the root: the depth, `Recorder`, `Stub`, `base`, and `RunFolder` and `provided`                        |
| `src/vitest/Depth.ts`        | `depth`, `runsFor`, `runsAt`, `decodeDepth`, `DEPTH_VARIABLE`; reads `KALFA_QUALITY_VITEST_DEPTH`      |
| `src/vitest/Recorder.ts`     | the call recorder                                                                                      |
| `src/vitest/Stub.ts`         | the platform-object stand-in                                                                           |
| `src/vitest/Base.ts`         | `base`, the test base a package's Vitest config merges, and `integration`, its integration config      |
| `src/vitest/GlobalSetup.ts`  | the base's global setup, in main Vitest: makes, provides and removes the run folder                    |
| `src/vitest/RunFolder.ts`    | `RunFolder`, the run folder's path, and `provided`, which throws `RunFolderMissing` without one        |
| `src/vitest/Setup.ts`        | the base's setup file: a fresh home in the run folder, the seed and the first failure for both engines |
| `src/vitest/FirstFailure.ts` | writes a law's first failure, and what replays it, to stderr before shrinking                          |
| `src/vitest/Home.ts`         | `freshHome`: a new empty `HOME`, and no XDG folder, with Playwright's browser folder kept              |
| `src/vitest/Seed.ts`         | the one seed both property engines draw from                                                           |
| `src/vitest/TestDatabase.ts` | the test database; the only file that imports `node:sqlite`                                            |

## Formatter settings

`@kalfa/quality/oxfmt` is the oxfmt configuration a repo's own `oxfmt.config.ts` spreads. It is oxfmt's own defaults
(100 columns, Markdown, YAML, TOML and CSS formatted too) plus sorted imports, and it skips only vendored code, test
fixtures and field rows (experiment results and tool-written `*-ledger.json` files). Oxfmt has no `extends`, so the
repo's file imports it, and may add the paths only that repo has; this module names no package and no path. The root
names no workspace package, so this repo re-exports it by path:

```ts
// oxfmt.config.ts
export { default } from "./kalfa/quality/src/oxfmt/index.ts";
```

Its edit reruns this package's own tasks and no dependent's: `kalfa/quality/turbo.json` keeps `src/oxfmt/**` out of
the hash its dependents read, and `pnpm lint` checks every file with the new settings, outside turbo.

## TypeScript base

`@kalfa/quality/tsconfig` is the base every package's `tsconfig.json` names in `extends`. It runs Effect's checks inside
`tsc` at Effect's own default severities: a warning fails the typecheck, and a new finding is fixed in the code, never
turned off. `allowedUnstableApis` names each unstable Effect module used on purpose. A package adds only an allow list of
its own, such as `allowedExperimentalApis`, in a plugin entry of the same name; its other settings come from here.
