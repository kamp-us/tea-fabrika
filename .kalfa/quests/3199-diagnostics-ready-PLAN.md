# Plan: ticket 3199, @kalfa/diagnostics is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3199. Version: today's tooling (`kalfa/`). Decided design: lines 1
to 10 of the readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696); line 11, the
docs, is ticket 3208 (https://github.com/kamp-us/tea-fabrika/pull/3228). Stacked on ticket 3197's branch
(https://github.com/kamp-us/tea-fabrika/pull/3236), read against its plan, `3197-effect-4-2-PLAN.md`. Installed today:
effect 4.1.3, `@rslib/core` 1.0.5, typescript 7.0.2, pnpm 12.16.1. Tried in the worktree and reverted: tsdown 0.23.8
(rolldown 1.3.4, rolldown-plugin-dts 0.30), publint 0.3.25, `@arethetypeswrong/core` 0.18.5. Every claim marked
**tried** below was run, with the output quoted.

This is the first kalfa package moved to tsdown, so the recipe below is what 3200, 3204, 3207 and the rest copy.

```ts
// The whole recipe (tried): kalfa/diagnostics/tsdown.config.ts
// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  entry: ["src/Diagnostic.ts", "src/Diagnostics.ts", "src/Hidden.ts", "src/TestDiagnostics.ts"],
  platform: "neutral",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  deps: {
    neverBundle: true,
    onlyImport: Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
  },
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
```

## The answer

- **tsdown replaces rslib in diagnostics, and the bar's setup holds with two additions.** `platform: 'neutral'`,
  `deps.onlyImport`, the `.d.ts` check, publint and attw at `level: 'error'` and `dts.sourcemap: true` all work, tried.
  Two gaps showed up when tried, each closed by one more built-in option, so still nothing custom:
  - `onlyImport` alone lets a dev dependency through: tsdown copies it into `dist/node_modules/` and exits 0.
    `deps.neverBundle: true` keeps every package import as written, so `onlyImport` sees it and fails.
  - publint and attw both pass a published `exports` that points at `src/*.ts`. `exports: { devExports: true }` makes
    tsdown write both export maps from the entries on every build, and `pnpm pack` runs that build first, so the
    tarball's `exports` names `dist/` only even when a hand edit broke the manifest.
- **One bar claim fails as written:** "the build is the Worker check" holds for imports only. A Node global such as
  `process` or `Buffer` builds clean under `neutral` (tried). Diagnostics uses none today. The builder comments on
  3181 with the outputs below before anyone copies the setup, as the ticket asks.
- **`./TestDiagnostics` ships.** It is a fake (like a `./memory` adapter), not a law suite, and imports only `effect`.
- **Package.test.ts:** D11 goes (it pins the manifest). D10, D12 and D24 stay where they are. D12 skips the manifest's
  new `repository` field, which npm's trusted publishing needs.
- **The publish list is "not `private`".** Every workspace package is private today, so dropping `private: true` puts
  diagnostics in pkg.pr.new's list and the publish job's, with no list to keep. A Changesets note for `0.1.0` goes in
  `.changeset/`; 3198 sets Changesets up around it.

## Doubts first

Each is my call under 80%. The lead can flip one without touching the rest.

1. **No CI step runs the build until 3198 lands (70%).** Nothing in CI builds a kalfa package today (turbo has no
   `build` task, and CI runs `test` and `typecheck`). 3198's pkg.pr.new step runs `pnpm pack` in every pull request,
   and `pnpm pack` runs `prepack`, which is tsdown with all its checks (tried: a failing check makes `pnpm pack` exit
   1). So 3198 is the CI gate, and between the two merges a break shows only on the next local build. The fallback: a
   turbo `build` task, which would also start running the four rslib packages' builds in CI, which is out of scope here.
2. **publint keeps `level: 'error'` as the bar says (70%).** For publint, `level` filters what it reports; it does not
   make a finding fail. A publint error fails the build either way (tsdown's logger sets the exit code). At
   `'error'`, publint's warnings and suggestions are never shown. Dropping `level` would show them without failing.
   The bar's comment says this so the next packages choose knowingly.
3. **D25 from the docs lane stays (75%).** It reads the manifest's `files` to check `docs` ships, which looks like a
   manifest pin under line 8. But line 11 asks for `docs/` in the tarball, and no tsdown check covers a folder outside
   `exports`. It is 3208's law; this plan only keeps it working.

## What I read

- **Ticket, bar and neighbors.** 3199; the bar (3181's answer, lines 1 to 11); the release answer (3180); 3198's
  ticket; 3197's plan (the `peers` catalog, `kalfa/effect-peers/4.2.0` and its LE9 and LE10 checks); the docs lane's
  diff (https://github.com/kamp-us/tea-fabrika/pull/3228).
- **Decisions.** [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md) (a kalfa package holds nothing
  specific to this repo; D12 holds it), [0051](../decisions/0051-every-version-lives-in-the-catalog.md) (every version
  in the catalog), [0098](../decisions/0098-each-package-owns-its-own-parts.md) (each package owns its config),
  [0084](../decisions/0084-diagnostics-is-its-own-package-below-configuration.md). `rg -il` over decisions, glossary,
  patterns and runbooks for "publish", "npm", "tarball", "tsdown", "license" found nothing more that settles this.
- **The package.** `package.json`, `rslib.config.ts`, `tsconfig.json`, `tsconfig.build.json`, all of `src/`.
- **Who else touches this.** Each rslib package has its own `rslib.config.ts` (cli, config, github, markdown, and the
  frozen `packages/fabrika`, `packages/pipeline`); none is shared. Nothing in turbo, oxlint, `boundary-rules.json`,
  `layer-rules.json` or `node-kinds.json` names rslib or `dist/.rsbuild`; only each package's own `files` does. So
  this pull request changes no other package, and each later readiness ticket deletes its own two rslib files.
- **TestDiagnostics' users.** `kalfa/cli/src/Subcommand.test.ts`, `kalfa/config/src/Cli.places.test.ts`, the README
  and its types file. The docs lane writes a reference page and a how-to ("test what was reported") for it.

## How others do it

- **Effect ships its source the same way.** The installed `effect` lists `src/**/*.ts`, `dist/**/*.js`, `.js.map`,
  `.d.ts` and `.d.ts.map` in `files`; `dist/Schema.js.map` has `sources: ["../src/Schema.ts"]` and keeps
  `sourcesContent`. Its manifest has `license: MIT` and a `repository` with `directory`. Our tarball matches that
  shape (below), `sourcesContent` included.
- **tsdown, read in its installed source** (`dist/deps-*.mjs`, `dist/build-*.mjs`):
  - `onlyImport` is checked in `generateBundle` over every output chunk, `.d.ts` chunks included. Under `neutral`,
    `node:*` is not exempt (only `platform: 'node'` exempts built-ins).
  - publint and attw run on a tarball made by the detected package manager: `pnpm pack --config.ignore-scripts=true`.
    So they read what pnpm packs, `publishConfig` and `catalog:` already applied.
  - A failing check goes through `logger.error`, which sets `process.exitCode = 1`.
  - Without `engines.node`, tsdown leaves syntax as written (its `target` falls back to `engines.node`).
- **pkg.pr.new, read in its source (0.0.95):** it takes globs (`./kalfa/*`), skips a package marked `private` ("the
  package is marked private"), and with `--pnpm` runs `pnpm pack`, which runs `prepack`.
- **npm trusted publishing** (https://docs.npmjs.com/trusted-publishers): "your package's `repository.url` field in
  `package.json` must exactly match your GitHub repository." A new trusted-publisher entry must publish within 2 days
  or it expires.
- **Changesets and pnpm** skip private packages when publishing (`pnpm -r publish` publishes the packages whose version
  is not on the registry yet). Changesets versions private packages unless told not to, so 3198 sets
  `privatePackages: { version: false, tag: false }`.
- **demlik**, our base: `@demlik/tea` is published with `license: MIT` and a `repository` with `directory`.

## What the trial proved

Run in the worktree: the recipe above, the manifest below, `pnpm exec tsdown` and `pnpm pack`, then every plant
reverted.

| #   | What was tried                                                                                             | Result                                                                                                                                                                                             |
| --- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | Clean build                                                                                                | exit 0; `✔ [attw] No problems found`, `✔ [publint] No issues found`. 4 `.js`, 4 `.d.ts`, 8 maps.                                                                                                   |
| T2  | `pnpm pack`, tarball read                                                                                  | `dist/` (16 files), `src/Diagnostic.ts`, `src/Diagnostics.ts`, `src/Hidden.ts`, `src/TestDiagnostics.ts`, `package.json`, `README.md`. No test, test-support or types-test file.                   |
| T3  | Each map's `sources`, resolved inside the unpacked tarball                                                 | all 8 are `../src/<Name>.ts`, and each file exists.                                                                                                                                                |
| T4  | Packed `exports`                                                                                           | `./Diagnostic` to `./TestDiagnostics` and `./package.json`, each at `./dist/<Name>.js`. No `src`.                                                                                                  |
| T5  | `peerDependencies.effect: "catalog:peers"` with a stand-in `peers` catalog (`^4.1.0`)                      | packed as `"effect": "^4.1.0"`.                                                                                                                                                                    |
| T6  | Plant: `import { readFileSync } from "node:fs"` in `Hidden.ts`                                             | exit 1: `node:fs is imported in Hidden.d.ts but is not included in deps.onlyImport option.` and the same for `Hidden.js`.                                                                          |
| T7  | Plant: `import type { TestContext } from "vitest"` exported from `Hidden.ts`, **without** `neverBundle`    | **exit 0.** `Detected dependencies in bundle: tinybench, vitest`; `dist/node_modules/.pnpm/vitest@5.1.2.../config.d.*.d.ts` written into the package.                                              |
| T8  | T7 with `neverBundle: true`                                                                                | exit 1: `vitest is imported in Hidden.d.ts but is not included in deps.onlyImport option.`                                                                                                         |
| T9  | Plant: value import of `@effect/platform-node` (a dev dependency), with `neverBundle: true`                | exit 1: `@effect/platform-node is imported in Hidden.d.ts` and `in Hidden.js`. Without it, the package was copied in and only its own `node:*` imports failed.                                     |
| T10 | Plant: `export const bytes = (x: Buffer): Buffer => x` and `process.env["X"]`                              | **exit 0.** `dist/Hidden.d.ts`: `export declare const bytes: (x: Buffer) => Buffer;`.                                                                                                              |
| T11 | Plant: a published `types` path to a missing file                                                          | exit 1: `[publint] pkg.exports["./Hidden"].types is ./dist/Nope.d.ts but the file does not exist.`                                                                                                 |
| T12 | Plant: `default` before `types`                                                                            | exit 1: `[publint] pkg.exports["./Hidden"].types should be the first in the object`.                                                                                                               |
| T13 | Plant: drop `dist` from `files`                                                                            | exit 1: publint names all 8 missing files; attw reports problems.                                                                                                                                  |
| T14 | Plant: no `publishConfig`, so published `exports` point at `src/*.ts`; and one export at `./src/Hidden.ts` | **exit 0 both.** publint and attw pass.                                                                                                                                                            |
| T15 | T14's second plant, with `exports: { devExports: true }`, then `pnpm pack`                                 | packed `"./Hidden": "./dist/Hidden.js"`; the worktree's `package.json` rewritten to match.                                                                                                         |
| T16 | `exports: { devExports: true }` on the hand-written manifest                                               | `exports` (to `src/`) unchanged; `publishConfig.exports` rewritten as strings, `./dist/<Name>.js`, the `types` found beside each file (attw passes). `publishConfig.access` and `repository` kept. |
| T17 | Plant in `Hidden.ts`, then `pnpm pack`                                                                     | `pnpm pack` exit 1, from `. prepack:  ERROR  Error: Build failed`.                                                                                                                                 |
| T18 | `tsc --noEmit -p .` with `tsdown.config.ts` in `include`; oxlint; oxfmt                                    | all clean, once the JSON import is typed through `manifest` (a bare `pkg.dependencies` is TS2551).                                                                                                 |
| T19 | Package tests on the new manifest                                                                          | 42 pass; only D11 fails, as planned.                                                                                                                                                               |

Every build printed `WARN The tsgo generator on TypeScript 7.0 is deprecated and will be removed in the next minor.
Upgrade to TypeScript 7.1 or later.` The build still passes (`failOnWarn` is off by default); see Findings 2.

### The bar, line by line, for this package

| Line                        | Met by                                                                                                              |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1, effect peer              | `peerDependencies.effect: "catalog:peers"` (waits on 3197's catalog); 3197's low-end run already lists diagnostics. |
| 2, test libraries           | No shipped entry imports vitest or `@effect/vitest` (T8 would fail the build if one did).                           |
| 3, source ships             | `files` below; T2, T3, T4.                                                                                          |
| 4, tsdown                   | The recipe; T1 to T16. No knip, no custom dist check.                                                               |
| 5, runtime                  | `platform: 'neutral'` for every entry; no `platform: 'node'` block needed; `engines.node` goes. T10 is the gap.     |
| 6, `/test` entries          | None. `./TestDiagnostics` is a fake and ships (below).                                                              |
| 7, pnpm only                | Diagnostics has no guard; `prepack` is `tsdown`.                                                                    |
| 8, manifest tests go        | D11 deleted.                                                                                                        |
| 9, no pack-and-install test | None here; none added.                                                                                              |
| 10, pkg.pr.new              | Dropping `private: true` puts it in `./kalfa/*`'s list (pkg.pr.new skips private packages); 3198 adds the step.     |

## The shape

### `kalfa/diagnostics/package.json`

```jsonc
// Sketch of the result; key order as today. tsdown writes both export maps (T16).
{
  "name": "@kalfa/diagnostics",
  "version": "0.0.0",
  "type": "module",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/diagnostics",
  },
  "scripts": {
    "build": "tsdown",
    "prepack": "tsdown",
    "test": "vitest run --exclude '**/*.{integration,visual,repo}.test.*'",
    "typecheck": "tsc --noEmit -p .",
  },
  "devDependencies": {
    "@arethetypeswrong/core": "catalog:",
    "@effect/platform-node": "catalog:",
    "@effect/vitest": "catalog:",
    "@kalfa/quality": "workspace:*",
    "@types/node": "catalog:",
    "effect": "catalog:",
    "publint": "catalog:",
    "tsdown": "catalog:",
    "typescript": "catalog:",
    "vitest": "catalog:",
  },
  "files": ["dist", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"],
  "exports": {
    "./Diagnostic": "./src/Diagnostic.ts",
    "./Diagnostics": "./src/Diagnostics.ts",
    "./Hidden": "./src/Hidden.ts",
    "./TestDiagnostics": "./src/TestDiagnostics.ts",
    "./package.json": "./package.json",
  },
  "publishConfig": {
    "exports": {
      "./Diagnostic": "./dist/Diagnostic.js",
      "./Diagnostics": "./dist/Diagnostics.js",
      "./Hidden": "./dist/Hidden.js",
      "./TestDiagnostics": "./dist/TestDiagnostics.js",
      "./package.json": "./package.json",
    },
    "access": "public",
  },
  "peerDependencies": {
    "effect": "catalog:peers",
  },
}
```

- **Gone:** `private`, `engines`, `@rslib/core`, `"!dist/.rsbuild"`, and the `{ types, default }` objects (tsdown
  writes plain strings; the `.d.ts` beside each `.js` is found, T16).
- **`publishConfig.access: "public"`**: a scoped package publishes as restricted unless told otherwise, so the owner's
  hand publish and the CI publish both need it. tsdown keeps it (T16).
- **`repository`**: npm's trusted publishing refuses a package whose `repository.url` does not match the repo. Added
  now, since every readiness ticket copies this manifest, and 3198's first CI publish would otherwise fail.
- **`license`**: not added. The repo has no license. This is the owner's call (Open questions).
- **The order of `files`**: with 3228 it becomes `["dist", "docs", "src", "!src/**/*.test.ts",
  "!src/**/*.test-support.ts"]`.
- The packed manifest keeps `devDependencies` (with `@kalfa/quality: 0.0.0`) and `scripts`. A user's install never
  reads them; Findings 4.

### Files that go and come

- Delete `kalfa/diagnostics/rslib.config.ts` and `kalfa/diagnostics/tsconfig.build.json` (rslib was its only reader).
- Add `kalfa/diagnostics/tsdown.config.ts`, the recipe. `tsconfig.json`'s `include` gains `"tsdown.config.ts"`, so the
  package's `typecheck` covers it (rslib's config was never type-checked).
- The entry list is written out, not globbed: it is the package's public face, the same four names as `exports`, and
  `devExports` derives `exports` from it.

### The catalog (`pnpm-workspace.yaml`)

```yaml
catalog:
  # The library build for published kalfa packages (readiness bar, line 4): tsdown, with publint and attw run on the
  # tarball pnpm packs. Held exact: 0.x, and a minor can change what the checks pass. tsdown 0.24 drops TypeScript 7.0
  # (its build warns now): bump typescript to 7.1 before it.
  "@arethetypeswrong/core": 0.18.5
  publint: 0.3.25
  tsdown: 0.23.8
```

`@rslib/core` stays: four kalfa packages and two frozen ones still build with it. When the last kalfa package moves,
it moves to `catalogs.old` (Findings 3). `pnpm add` warned "Agent skills awaiting approval: tsdown" (pnpm 12 offers the
skill tsdown ships); the builder leaves it unapproved, since a skill is a person's choice. The install adds a second
rolldown (1.3.4, tsdown's) beside the catalog's 1.2.13 for `next/`'s compile step; nothing shares them.

### What waits on 3197

The branch is stacked on 3197, so its code lands first. Two steps need it on the base:

- `peerDependencies.effect: "catalog:peers"`. Until the `peers` catalog exists, pnpm cannot resolve it.
- 3197's LE9 (`PeerNotRunAtLowEnd`): once the peer is `catalog:peers`, the check requires diagnostics in
  `kalfa/effect-peers/4.2.0`'s list. 3197 already lists it, so LE9 turns green and nothing changes there. LE10 also
  holds, since every effect spec stays a `catalog:` form.

If the builder starts before 3197's code is on the branch, slices 1 and 2 go first and slice 3 waits.

### `./TestDiagnostics` ships

Line 6 holds back law suites (codehost's, ledger's), so that a law change is never a breaking release, and it names
the `./memory` adapters as the fakes callers use. `TestDiagnostics` is that kind of fake: a Layer that collects
reports, like Effect's own `TestConsole`. It imports only `effect` (no vitest, so line 2 is met), builds under
`neutral`, and a caller's own tests need it to provide `Diagnostics`. Two repo packages' tests use it, and the docs
lane documents it. Its name stays: renaming it to `/test` would break those users and the docs for no gain. 85%.

### Package.test.ts

| Law                                                                                         | Fate             | Why                                                                                                                      |
| ------------------------------------------------------------------------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| D10 (TestDiagnostics exports three names; Hidden exports two)                               | Stays, unchanged | It pins the public API, not the manifest. No tsdown check sees a new export.                                             |
| D11 (no repo package, no dependencies, one peer, the export lists, publishConfig's objects) | **Deleted**      | Line 8's "dependency-list test"; tsdown's checks cover the publish shape. It also fails on the new string exports (T19). |
| D12 (no file names this repo)                                                               | Stays, narrowed  | 0047's rule, not a manifest pin. It now reads `package.json` without its `repository` field, which must name this repo.  |
| D24 (README shows each place; blocks compile; carried shape)                                | Stays, unchanged | README content, not the manifest.                                                                                        |
| D25 (from 3228, if it landed)                                                               | Stays            | See doubt 3.                                                                                                             |

D12's change, as a sketch:

```ts
// Sketch: D12 reads each file's text, but the manifest's `repository`, which names where the source lives by design:
// npm's trusted publishing refuses a package whose repository.url is not this repo. Every other field is checked.
const textOf = (file: string, text: string): string =>
  file === "package.json" ? JSON.stringify({ ...JSON.parse(text), repository: undefined }) : text;
```

The header comment of `Package.test.ts` drops "what its manifest says" and the `QUALITY`, `devOnly` and `Manifest`
helpers go with D11, unless D25 is on the base, which still needs `manifest` (below).

### The Changesets note

`.changeset/kalfa-diagnostics-first-release.md`, in Changesets' own format:

```md
---
"@kalfa/diagnostics": minor
---

First release: a diagnostic's shape, the service a package reports it to, a hidden cause, and a test layer.
```

There is no `.changeset/config.json` yet, so nothing reads it until 3198 runs `changeset init` around it. `minor` on
`0.0.0` gives `0.1.0`. The version stays `0.0.0` here. No lint reads `.changeset/`: `lint:records` reads only the
`kalfa.toml` record folders, and oxfmt formats no Markdown.

### README

The ticket asks that the README name the entry points meant for outside use. The docs lane's README already has that
table, with all four, so the two lanes write the same table:

```md
## Entry points

Each module is its own entry point. Import it whole, as a namespace.

| Import                               | What it holds                                                                  |
| ------------------------------------ | ------------------------------------------------------------------------------ |
| `@kalfa/diagnostics/Diagnostic`      | What a diagnostic is: codes, places, a reported diagnostic and a carried one.  |
| `@kalfa/diagnostics/Diagnostics`     | The `Diagnostics` service a package reports to, and `report`.                  |
| `@kalfa/diagnostics/Hidden`          | `Hidden.Cause`, an error's cause that no codec writes out, and its fixed text. |
| `@kalfa/diagnostics/TestDiagnostics` | A test layer that collects every report, and the read of what it collected.    |
```

The docs lane's README says "The package runs on Node 26 or later." That stops being true here: the build is
`neutral` and `engines.node` goes. It becomes: "It imports only `effect`, never a Node module, and its build checks
that, so it is not tied to Node."

### Merging with the docs lane (3228), whichever lands first

| File                                     | 3228 does                                                       | This does                                         | When the second one rebases                                                                                                             |
| ---------------------------------------- | --------------------------------------------------------------- | ------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json` `files`                   | adds `"docs"` after `"!dist/.rsbuild"`                          | removes `"!dist/.rsbuild"`, adds the `src` lines  | One conflict in one hunk. Result: `["dist", "docs", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"]`.                          |
| `Package.test.ts`, header and `Manifest` | adds `files` to `Manifest`; D25 reads `(yield* manifest).files` | deletes D11 with `Manifest`, `devOnly`, `QUALITY` | Keep `Manifest = Schema.Struct({ files: Schema.Array(Schema.String) })` and `manifest` for D25 alone; delete the rest.                  |
| `Package.test.ts`, D12                   | untouched                                                       | narrows D12                                       | No conflict.                                                                                                                            |
| README                                   | rewrites it whole, with the table                               | adds the same table; fixes no Node line           | If 3228 is first: take its README and change only the Node line. If this is first: 3228 takes its own README and changes the Node line. |
| `README.types.test.ts`                   | renamed `docs.types.test.ts`                                    | untouched                                         | No conflict; both names match `!src/**/*.test.ts`.                                                                                      |

## One value traced through

1. A builder adds `export const env = () => process.env["X"]` to `Hidden.ts`. `tsc` passes (`@types/node` is in the
   base tsconfig). tsdown builds it under `neutral`: no import, so `onlyImport` passes. This is T10: the gap.
2. A builder instead adds `import { NodeServices } from "@effect/platform-node"`. `neverBundle: true` keeps it as an
   import in `dist/Hidden.js` and `dist/Hidden.d.ts`. `onlyImport` is `["effect"]` (read from the manifest), so the
   build fails naming both files (T9). `pnpm pack` runs it as `prepack` and exits 1 (T17), and so does pkg.pr.new
   once 3198 adds it.
3. Without the plant, the build passes. tsdown rewrites `publishConfig.exports` from the four entries, packs with
   `pnpm pack --config.ignore-scripts=true`, and hands the tarball to publint and attw: both clean.
4. The owner's `pnpm publish` runs `prepack` again, then packs: `exports` at `dist/`, `effect` at `^4.2.0`, `src/`
   without tests, and maps that point into it.

## Laws

The publish shape is held by the build, not by tests: the bar deletes manifest tests (line 8) and pack-and-install
tests (line 9). Its checks are proven by the plants in the trial table, run again by the builder as pull-request
evidence. No law takes generated inputs: each reads the package's own files at head, and no generated value says
what a package ships.

| Law | Kind                | What it says                                                                    | Plant that turns it red                                                                                                                                                    |
| --- | ------------------- | ------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | build (`pnpm pack`) | A built `.js` or `.d.ts` imports only the package's own dependencies and peers. | Import `node:fs` (T6), or a dev dependency as a type (T8) or a value (T9), from an entry.                                                                                  |
| B2  | build               | Published `exports` point at files that exist, `types` first.                   | Point a published `types` at a missing file (T11); put `default` first (T12); drop `dist` from `files` (T13).                                                              |
| B3  | build               | Published `exports` point at `dist/` only.                                      | Point one `publishConfig.exports` entry at `./src/Hidden.ts`: `devExports` rewrites it (T15). Planting this needs `devExports` off, and then T14 shows nothing catches it. |
| B4  | build               | Every entry has types attw can resolve.                                         | Point `types` at a missing file (T11).                                                                                                                                     |
| D10 | test                | Unchanged.                                                                      | As today.                                                                                                                                                                  |
| D12 | test                | No file of the package names this repo, the manifest's `repository` aside.      | Put the repo's name in `description`; or skip all of `package.json` in place of `repository`, and the `description` plant passes.                                          |
| D24 | test                | Unchanged.                                                                      | As today.                                                                                                                                                                  |
| T   | type                | `tsdown.config.ts` type-checks under the package's own `tsc`.                   | Read `pkg.dependencies` straight from the JSON import: TS2551 (T18).                                                                                                       |

No law covers "src ships without its tests": it is held by `files` alone, as the bar's "no custom dist check" accepts.
The pull request shows the tarball listing (T2) as its evidence.

## Files

| File                                                       | Change                                                  | Product lines expected             |
| ---------------------------------------------------------- | ------------------------------------------------------- | ---------------------------------- |
| `kalfa/diagnostics/tsdown.config.ts`                       | New, the recipe                                         | about 20                           |
| `kalfa/diagnostics/package.json`                           | As sketched; written partly by tsdown                   | 0 (config, about 25 lines changed) |
| `kalfa/diagnostics/tsconfig.json`                          | `include` gains `tsdown.config.ts`                      | 0 (1 line)                         |
| `kalfa/diagnostics/rslib.config.ts`, `tsconfig.build.json` | Deleted                                                 | 0                                  |
| `kalfa/diagnostics/src/Package.test.ts`                    | D11 and its helpers deleted; D12 narrowed               | 0 (about 60 lines out, 5 in)       |
| `kalfa/diagnostics/README.md`                              | Entry points table (or, after 3228, the Node line only) | 0                                  |
| `pnpm-workspace.yaml`                                      | Three catalog lines and their comment                   | 0                                  |
| `pnpm-lock.yaml`                                           | From `pnpm install`                                     | 0                                  |
| `.changeset/kalfa-diagnostics-first-release.md`            | New                                                     | 0                                  |
| `kalfa/GLOSSARY.md`                                        | "Published package"                                     | 0                                  |

## Size

1. **The build swap (about 1.5 agent hours).** Catalog lines, `pnpm install`, `tsdown.config.ts`, the manifest
   (`private`, `engines`, rslib out; `files`, `repository`, `access`, scripts in), delete the two rslib files, the
   `tsconfig` include. D11 out, D12 narrowed. Run `pnpm build`, `pnpm pack`, and T6 to T15's plants again for the
   evidence. Lands whole: the package builds and tests green with the effect peer still `catalog:`.
2. **Release notes (about 0.5 agent hours).** The Changesets note, the README entry points (or the Node line), the
   glossary word. Lands whole.
3. **The peer switch (about 0.25 agent hours), waits on 3197's code.** `effect: "catalog:peers"`, `pnpm install`,
   pack again and read the peer (`^4.2.0`); 3197's low-end check green.
4. **Before the pull request opens.** Comment on 3181 with T7, T10, T14 and the publint note (doubt 2), as the ticket
   asks. The pull request body ends with the owner's two first-release steps below.

The pull request ends with:

> **Owner's first release of `@kalfa/diagnostics`**
>
> 1. Hand publish, once 3198 has merged and its version pull request has made `0.1.0`: from a clean checkout of
>    that main commit, `pnpm install --frozen-lockfile`, then in `kalfa/diagnostics` run `pnpm publish` (npm login
>    with 2FA; `access` is in the manifest).
> 2. Within the same days, on npmjs.com, add the trusted publisher for `@kalfa/diagnostics`: this repository and
>    3198's publish workflow file. A new entry expires if it has not published within 2 days. Until it is set, a CI
>    publish of this package fails with 403 and uses no version.

### Handoff for 3198

- **The list is "not `private`".** Diagnostics is the only kalfa package without `private: true`. pkg.pr.new:
  `pnpm exec pkg-pr-new publish --pnpm './kalfa/*'` skips private ones. Publish: `pnpm -r publish` skips private
  packages and versions already on npm, which may replace demlik's `publish-pending.mjs` (3198's own verdict).
  Changesets: set `privatePackages: { version: false, tag: false }`, or it versions every private package too.
- **The CI gate is pkg.pr.new.** Its `pnpm pack` runs `prepack` (tsdown and all its checks) for every listed package
  on every pull request (doubt 1).
- **This note is waiting** in `.changeset/` for `changeset init`.

## Words

For `kalfa/GLOSSARY.md`:

- **Published package:** a kalfa package without `private: true` in its manifest. The release tools find it by that
  alone: pkg.pr.new, the publish job and Changesets. _Avoid_: public package, released package, listed package.

## What this cannot tell us

- The trial ran on effect 4.1.3; the `peers` switch is proven only with a stand-in catalog (T5). 3197's code proves
  4.2.0.
- No outside install was run (the bar's line 9 says none). attw resolves types; it does not run the code. A
  first-user smoke test on a Worker comes only if a neutral build lets something through, and T10 shows a Node global
  can.
- Whether npm's trusted-publishing check reads `repository.directory` too is not in its docs; `url` is.
- tsdown's internal pack used `pnpm pack` because it detected pnpm from the workspace; a machine without pnpm on its
  path would fall back to `npm pack`, which ignores `catalog:` and `publishConfig`. CI always has pnpm.

## Open questions

Only the owner can answer this one; the rest are my calls above.

1. Which license for published kalfa packages? Repo has none; npm package without one = no reuse rights. Lean: MIT, as
   demlik. Needed before the hand publish, not before merge.

## Findings

1. **The bar's "the build is the Worker check" misses Node globals.** T10: `process.env` and `Buffer` in a public
   signature build clean under `neutral` with `onlyImport`, since neither is imported. The base tsconfig loads
   `@types/node` for every package, so `tsc` passes too. A small fix would be oxlint's `no-restricted-globals` on
   published packages' non-test sources. Its own ticket; diagnostics uses no Node global today.
2. **typescript 7.0.2 is on its way out for tsdown.** Every build warns that tsdown's next minor drops TypeScript 7.0.
   The catalog holds tsdown exact, so nothing breaks until someone bumps it; the comment above the catalog lines says
   so.
3. **`@rslib/core` outlives kalfa's use of it.** After the last readiness ticket, only the frozen `packages/fabrika` and
   `packages/pipeline` build with it, so it belongs in `catalogs.old` then. A line in the last readiness ticket.
4. **The packed manifest keeps `devDependencies`, naming the unpublished `@kalfa/quality@0.0.0`.** Installs never read
   it and publint passes. Harmless; noted so nobody is surprised by it on npm.
5. **The repo has no license file.** Beyond npm, the public repo's code carries no reuse grant (open question 1).
