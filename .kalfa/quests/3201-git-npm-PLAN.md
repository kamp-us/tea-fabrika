# Plan: ticket 3201, @kalfa/git is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3201. Version: today's tooling (`kalfa/`). Decided design: lines 1
to 10 of the readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696). The pattern is
ticket 3199 (`.kalfa/quests/3199-diagnostics-ready-PLAN.md`, https://github.com/kamp-us/tea-fabrika/pull/3240): this
plan copies its recipe and changes only where git differs. Stacked on 3199's branch, which is stacked on 3197 (effect
4.2). Installed on the base: effect 4.2.0, tsdown 0.23.8 (rolldown 1.3.4, rolldown-plugin-dts 0.30.4), publint 0.3.25,
`@arethetypeswrong/core` 0.18.5, typescript 7.0.2, `@demlik/code-graph` 0.15.0, all from the catalog.

Every claim marked **tried** was run on a copy of `kalfa/git` in a scratch folder outside the repo (the worktree is
untouched), with tsdown from the worktree. publint and attw did not run there: they pack with pnpm, which needs the
workspace. The builder runs them for real.

```ts
// The recipe for git (tried, publint and attw aside): kalfa/git/tsdown.config.ts
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The public face. Each key is an export name, so `memory` and `process` keep their names though their files are
  // MemoryRepository.ts and ProcessRepository.ts; `devExports` writes both export maps from these keys.
  entry: {
    CommitId: "src/CommitId.ts",
    Ref: "src/Ref.ts",
    Commit: "src/Commit.ts",
    Tree: "src/Tree.ts",
    Diff: "src/Diff.ts",
    Settings: "src/Settings.ts",
    Repository: "src/Repository.ts",
    MergeCommit: "src/MergeCommit.ts",
    CommitEdit: "src/CommitEdit.ts",
    Remote: "src/Remote.ts",
    Credentials: "src/Credentials.ts",
    memory: "src/MemoryRepository.ts",
    process: "src/ProcessRepository.ts",
  },
  // `process` too: it reaches git through Effect's `ChildProcessSpawner` and `FileSystem` services, never a Node module.
  platform: "neutral",
  // The type build reads the shipped source only. Without it, tsgo emits types for every test file, and a test file's
  // type that cannot be named fails the publish build.
  tsconfig: "tsconfig.build.json",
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

- **No `platform: 'node'` block. Every entry, `./process` included, builds under `neutral` (tried).** The ticket
  expected `./process` to need Node. It does not: `ProcessRepository.ts` and every `internal/` file it reaches import
  only `effect`, `effect/FileSystem` and `effect/process`, and use no Node global (`TextEncoder` and `TextDecoder` are
  web globals). Its own header says it: "No file of this package imports a Node module, this one included. The app
  provides the Node spawner and the file system at the top." The bar's line 5 gives a node block only to "an entry
  that truly needs Node", so none is added. Planting `import { spawn } from "node:child_process"` in it fails the
  build (tried).
- **Three ways git differs from diagnostics, each closed by a built-in option or a rename, so still nothing custom:**
  1. **Export names that are not file names.** An entry array makes `devExports` write `./MemoryRepository` and
     `./ProcessRepository`, and drops `./memory` and `./process` (tried). The object form of `entry` keeps the names
     (tried: `./memory` is `./dist/memory.js`, its maps point at `../src/MemoryRepository.ts`).
  2. **The type build reads every test file.** tsdown's type step runs `tsgo -p tsconfig.json`, which takes all 115
     files, and two test-support files fail declaration emit: `ProcessFetch.test-support.ts(221,14)` and
     `ProcessRepository.test-support.ts(43,14)`, `TS4023 ... using name 'StandIn' ... but cannot be named` (tried).
     `tsc --noEmit` never sees this, so typecheck is green today. A `tsconfig.build.json` that leaves out test files
     fixes it (tried). Doubt 1.
  3. **The test entries are law suites.** `./test` and `./test/History` leave `exports` (bar line 6). Then
     `lint:dead` (code-graph) reports `only-called-from-tests src/RepositoryTest.ts:suite` (tried). Renaming the two
     files to `RepositoryTest.test-support.ts` and `HistoryTest.test-support.ts` clears it (tried: 0 unreachable), and
     the `files` and tsconfig globs then leave them out with no names listed.
- **The optional peers `vitest` and `@effect/vitest` go** (bar line 2: they serve `/test` entries only). With them
  gone, a shipped entry that imports the law suite fails the build (tried: `export { settings } from
  "./RepositoryTest.ts"` in `Remote.ts` gives `@effect/vitest is imported in Fetch.answers.test-support.js but is not
  included in deps.onlyImport`).
- **codehost keeps every entry it imports.** Outside the package, `@kalfa/git` is imported as `/CommitId`, `/Ref`,
  `/Repository`, `/Tree`, `/CommitEdit` (codehost and ci) and `/Settings` (a codehost test). No one outside imports
  `/test`, `/test/History`, `/memory` or `/process` (searched the whole repo). So 3204 loses nothing.
- **`license: "MIT"`** goes in the manifest (the chief of staff's call, on the brief). A `LICENSE` file needs a
  copyright holder: the one question below.

## Doubts first

1. **`tsconfig.build.json` over a one-word test fix (75%).** The other way: `export interface StandIn` in
   `StandIn.test-support.ts` makes the plain recipe build (tried), with no new file. I lean to the build tsconfig:
   the type build then reads what ships and nothing else; a test-only type change can never fail the publish; the
   type step reads 30 files, not 115. The cost: one file of 5 lines, and the recipe gains one line that 3200, 3204 and
   3207 will likely need too. Build time is the same either way (0.31 s against 0.37 s, tried). The lead can flip it:
   delete the file and the `tsconfig` line, add the `export`.
2. **K4 stays (70%).** It pins what `RepositoryTest` and `HistoryTest` export. With `/test` gone they are not a public
   face, so K4 guards less. Kept because it is not a manifest pin, costs nothing, and keeps the suite small for the
   day an outside adapter needs it. Deleting it is the other fair call.
3. **No CI step runs the build until 3198 lands (70%).** Same as 3199's doubt 1, unchanged.

## What I read

- **Ticket, comments, bar.** 3201 and its two comments (the docs note from
  https://github.com/kamp-us/tea-fabrika/pull/3248: keep `docs` in `files`, fix the README's TypeScript-source line);
  the bar's lines 1 to 10; 3198's comments (license lean).
- **The pattern.** 3199's plan, PR 3240's body, its four review comments (finding 2: a shipped entry importing a
  test-support file packs clean; noted on the bar), and in the worktree `kalfa/diagnostics/{tsdown.config.ts,
  package.json, README.md}`, `.changeset/kalfa-diagnostics-first-release.md`, `kalfa/GLOSSARY.md` ("Published
  package").
- **The package.** `package.json`, `tsconfig.json`, `vitest.config.ts`, `README.md`, `docs/` (26 pages), every
  non-test file in `src/` and `src/internal/` for its imports and Node globals, `RepositoryTest.ts`, `HistoryTest.ts`,
  `Package.test.ts` (K1 to K7). git has no `rslib.config.ts` and no build today.
- **Who imports it.** `kalfa/codehost` (src and docs), `kalfa/ci`, `kalfa/effect-peers/4.2.0` (runs git's unit tests at
  effect 4.2.0; LE9 already lists git, so moving the peer to `catalog:peers` keeps it green).
- **Repo rules.** `layer-rules.json` (`kalfa-git` imports `[]`), `node-kinds.json` (`\.test-support\.tsx?$` is
  test support), `lint:dead`'s code-graph help text (`only-called-from-tests` is a finding).
- **Decisions.** [1712](../decisions/1712-kalfa-is-small-libraries-usable-alone.md) (K2 holds it),
  [1715](../decisions/1715-each-adapter-is-an-entry-point.md) (adapters are entry points named for what they adapt
  to: `memory`, `process`), [2563](../decisions/2563-each-package-owns-its-own-parts.md) (config in the package). `rg
  -il` for "test-support", "tsconfig.build", "law suite", "tsdown", "only-called-from-tests" over decisions, glossary,
  patterns, runbooks: nothing settles these calls beyond the above.
- **tsdown and rolldown-plugin-dts source.** The tsgo generator spawns `tsgo -p <tsconfig>` (`rolldown-plugin-dts`
  `dist/index.mjs`, `runTsgo`); tsdown's top-level `tsconfig` option picks the file.

## How others do it

- **Effect** keeps a source-only tsconfig for its build beside one for its tests, in its own repository (from memory;
  the installed tarball holds no tsconfig, so not read here). Its `files` ships `src/**/*.ts` and `dist/`; maps carry
  `sourcesContent` (3199's reading).
- **Export names that differ from file names:** tsdown's object form of `entry` takes the key as the output name, and
  `devExports` takes it as the export name (tried, G4). No helper needed.
- **A law suite out of the published face:** the bar's line 6 (codehost and ledger keep theirs out until an outside
  adapter needs them). Erlang/OTP keeps its test framework (`common_test`) as its own application, apart from the
  libraries it tests: the same split, kept by packaging.
- **demlik** publishes `@demlik/tea` with `license: MIT` and a `LICENSE` file naming its holder.

## What the trial proved

| #   | What was tried                                                                               | Result                                                                                                                                                                                       |
| --- | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| G1  | The recipe with an entry array, no build tsconfig                                            | exit 1: `TS4023` in `ProcessFetch.test-support.ts` and `ProcessRepository.test-support.ts` (`StandIn` cannot be named).                                                                      |
| G2  | G1 with `tsconfig: "tsconfig.build.json"` (tests left out)                                   | exit 0, 70 files: 13 `.js`, 13 `.d.ts`, their maps, and `dist/internal/*.js` with maps (`lookup.d.ts` too, which `CommitEdit.d.ts` names).                                                   |
| G3  | G2's written manifest                                                                        | `exports` became `./MemoryRepository` and `./ProcessRepository`: `./memory` and `./process` lost.                                                                                            |
| G4  | G2 with the object `entry`                                                                   | exit 0; `exports` and `publishConfig.exports` have `./memory` (`./dist/memory.js`) and `./process` (`./dist/process.js`), sorted, plus `./package.json`.                                     |
| G5  | `dist/process.js` and `dist/process.d.ts` imports                                            | `.js`: `./Commit.js` and the other own files, `effect`, `effect/FileSystem`, `effect/process`. `.d.ts`: `./Repository.js`, `./Settings.js`, `effect`, `effect/FileSystem`, `effect/process`. |
| G6  | `dist/process.js.map` and `.d.ts.map` `sources`                                              | `["../src/ProcessRepository.ts"]` each.                                                                                                                                                      |
| G7  | Plant: `import { spawn } from "node:child_process"` exported from `ProcessRepository.ts`     | exit 1: `node:child_process is imported in process.d.ts but is not included in deps.onlyImport option.` and the same for `process.js`.                                                       |
| G8  | Plant: `export { settings } from "./RepositoryTest.ts"` in `Remote.ts`, peers without vitest | exit 1: `@effect/vitest is imported in Fetch.answers.test-support.js but is not included in deps.onlyImport` (and more files).                                                               |
| G9  | code-graph `--unreachable` on `kalfa/git`, today                                             | 0 unreachable.                                                                                                                                                                               |
| G10 | G9 with `./test` and `./test/History` out of `exports`                                       | 1: `only-called-from-tests src/RepositoryTest.ts:suite`.                                                                                                                                     |
| G11 | G10 with the two files renamed `*.test-support.ts` and 32 files' imports changed             | 0 unreachable; `test-support-surface` 161 to 162.                                                                                                                                            |
| G12 | The plain recipe (no build tsconfig) with `export interface StandIn`                         | exit 0, no test file in `dist/`. Doubt 1's other way.                                                                                                                                        |

Every build printed tsdown's `tsgo generator on TypeScript 7.0 is deprecated` warning, as in 3199.

### The bar, line by line, for this package

| Line                        | Met by                                                                                                                                                                   |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 1, effect peer              | `peerDependencies.effect: "catalog:peers"` (`^4.2.0`); `kalfa/effect-peers/4.2.0` already runs git's tests.                                                              |
| 2, test libraries           | `vitest` and `@effect/vitest` leave `peerDependencies` and `peerDependenciesMeta`; they stay dev dependencies. G8 shows the build fails if a shipped entry imports them. |
| 3, source ships             | `files` below; the builder's tarball listing and map check, as 3199's T2 and T3.                                                                                         |
| 4, tsdown                   | The recipe; no knip, no custom dist check. Adds `tsconfig` (doubt 1) and object `entry` (G4), both built-in options.                                                     |
| 5, runtime                  | `platform: 'neutral'` for all 13 entries, `./process` included (G2, G7). `engines.node` goes.                                                                            |
| 6, `/test` entries          | `./test` and `./test/History` leave `exports`; their files become test support.                                                                                          |
| 7, pnpm only                | No guard; `prepack` is `tsdown`.                                                                                                                                         |
| 8, manifest tests go        | K1 deleted.                                                                                                                                                              |
| 9, no pack-and-install test | None.                                                                                                                                                                    |
| 10, pkg.pr.new              | `private: true` goes, so it is a published package (`kalfa/GLOSSARY.md`).                                                                                                |

## The shape

### `kalfa/git/package.json`

```jsonc
// Sketch of the result; tsdown writes both export maps (sorted) on the first build, and that output is committed.
{
  "name": "@kalfa/git",
  "version": "0.0.0",
  "type": "module",
  "description": "(unchanged)",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/git",
  },
  "scripts": {
    "build": "tsdown",
    "prepack": "tsdown",
    "test": "vitest run --exclude '**/*.{integration,visual,repo}.test.*'",
    "test:integration": "vitest run integration.test",
    "typecheck": "tsc --noEmit -p .",
  },
  "files": [
    "dist",
    "docs",
    "src",
    "!src/**/*.test.ts",
    "!src/**/*.test-support.ts",
    "!src/fixtures",
  ],
  "exports": {
    "./Commit": "./src/Commit.ts",
    "./CommitEdit": "./src/CommitEdit.ts",
    "./CommitId": "./src/CommitId.ts",
    "./Credentials": "./src/Credentials.ts",
    "./Diff": "./src/Diff.ts",
    "./memory": "./src/MemoryRepository.ts",
    "./MergeCommit": "./src/MergeCommit.ts",
    "./process": "./src/ProcessRepository.ts",
    "./Ref": "./src/Ref.ts",
    "./Remote": "./src/Remote.ts",
    "./Repository": "./src/Repository.ts",
    "./Settings": "./src/Settings.ts",
    "./Tree": "./src/Tree.ts",
    "./package.json": "./package.json",
  },
  "publishConfig": {
    "exports": {/* the same keys, each at ./dist/<key>.js */},
    "access": "public",
  },
  "peerDependencies": { "effect": "catalog:peers" },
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
}
```

- **Gone:** `private`, `engines`, `peerDependenciesMeta`, the `vitest` and `@effect/vitest` peers, `./test`,
  `./test/History`.
- **`files`:** `docs` kept (the ticket's comment). `!src/fixtures` leaves out git's recorded outputs, read only by
  four test files (`Values.test.ts`, `MemoryRepository.test.ts`, `ProcessRepository.writes.test.ts`,
  `internal/parse.test.ts`). The builder checks the tarball has no `fixtures/`.
- **`license: "MIT"`**, unlike diagnostics today (Findings 1).
- `repository` and `publishConfig.access` as 3199 explains (trusted publishing; scoped packages publish restricted).
- The three tools are already in the catalog from 3199: only git's `devDependencies` and the lockfile change.

### Files that go and come

- Add `kalfa/git/tsdown.config.ts`, the recipe. `tsconfig.json`'s `include` gains `"tsdown.config.ts"`.
- Add `kalfa/git/tsconfig.build.json` (tried):

  ```json
  {
    "extends": "./tsconfig.json",
    "include": ["src"],
    "exclude": ["src/**/*.test.ts", "src/**/*.test-support.ts"]
  }
  ```

  A shipped file that imports an excluded one still pulls it in (TypeScript follows imports), so this hides nothing
  from the build; G8 stays red.

- `git mv src/RepositoryTest.ts src/RepositoryTest.test-support.ts` and `git mv src/HistoryTest.ts
  src/HistoryTest.test-support.ts`. Then every `"./RepositoryTest.ts"` and `"./HistoryTest.ts"` import (32 files, all
  test or test-support) names the new file. Comments that say "RepositoryTest.ts, which is `/test`" (about 8, in
  `RepositoryTest`, `HistoryTest`, `Repository.test-support`, `SharedChecks`, `Laws`, `Fetch`, `CommitEdit`,
  `MergeCommit` test support) say what the file is now: the laws every adapter passes, not published.
- `src/Repository.ts` header (shipped): drop "and `test` holds the laws they all pass".

### Package.test.ts

| Law                                                                                                                  | Fate             | Why                                                                                                                                                                                                                                                        |
| -------------------------------------------------------------------------------------------------------------------- | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| K1 (no repo package, no dependencies, one required peer, optional test peers, exact export list, each export a file) | **Deleted**      | Line 8. It pins the manifest and fails on the new peers and names. What it held stays held: `layer-rules.json` gives `kalfa-git` `imports: []`; `onlyImport` fails any built import the manifest does not list; publint fails an export to a missing file. |
| K2 (no file names this repo)                                                                                         | Stays, narrowed  | 1712. It reads `package.json` without its `repository` field, as 3199's D12 does.                                                                                                                                                                          |
| K3                                                                                                                   | Stays            | Unchanged.                                                                                                                                                                                                                                                 |
| K4 (the test entries export only what a runner needs)                                                                | Stays, new paths | Doubt 2. Title drops "public".                                                                                                                                                                                                                             |
| K5 (no fixed limit)                                                                                                  | Stays, one edit  | `NOT_SCANNED` drops `RepositoryTest                                                                                                                                                                                                                        | HistoryTest`from its name list: the renamed files match`.test-support.ts`. |
| K6, K7                                                                                                               | Stay             | Unchanged; neither pattern matches the renamed files.                                                                                                                                                                                                      |

The `QUALITY`, `devOnly`, `Manifest`, `OTHERS` and `EXPORTS` helpers go with K1. The header comment drops K1's
sentence. K2's change, as a sketch, the same as 3199's D12:

```ts
// Sketch: K2 reads each file's text, but the manifest's `repository`, which names where the source lives by design.
const textOf = (file: string, text: string): string =>
  file.endsWith("package.json")
    ? JSON.stringify({ ...JSON.parse(text), repository: undefined })
    : text;
