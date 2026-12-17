# #2870: Give the root-reach law a witness that stays true

Owner-read draft for [#2870](https://github.com/kamp-us/tea-fabrika/issues/2870), based on
`e4fe248d65c73abdcb6ed02e3eddefee85442486` (`origin/main` at planning). No PR yet. Keep the issue open and do not
queue it.

**Keep the checkout law. Replace its stale witness with a generated directory that exercises the same scan and the
real compiler.** The checkout has no known matching import today, but its root `vitest.config.ts` still imports
`kalfa/quality/src` by path. Doing nothing leaves the integration test red. Deleting the law would remove a guard
against a path that still exists. Leave the scanner's matching, exclusions and nearest-config rule unchanged, and
make no production, config, workflow or `.github/` edits. If the fixture cannot demonstrate the existing rule with
the pinned tools, stop and show the evidence instead of changing what the rule detects to get green.

## How others do it

- [Elm's test library](https://github.com/elm-explorations/test/blob/2.2.1/src/Test.elm) separates `test` for known inputs
  from `fuzz` for a range of values. Write the few input classes here as fixed file contents, not random draws.
  No Elm or tea state changes.
- [Erlang/OTP Common Test](https://www.erlang.org/doc/apps/common_test/write_test_chapter.html) gives a test a private
  directory and pairs test setup with cleanup. There is no supervisor or protocol change here. Use the same pattern
  already used by `scripts/code-graph-tsgo-exit.integration.test.ts`: Node's `mkdtempSync` under `tmpdir()` and Vitest's
  `onTestFinished` registered immediately to remove only that directory. No test fixture framework or dependency.
- Use the compiler's own [`--explainFiles`](https://www.typescriptlang.org/tsconfig/explainFiles.html), not a mock of
  its output. The [TypeScript 7.0.2 implementation](https://github.com/microsoft/typescript-go/blob/2bd066d87f5bafd315be9f40889d0a60b9e58e0b/internal/compiler/program.go#L1846)
  writes the path relative to its current directory, then its indented reasons. Checked the pins in `pnpm-lock.yaml`
  and `package.json`, the installed Vitest 5.1.2 `onTestFinished` declaration, and Node 26.13.0's
  [file-system API](https://nodejs.org/download/release/v26.13.0/docs/api/fs.html). Effect has no role in this test.

## What happened

| Change                                                                                                                                         | Evidence                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [#2567](https://github.com/kamp-us/tea-fabrika/pull/2567), `3cb5b39ce`                                                                         | Introduced the test and the shared `@kalfa/quality/vitest` base. The commit records `TS377148` in `oxlint-plugins` in run `46240641240`: a relative import of the root Vitest config brought quality's sources into someone else's TypeScript program. It moved callers to `vitest.projects.ts`, which did not import quality. At that commit `.github/ci/legs.ts` and `oxlint-plugins/vendored.test.ts` both imported it, so both were real scan witnesses. `@kalfa/quality` as the caller's own dependency was and is allowed. |
| [#2546](https://github.com/kamp-us/tea-fabrika/pull/2546), `71f65fde8`; [#2572](https://github.com/kamp-us/tea-fabrika/pull/2572), `322bdc52d` | #2546 deleted `vitest.shared.ts` and removed it from `ROOT_FILES`; the root's direct source-path import stayed to avoid putting the workspace dependency in Turbo's global hash. #2572 removed some of the `.github/ci` importers, but `proof.ts` and `workflow-lint/merge-line.test.ts` still imported `vitest.projects.ts` immediately before #2614.                                                                                                                                                                           |
| [#2614](https://github.com/kamp-us/tea-fabrika/pull/2614), `df43713a9`; [#2639](https://github.com/kamp-us/tea-fabrika/pull/2639), `20d91b98a` | #2614 removed `vitest.projects.ts` and its remaining consumers, and narrowed `ROOT_FILES` to `vitest.config.ts` without updating the witness assertions. #2639 removed `oxlint-plugins` and its witness assertion. The `.github/ci` assertion is the one left.                                                                                                                                                                                                                                                                   |
| [#2757](https://github.com/kamp-us/tea-fabrika/pull/2757), `571c35476`                                                                         | Changed only the root `package.json` lint commands to run `lint:dead` alone, last. It did not introduce the guard or migrate the Vitest imports, contrary to the ticket's attribution. The first version had witnesses; the current version does not.                                                                                                                                                                                                                                                                            |
| Current main                                                                                                                                   | `vitest.config.ts` still imports `./kalfa/quality/src/vitest/index.ts`. `.github/ci/vitest.config.ts` and `scripts/vitest.config.ts` use the package entry point. Applying the existing import pattern and fixture/quality exclusions with `git grep` to tracked `*.ts` finds no witness. The historic Markdown example is not a `.ts` file; `fixtures/next/p10/vitest.config.ts` is excluded. The lead's isolated Node 26.13.0 baseline on this base confirms one red witness assertion and zero compiler scenarios.            |

The checkout failure is at `scripts/root-reach.integration.test.ts:49`, `expected [] to include '.github/ci'`.
`it.each(FOLDERS)` has no rows, so this failure is not from `tsc` or from parsing its output. The ordinary
`test` script in `scripts/package.json` excludes integration files; PR `check.yaml` runs the plain tasks and `check`,
not `test:integration`. The `integration` leg in `scheduled.yaml` runs the latter, uncached by `turbo.json`.
[Run 46419195672, integration job](https://github.com/kamp-us/tea-fabrika/actions/runs/46419195672/job/141849757823)
shows the one `@tea-fabrika/scripts` failure (12 tests passed) and also lists `@kampus/fabrika#test:integration`
as a separate failed task. Fixing this file does not make that aggregate green.

## Shape

Sketch, local to `scripts/root-reach.integration.test.ts`, not a new API:

```ts
const scanFolders: (root: string) => string[];
const explainFiles: (root: string, folder: string) => SpawnSyncReturns<string>;
const rootReaches: (stdout: string) => string[];

const FOLDERS = scanFolders(root); // root is the real checkout
// Keep the it.each(FOLDERS) checkout law and its assertion of no reaches.
// The replacement scenario calls the same three functions on a directory it owns.
```

Pass `root` into `tsconfigOf` as well. Move the existing scan, compiler call and reason extraction into those local
functions without rewriting their logic. Keep the root compiler executable path absolute from the real checkout;
only its `cwd` changes for the fixture. Do not collapse `ROOT_IMPORT` to match only `ROOT_FILES`, change the globs,
add an AST scan, switch from nearest `tsconfig.json`, or hard-code candidate folders. A clean checkout can have no
candidates; it must not fail for that. The fixture has its own unconditionally registered scenario, not a row of
`it.each(FOLDERS)`.

Generate the following files in a fresh directory outside the checkout:

```text
vitest.config.ts                 initially exports a harmless value
kalfa/quality/src/base.ts        exports one harmless value
matching/tsconfig.json           includes src/index.ts; maps the test package name to base.ts
matching/src/index.ts            imports "../../vitest.config.ts" and "@kalfa/quality/vitest"
nonmatching/tsconfig.json        same options as matching
nonmatching/src/index.ts         imports only "@kalfa/quality/vitest"
```

Use double-quoted static imports in the written files. Interpolate the quoted specifier with `JSON.stringify` when
writing fixture source. A literal `from` plus the relative root specifier in the test source itself would match the
checkout's text scan and create a false witness in `scripts`. The two tsconfigs use `module: "esnext"`,
`moduleResolution: "bundler"`, `allowImportingTsExtensions: true`, `types: []`, and `paths` mapping
`@kalfa/quality/vitest` to `../kalfa/quality/src/base.ts` relative to each config. Use the existing `--noEmit` argument.
The mapping models the allowed package import in isolation; it is not a test of pnpm package resolution. No live
variables, credentials, symlinks, linked dependencies, or network calls in the fixture. No import of the real
root Vitest config by the test or fixture.

Trace one value: `matching/src/index.ts` passes the glob, its two-parent relative import matches `ROOT_IMPORT`, and
the walk finds `matching/tsconfig.json`. The exact discovery result is `["matching"]`. Compile `matching` first with
the harmless root config. The compiler must exit 0 and list `kalfa/quality/src/base.ts` via the package-name import;
`rootReaches` returns `[]`. Replace only the scratch root config with a re-export from
`"./kalfa/quality/src/base.ts"`. The compiler must still exit 0, and the same file entry now has a reason
`Imported via "./kalfa/quality/src/base.ts" from file 'vitest.config.ts'`. The lead observed that line with pinned
`tsc` in an independent isolated probe. Require exactly one reported reach for that file and root reason, not its
allowed package-name reason. This tests both rejection and acceptance without adding a permanent forbidden edge to the
checkout. Assert fixture compiler success separately from the reach assertion so that failed compilation cannot prove a
control case. Don't add a new checkout rule about compiler diagnostics or exit codes in this slice.

## Laws

| Law                                                                                                                          | Lint, type or test                                                                                                                                                         | Inputs                                                                                | Plant that turns it red                                                                                                                                                                                                                                                                        |
| ---------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| The scanner finds the program with a relative root import and not the program with only a package import.                    | Test: file discovery taught by the existing scanner.                                                                                                                       | (a), (b): generated files, exact result.                                              | Restrict the matcher to one `../`, check only the importing file's own directory for a tsconfig, or replace discovery with `[]`: (a) drops out. Remove the match filter: (b) enters the result.                                                                                                |
| The compiler can include a quality source through the package entry point without reporting a reach through the root config. | Integration test: a real compiler includes the foreign path, and the parser does not report it. An import-spelling lint or a type check alone cannot pin both these facts. | (a), (c): the package import and a harmless root config in the same program.          | Treat any reason for `kalfa/quality/src/` as a reach: (c) is reported, even though the root config is harmless.                                                                                                                                                                                |
| A quality source with a reason from the root Vitest config is reported, even if the same file also has an allowed reason.    | Integration test: a real compiler supplies the reasons the checkout law reads.                                                                                             | (a), (d): the same program after the scratch re-export.                               | Return `[]` from the reason parser or remove `vitest.config.ts` from `ROOT_FILES`: (d) disappears. Report every reason for the file: (d) also reports the allowed reason.                                                                                                                      |
| The live checkout must report no root-config reach for each program found.                                                   | Existing integration test unchanged in meaning. Needs real `tsc` on checkout files, not canned stdout.                                                                     | Live files are not generated; (a) to (d) exercise the same code outside the checkout. | In a disposable copy only, add a tiny TS program with a double-quoted relative import of the real root config. Its checkout row must fail with a reason naming that config. The synthetic scenario must continue to pass. Do not add that program to the branch or change any existing config. |

This is a test of compiler behavior, not a new rule about source shape. `no-restricted-imports` can ban an import
spelling but cannot show which source file a particular TypeScript program includes and why. Retaining the existing
law follows [0098](../decisions/0098-each-package-owns-its-own-parts.md); using standard Vitest, Node and compiler
APIs follows [0100](../decisions/0100-skills-say-what-good-looks-like.md). No setting or domain word is added.

## Generators

- (a) Matching importer below its config, with multiple `../` segments. It also imports the allowed package entry.
- (b) Nonmatching importer below its own config, with only the allowed package entry. It passes the same file glob
  and would find a config if the matcher let it through.
- (c) The matching program with a harmless root config and the quality file included via the package entry only.
- (d) The same program and quality file, with a second inclusion reason from the scratch root config.

These are fixed classes written on demand. A random name or import would not add a branch to the changed law. The
scanner's existing exclusions and regex limitations are not redesigned or claimed as newly covered here.

## Files

| File                                     | Change                                                                                                            | Product lines expected                       |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------- |
| `scripts/root-reach.integration.test.ts` | Parameterize existing test-local logic; replace stale witness with the generated discovery and compiler scenario. | 0 (about 45 to 65 test lines added or moved) |

## Size

1. One slice, one test file, about one agent hour. Build and review the draft now; owner read gates readiness and
   landing only. Add the fixture, show green for the file and red for the named breaks in disposable copies, and show
   the live checkout law still catches an actual importing program. Validate locally with only this safe file:
   `pnpm --filter @tea-fabrika/scripts exec vitest run root-reach.integration.test.ts`. Run formatting and lint per
   `AGENTS.md`. Do not use the package-wide integration script as a laptop check: its sibling tests send real signals.
   Verify the checkout scan still has no matches at the pinned base plus this change: the new test source must not
   match its own scanner. Normal draft CI is separate; record the file result separately from any CI aggregate.
   This plan phase ran no tests or installs and did not change CI settings or start a workflow.

## Owner read

Recommend retaining the law with the fixture (high confidence, 95%). The fixture tests the compiler edge that still
exists, without adding that edge to the repo. Removing the guard would be a change in policy, not a fix for the stale
witness. No unresolved design call beyond the requested owner read of that choice. If the owner wants to retire the
rule instead, leave the issue open until that choice is explicit; don't take a test deletion as the default.

## Findings

- [#2389's original scheduled run](https://github.com/kamp-us/tea-fabrika/actions/runs/46132512580) timed out its
  `tests (5)` leg before a report. The [later integration job](https://github.com/kamp-us/tea-fabrika/actions/runs/46419195672/job/141849757823)
  separately failed `next/apps/fabrika/src/instance-one-file.integration.test.ts` (P16, `p33 real isolation`,
  `SchemaError: Expected "stepped"`), and the regular test leg was canceled. The p33 failure was tracked in
  [#2871](https://github.com/kamp-us/tea-fabrika/issues/2871) and fixed by
  [#2875](https://github.com/kamp-us/tea-fabrika/pull/2875).
- [Newer main run 46664696876, integration job](https://github.com/kamp-us/tea-fabrika/actions/runs/46664696876/job/142703484130)
  separately fails P2 in `kalfa/config/src/Package.integration.test.ts:251`: the packed archive has runtime `ajv`,
  but the exact expected dependency set omits it. Tracked in [#3126](https://github.com/kamp-us/tea-fabrika/issues/3126).
  This draft cannot establish that the next full run is green.
- `scripts/root-reach.integration.test.ts` uses a text prefilter, not a complete import graph; its checkout assertion
  reads compiler stdout, not compiler success. The generated fixture proves the narrow rule with a successful compile.
  It cannot show that all import spellings or failed compiler runs are covered.