```

### README and docs

The README's install section, as it becomes:

````md
## Install

```sh
npm install @kalfa/git effect @effect/platform-node
```

The package needs `effect` as a peer, 4.2 or newer. It imports only `effect`, never a Node module, and its build
checks that. To run git, `@kalfa/git/process` needs your platform's Effect `ChildProcessSpawner` and `FileSystem`,
such as `@effect/platform-node`'s `NodeServices.layer`, and git 2.38 or newer on the machine, 2.40 to merge.

It is not on npm yet. Until its first release, pack it from a checkout of its source repository with pnpm, and
install the archive:

(the two pack lines, with `effect @effect/platform-node` and no versions)

The archive holds the built JavaScript, its types, and the source its maps point into.
````

The entry points table loses nothing. Its closing paragraph becomes: "The laws every adapter passes are not published.
`internal/` and test files are private."

Lines that turn false with this change, fixed in the same pull request (about 20 lines; the docs ticket owns the
rest):

| File                               | Line today                                                                                                      | Becomes                                                                                                                                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `docs/tutorials/first-commit.md`   | `effect@4.1.3`; "Today the archive holds the package's TypeScript source ... so we run the program with `tsx`." | `effect`; drop `tsx` and run `node repo.ts` (Node 26 runs a TypeScript file as it is, as diagnostics' tutorial says). The builder runs the tutorial once on the packed archive to prove it. |
| `docs/how-to/open-a-repository.md` | `@effect/platform-node@4.1.3`                                                                                   | `@effect/platform-node`                                                                                                                                                                     |
| `docs/reference/laws.md`           | "Not for outside use yet. `@kalfa/git/test` ... may leave the published entry points"                           | "Not published." The tables stay, headed by file (`RepositoryTest.test-support.ts`, `HistoryTest.test-support.ts`), not import path.                                                        |
| `docs/reference/index.md`          | the "Not for outside use" row for `/test`                                                                       | the row names the laws page as not published.                                                                                                                                               |
| `docs/explanation/one-service.md`  | "`@kalfa/git/test` holds one suite of laws"                                                                     | "One suite of laws, in the package's source,"                                                                                                                                               |

`effect@4.1.3` must go, not only for truth: npm refuses an install whose `effect` is below the `^4.2.0` peer.

### The Changesets note

`.changeset/kalfa-git-first-release.md`:

```md
---
"@kalfa/git": minor
---

First release: read and write a git repository with no working copy. The `Repository` service and its values, the
commit edit and merge helpers, fetch with credentials, and two adapters: `/process`, which runs git, and `/memory`.
```

### Merging with the layers below

3199 and 3197 are below this branch. Only `pnpm-lock.yaml` and `.changeset/` are shared files; the lockfile is
regenerated with `pnpm install` after any rebase.

## One value traced through

1. codehost's `import * as Ref from "@kalfa/git/Ref"` in its own build: `@kalfa/git` is in codehost's
   `dependencies`, so codehost's `onlyImport` passes it.
2. An outside app writes `import * as Process from "@kalfa/git/process"`. The tarball's `exports["./process"]` is
   `./dist/process.js` (written from the `entry` key `process`, G4); its types are `dist/process.d.ts`, found beside.
3. `dist/process.js` imports `effect`, `effect/FileSystem`, `effect/process` and its own files (G5): no Node module. The
   app provides `NodeServices.layer` (or a Bun or Deno one) at the top.
4. The app's debugger opens `dist/process.js.map`: `sources` is `../src/ProcessRepository.ts` (G6), which the tarball
   holds, since `files` keeps `src` without tests.
5. A builder later adds `import { spawn } from "node:child_process"` to that file: `pnpm pack` fails (G7).

## Laws

As in 3199, the publish shape is held by the build, not by tests (bar lines 8 and 9). No law takes generated inputs:
each reads the package's own files at head, and no generated value says what a package ships.

| Law | Kind                | What it says                                                                           | Plant that turns it red                                                                                                                                   |
| --- | ------------------- | -------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1  | build (`pnpm pack`) | A built `.js` or `.d.ts` imports only `effect`.                                        | `node:child_process` in `ProcessRepository.ts` (G7); the law suite exported from `Remote.ts` (G8); `@effect/platform-node` as a value import (3199's T9). |
| B2  | build               | Published `exports` point at files that exist, `types` first.                          | `dist` dropped from `files`; `default` before `types` with `devExports` off (3199's T12, T13).                                                            |
| B3  | build               | Published `exports` point at `dist/` only, under the names `./memory` and `./process`. | Entry back to an array: `./memory` is gone from both maps (G3), and the committed manifest no longer matches the build.                                   |
| B4  | build               | Types are emitted from shipped source only.                                            | Delete the `tsconfig` line: G1's `TS4023` (doubt 1).                                                                                                      |
| L1  | lint (`lint:dead`)  | The law suite files are test support, so nothing shipped is only called from tests.    | Rename `RepositoryTest.test-support.ts` back to `RepositoryTest.ts` with `./test` out of `exports` (G10).                                                 |
| K2  | test                | No file names this repo, the manifest's `repository` aside.                            | The repo's name in `description`; or skip all of `package.json`, and that plant passes.                                                                   |
| K4  | test                | New paths, same lists.                                                                 | Export one more helper from `RepositoryTest.test-support.ts`.                                                                                             |
| K5  | test                | Unchanged rule.                                                                        | As today.                                                                                                                                                 |
| T   | type                | `tsdown.config.ts` type-checks under the package's `tsc`.                              | Read `pkg.dependencies` straight from the JSON import (3199's T18).                                                                                       |

The builder runs B1 to B4's plants and `lint:dead` (or `code-graph kalfa/git --unreachable --node-kinds
node-kinds.json`) and shows the tarball listing as evidence: no test, test-support or fixture file, `docs/` present,
every map resolving inside it. No law covers `docs` staying in `files`: a law that reads `files` pins the manifest
(line 8). The tarball listing is the evidence.

## Files

| File                                                | Change                                                  | Product lines expected     |
| --------------------------------------------------- | ------------------------------------------------------- | -------------------------- |
| `kalfa/git/tsdown.config.ts`                        | New, the recipe                                         | about 35                   |
| `kalfa/git/tsconfig.build.json`                     | New                                                     | 0 (5 lines of config)      |
| `kalfa/git/tsconfig.json`                           | `include` gains `tsdown.config.ts`                      | 0 (1 line)                 |
| `kalfa/git/package.json`                            | As sketched; export maps written by tsdown              | 0 (about 40 lines changed) |
| `kalfa/git/src/RepositoryTest.ts`, `HistoryTest.ts` | `git mv` to `*.test-support.ts`, headers reworded       | 0                          |
| 32 test and test-support files in `kalfa/git/src`   | One import path each; about 8 comments                  | 0                          |
| `kalfa/git/src/Repository.ts`                       | Header drops the `test` entry                           | 1 (a doc comment)          |
| `kalfa/git/src/Package.test.ts`                     | K1 and its helpers out; K2 narrowed; K4 paths; K5 regex | 0 (about 70 out, 8 in)     |
| `kalfa/git/README.md`                               | Install section, last paragraph of entry points         | 0                          |
| `kalfa/git/docs/` (5 pages)                         | The lines in the table above                            | 0                          |
| `.changeset/kalfa-git-first-release.md`             | New                                                     | 0                          |
| `pnpm-lock.yaml`                                    | From `pnpm install`                                     | 0                          |

## Size

1. **The rename (about 0.5 agent hours).** `git mv` the two files, fix the 32 imports and the comments, K4's paths, K5's
   regex, `Repository.ts`'s header. Lands whole: tests and typecheck green with `./test` still in `exports`.
2. **The build swap (about 1.5 agent hours).** Dev dependencies, `pnpm install`, `tsdown.config.ts`,
   `tsconfig.build.json`, the `tsconfig` include, the manifest (`private`, `engines`, test peers, `./test` out; peer
   to `catalog:peers`; `license`, `repository`, `files`, `access`, scripts in), K1 out, K2 narrowed. Run `pnpm build`,
   `pnpm pack`, the plants, `code-graph`. Lands whole.
3. **Words (about 0.75 agent hours).** README, the five docs pages, the Changesets note. Run the tutorial once on the
   packed archive with `node repo.ts`. Lands whole.
4. **Before the pull request opens.** Comment on 3181 with what the next packages copy: object `entry` when an export
   name is not a file name (G3, G4); the build tsconfig and why (G1); a law suite leaving `exports` becomes
   `*.test-support.ts` or `lint:dead` fails (G10, G11); an adapter that reaches its host through an Effect service
   builds under `neutral` (G2, G7). The pull request body ends with the owner's two first-release steps below.

The pull request ends with:

> **Owner's first release of `@kalfa/git`**
>
> 1. Hand publish, once 3198 has merged and its version pull request has made `0.1.0`: from a clean checkout of
>    that main commit, `pnpm install --frozen-lockfile`, then in `kalfa/git` run `pnpm publish` (npm login with 2FA;
>    `access` is in the manifest).
> 2. Within the same days, on npmjs.com, add the trusted publisher for `@kalfa/git`: this repository and 3198's
>    publish workflow file. A new entry expires if it has not published within 2 days. Until it is set, a CI publish
>    of this package fails with 403 and uses no version.

## Words

No new domain word. "Published package" is in `kalfa/GLOSSARY.md` from 3199. The phrase "the laws every adapter
passes" is already the package's own.

## What this cannot tell us

- publint and attw did not run in the trial (they pack with pnpm inside the workspace). The export shape matches
  diagnostics', where both pass; the builder runs them.
- The tutorial's switch from `tsx` to `node repo.ts` is untried; slice 3 runs it.
- The rename was tried with code-graph only on `kalfa/git`; the repo-wide `lint:dead` runs on main after merge.
- A Node global in a public signature still builds clean under `neutral` (3199's T10); git uses none today, by grep.

## Open questions

1. LICENSE file needs a copyright holder name. Whose? Needed before hand publish, not merge.

## Findings

1. **`@kalfa/diagnostics` has no `license` field.** `kalfa/diagnostics/package.json` on 3199's branch has none, and
   it publishes first. Its own `license: "MIT"` line, and the same LICENSE file as git, before its hand publish.
2. **`tsc --noEmit` does not catch a type that cannot be named in declarations.** `TS4023` in two test-support files
   is invisible to `typecheck` and showed only when tsdown emitted types (G1). Any package moving to tsdown with
   test-support files can hit it; the 3181 comment (slice 4) says so.
3. **`kalfa/git/README.md` links `GLOSSARY.md`, which `files` does not ship.** npm's page resolves the link against
   `repository`, so it works there; inside the tarball it is broken. Diagnostics is the same. Small; noted, not fixed.
