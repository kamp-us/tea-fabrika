# Plan: ticket 3202, @kalfa/github is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3202. Version: today's tooling (`kalfa/`). Decided design: lines 1
to 10 of the readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696), with the
release setup of https://github.com/kamp-us/tea-fabrika/issues/3180#issuecomment-7402380318. Line 11, the docs, is its
own ticket and already landed (`kalfa/github/docs/` has the four kinds). Stacked on ticket 3200's branch
(https://github.com/kamp-us/tea-fabrika/pull/3302), whose plan, `3200-config-npm-PLAN.md`, is the recipe this one
copies. The other finished lanes read for shape: git (https://github.com/kamp-us/tea-fabrika/pull/3286), markdown
(https://github.com/kamp-us/tea-fabrika/pull/3285) and transport (branch `umut/t3206-transport-npm`). Installed on the
base: effect 4.2.0, tsdown 0.23.8 (rolldown 1.3.4), publint 0.3.25, `@arethetypeswrong/core` 0.18.5, typescript 7.0.2,
`@octokit/openapi-types` 29.0.1, `@octokit/auth-app` 8.3.1. Every claim marked **tried** was run in the worktree, with
tsdown, publint and attw linked in from config, and then reverted (`git status` clean after).

```ts
// The recipe for github (tried, T2): kalfa/github/tsdown.config.ts. Config's file with github's five entries.
// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face. Each key is an export name, so `.`, `live` and `test` keep their names though their
  // files are GitHub.ts, GitHubLive.ts and TestGitHub.ts; `devExports` writes both export maps from these keys.
  entry: {
    index: "src/GitHub.ts",
    AccessToken: "src/AccessToken.ts",
    Settings: "src/Settings.ts",
    live: "src/GitHubLive.ts",
    test: "src/TestGitHub.ts",
  },
  // No Node built-in is exempt, so a `node:` import fails the build. `test` too: the fake GitHub is Effect code over
  // `effect/http` and `effect/crypto`, and imports neither Node nor a test runner.
  platform: "neutral",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of
  // it in `dist/node_modules/`.
  deps: {
    neverBundle: true,
    onlyImport: Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
  },
  // Rewrites `publishConfig.exports` from the entries on every build, so the tarball's `exports` name `dist/` only.
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
```

## Doubts first

1. **`./test` builds under `neutral` with the rest, and `vitest` and `@effect/vitest` do not become peers (75%).** The
   ticket's text says `./test` gets its own `platform: 'node'` block with the two test libraries as optional peers.
   That text rests on the bar's line 6, which assumed the fake imports a test runner. It does not: `TestGitHub.ts`
   imports `effect`, `effect/crypto`, `effect/graphql`, `effect/http` and the package's own files, and no `node:`
   module (read, and T2's `dist/test.js`). The bar's line 5 says a block of its own is for "an entry that truly needs
   Node", and line 2 says the test libraries are peers of the entries that import them. Neither holds here. Leaving
   the peers out is also the stricter guard: with no `vitest` in `onlyImport`, the build refuses a `vitest` import in
   any entry, `./test` included (plant (v) below). Two blocks would also be the first in kalfa, and whether
   `devExports` writes one export map from two blocks is untried. **The other way**, if the lead keeps the ticket's
   letter: a second `defineConfig` block with `entry: { test: "src/TestGitHub.ts" }` and `platform: "node"`,
   `vitest` and `@effect/vitest` in `peerDependencies` from `catalog:peers` with `peerDependenciesMeta` marking both
   optional, and a tried build before the laws. It costs about an agent hour more and adds two peers nothing imports.
2. **The pending `kalfa-github-login-injected.md` note stays (85%).** It names `@kalfa/github` alone, and 3198's
   `.changeset/README.md` says a note for a private package is kept untouched until the package drops `private`. Once
   this lands, it and the first-release note are both `minor`, so the version is still `0.1.0`; the changelog's first
   entry carries both lines. The other way, deleting it, rewrites a note another pull request merged.

## The answer

- **All five entries build under `neutral`, with no `platform: 'node'` block** (T2). publint and attw are clean, the
  tarball's `exports` point at `dist/` only, and every map's sources are in the tarball (T3, T4).
- **`@octokit/openapi-types` moves to `dependencies`, at its exact catalog pin.** On the base the build fails on it,
  as the bar predicted: `@octokit/openapi-types is imported in internal/Check.d.ts but is not included in
  deps.onlyImport option` (T1). The exact pin stays: decision
  [0092](../decisions/0092-kalfa-github-checks-its-routes-against-octokits-types-and-sends-their-date.md) ties the
  route types to one REST date, so a caller must get exactly those types.
- **The live entry bundles for a Worker** the way wrangler bundles one, `@octokit/auth-app` included, with no `node:`
  import (T5). This is evidence for the pull request, not a new law: config's Worker law (W1) exists to hold its
  `sideEffects` field, and github, like git, markdown and transport, sets none.
- **`build` is plain `tsdown`.** Today it runs the GraphQL document law (GQ7) before rslib. GQ7 is in the package's
  `test` run anyway, on every pull request, so the build stops running it (bar line 4: the plainest setup).
- **P1, the manifest pin, goes; what it held about the catalog and the docs stays** as a smaller law. P2 skips the
  manifest's `repository` field and the license's copyright line, as git's K2 does.
- **The publish job's list and pkg.pr.new's list need no edit.** Both find packages by the glob `kalfa/*` and skip a
  `private` one (`kalfa/GLOSSARY.md`, "Published package"; 3198's `publish.yaml` runs `changeset publish`, and its
  check job runs `pkg-pr-new publish --pnpm './kalfa/*'`, whose first run passed with most kalfa packages private).
  No sibling lane edited a list. Dropping `private: true` is the entry.
- **The low-end run already holds github.** `kalfa/effect-peers/4.2.0` lists `@kalfa/github` in its devDependencies
  and LE12's list. Its peer moves to `catalog:peers`, so LE11 is satisfied and LE12 does not change. (Transport's lane
  makes the list seven; that is its change, not this one.)

## What I read

- **Ticket and neighbors.** 3202; the bar (3181's answer); the release answer (3180); 3198's ticket, plan comments
  and branch (`publish.yaml`, `check.yaml`'s release job, `.changeset/config.json`, `.changeset/README.md`,
  `release.repo.test.ts`, `changesets.repo.test.ts`); config's plan and its finished package; git's, markdown's and
  transport's diffs (tsdown configs, manifests, `Package.test.ts` / K2, LE12 commit 58f8e9573).
- **Decisions.** [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md) (P2's rule),
  [0048](../decisions/0048-each-adapter-is-an-entry-point.md) (optional peers are for what one entry point needs),
  [0051](../decisions/0051-every-version-lives-in-the-catalog.md),
  [0092](../decisions/0092-kalfa-github-checks-its-routes-against-octokits-types-and-sends-their-date.md) (the exact
  types pin), [0110](../decisions/0110-kalfa-packages-reach-cloudflare-through-the-platform.md). `rg -il` over
  decisions, glossaries, patterns and runbooks for "optional peer", "tsdown", "openapi-types", "published package",
  "license" and "/test entr": nothing more.
- **The package.** `package.json`, `rslib.config.ts`, `tsconfig.json`, `tsconfig.build.json`, `turbo.json`,
  `vitest.config.ts`, the imports of every non-test file in `src/` and `src/internal/`, `src/Package.test.ts`,
  `src/GitHubGraphQL.document.test.ts`, `README.md`, `fixtures/README.md`, `docs/tutorials/first-call.md`,
  `docs/reference/{types,GitHub,test}.md`, `docs/how-to/bump-the-types.md`.
- **Who reads it.** `@kalfa/github` is a workspace dependency of `kalfa/codehost`, `kalfa/ci`, `kalfa/effect-peers/4.2.0`
  and `fabrikalfa`; each imports through the source `exports`, which do not change. All are private, and a private
  package may depend on a published one (3198's C3).

## How others do it

- **Effect.** `@effect/vitest` is its own package because it imports vitest; `effect` 4.2.0's own test helpers, which import
  no runner, ship as ordinary entries (`effect/testing`). A fake that is plain Effect code is an ordinary entry here too.
- **Octokit.** `@octokit/types` 18.0.0 lists `@octokit/openapi-types` (`^29.0.1`) in `dependencies`, not
  `devDependencies`, for the same reason as line 4: its published `.d.ts` imports it. It takes a range; github keeps
  the exact pin for 0092's reason.
- **This repo.** The four finished lanes, copied whole. The only github-specific lines are the entry map and the
  dependency move.

## What the trial proved

| #   | What was tried                                                                                                                               | Result                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | The recipe, all five entries under `neutral`, manifest as on the base                                                                        | **exit 1:** `@octokit/openapi-types is imported in internal/Check.d.ts but is not included in deps.onlyImport option.` The `.js` side passed.                                                                                                                                                                                                                                                                                                                                                                                   |
| T2  | T1 with `@octokit/openapi-types` in `dependencies`, `private` and `engines` gone, `files` as below                                           | exit 0. `✔ [attw] No problems found`, `✔ [publint] No issues found`. 43 files in `dist/`. `tsconfig.json` used as is; no `tsconfig.build.json` needed.                                                                                                                                                                                                                                                                                                                                                                          |
| T3  | `pnpm pack`, tarball read                                                                                                                    | `README.md`, `package.json`, `dist/`, `docs/` (22 pages), `src/` (six files: the five entries and `Login.ts`; six more in `internal/`). No `*.test.ts` (`internal/limit.test.ts` left out), no `*.test-support.ts`, no `fixtures/`. `exports`: `.`, `./AccessToken`, `./live`, `./Settings`, `./test`, `./package.json`, each `./dist/<name>.js`. Dependencies `@kalfa/config 0.0.0`, `@octokit/auth-app 8.3.1`, `@octokit/openapi-types 29.0.1`; peer `effect: 4.2.0` (still `catalog:`; slice 1 moves it to `catalog:peers`). |
| T4  | Each map's `sources`, resolved inside the unpacked tarball                                                                                   | 21 maps, 0 missing sources.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| T5  | esbuild 0.28.2, `platform: "browser"`, conditions `workerd`, `worker`, `browser`, a Worker importing `src/GitHubLive.ts` and `src/GitHub.ts` | Builds. 196 modules carried, 8 of them `@octokit/*`, no `from "node:..."` in the output.                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| T6  | `rg` over non-test `src/` for `node:`, `process.`, `Buffer`, `__dirname`, `import.meta`, `globalThis`                                        | No hit. `dist/test.js` imports `effect`, `effect/crypto`, `effect/graphql`, `effect/http` and the package's own files only.                                                                                                                                                                                                                                                                                                                                                                                                     |

Not run: the integration laws (`GitHubLive.integration.test.ts`, `Login.integration.test.ts`; CI only), workerd.

### The bar, line by line, for this package

| Line                        | Met by                                                                                                                          |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 1, effect peer              | `peerDependencies.effect: "catalog:peers"` (`^4.2.0`). Already in the low-end run and LE12.                                     |
| 2, test libraries           | No entry imports `vitest` or `@effect/vitest`; with neither listed, `onlyImport` refuses one in any entry (plant (v)). Doubt 1. |
| 3, source ships             | `files` below; T3, T4. No shipped file imports a `*.test-support.ts` file (read; T4's zero missing).                            |
| 4, tsdown                   | The recipe; T1, T2. `@octokit/openapi-types` in `dependencies`. No knip, no custom dist check.                                  |
| 5, runtime                  | `neutral` for all five; no `platform: 'node'` block; `engines.node` goes.                                                       |
| 6, `/test` entries          | `./test`, the fake GitHub, ships as an entry (under `neutral`, doubt 1).                                                        |
| 7, pnpm only                | github has no `Pnpm.ts`; `prepack` is `tsdown`.                                                                                 |
| 8, manifest tests go        | P1's manifest asserts deleted; its catalog and docs asserts kept as P1 (below).                                                 |
| 9, no pack-and-install test | github has none.                                                                                                                |
| 10, pkg.pr.new              | Dropping `private` puts github in `./kalfa/*`'s list.                                                                           |

## The shape

### Slice 1: the build swap

`kalfa/github/package.json`, as a sketch; both export maps written by tsdown (T2's output):

```jsonc
{
  "name": "@kalfa/github",
  "version": "0.0.0",
  "type": "module",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/github",
  },
  "scripts": {
    "build": "tsdown",
    "prepack": "tsdown",
    "test": "vitest run --exclude '**/*.{integration,visual,repo}.test.*'",
    "test:integration": "vitest run integration.test",
    "typecheck": "tsc --noEmit -p .",
  },
  "dependencies": {
    "@kalfa/config": "workspace:*",
    "@octokit/auth-app": "catalog:",
    "@octokit/openapi-types": "catalog:",
  },
  "devDependencies": {
    "@alchemy.run/cloudflare": "catalog:",
    "@arethetypeswrong/core": "catalog:",
    "@effect/platform-node": "catalog:",
    "@effect/vitest": "catalog:",
    "@kalfa/quality": "workspace:*",
    "@types/node": "catalog:",
    "alchemy": "catalog:",
    "effect": "catalog:",
    "graphql": "16.15.0",
    "publint": "catalog:",
    "tsdown": "catalog:",
    "typescript": "catalog:",
    "vitest": "catalog:",
  },
  "files": ["dist", "docs", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"],
  "exports": {
    ".": "./src/GitHub.ts",
    "./AccessToken": "./src/AccessToken.ts",
    "./live": "./src/GitHubLive.ts",
    "./Settings": "./src/Settings.ts",
    "./test": "./src/TestGitHub.ts",
    "./package.json": "./package.json",
  },
  "publishConfig": {
    "access": "public",
    "exports": { ".": "./dist/index.js", "...": "./dist/<key>.js each, as T3" },
  },
  "peerDependencies": {
    "effect": "catalog:peers",
  },
}
```

- **Gone:** `private`, `engines`, `@rslib/core`, `"!dist/.rsbuild"`, the `{ types, default }` objects, and GQ7 from
  `build`. `@octokit/openapi-types` leaves `devDependencies`.
- **Added:** `license`, `repository` (npm's trusted publishing checks it), `publishConfig.access`, `src` and the two
  test globs in `files`, and the three build tools. A `description` is optional; if the builder adds one, P2 reads it.
- **`graphql: "16.15.0"`** is written bare, not `catalog:`. That breaks 0051, but it is a test tool outside this
  ticket: Findings 2.
- **Files deleted:** `rslib.config.ts`, `tsconfig.build.json` (its options are rslib's; T2 built from `tsconfig.json`).
- **Files added:** `tsdown.config.ts` (the recipe at the top), `LICENSE` (MIT, `Copyright (c) 2026 kamp-us`, the same
  file as config's). `tsconfig.json`'s `include` becomes `["src", "tsdown.config.ts", "vitest.config.ts"]`, as config
  and git.
- **`pnpm install`** rewrites the lockfile: github gains the three tools and loses `@rslib/core`.

### Slice 1, the laws in `src/Package.test.ts`

- **P1 is cut down** to what it held outside the manifest, so its name says so: "P1 scenario: GitHub's types and
  auth-app are pinned exact in the catalog, and the README and the types reference name the types' version". It keeps
  `catalogVersion`, the exact-version match, the README and `types.md` version checks, and auth-app at 8.3.1. It drops
  `Manifest`, `manifest()`, `QUALITY`, `devOnly` and every `found.*` assert. (Bar line 8 deletes manifest pins; these
  lines pin the catalog and the docs to 0092's version, which no build check holds.)
- **P2** reads each file through a `textOf` as git's K2 does: `package.json` with `repository` removed, `LICENSE` with
  its `Copyright ` line removed, every other file whole. Its title and header comment say so.
- **P4** still reads `manifest().files` for `docs`. With `manifest()` gone, it reads the `files` array with a small
  `Schema.Struct({ files: Schema.Array(Schema.String) })` decode, or the builder drops that one assert: `files` is
  now held by publint and the tarball, and line 8 says such pins go. Builder's pick; I lean drop (70%), since the
  `files` line is the manifest.
- P3 and R1 unchanged. The header comment loses "it names one other package of this repository ... through another"
  and says what the build holds instead, as git's header does.

### Slice 2: release notes and docs

- `.changeset/kalfa-github-first-release.md`:

  ```md
  ---
  "@kalfa/github": minor
  ---

  First release: declare each GitHub REST or GraphQL call by GitHub's own route text, checked against GitHub's
  published types, run it through one `GitHub` service, and test a caller with the fake in `@kalfa/github/test`.
  ```

- **README.** The "Entry points meant for outside use" table already names the five entries, which meets the
  ticket's README line; it stays. The Install section becomes config's shape: "`effect` is a peer dependency, 4.2 or
  later in 4.x", `npm install @kalfa/github @kalfa/config effect` (config stays named: the caller joins GitHub's
  settings into its own group), and "The package imports no Node module, and its build checks that, so it is not tied
  to Node; the live Layer sends through your app's HTTP client." The "It is not on npm yet" paragraph and its pack
  commands go. "Its one runtime dependency outside kalfa is `@octokit/auth-app`" becomes: its dependencies outside
  kalfa are `@octokit/auth-app`, for the App logins, and `@octokit/openapi-types`, whose types the route checks read.
- **`docs/tutorials/first-call.md`** lines 8 and 12 to 33: install from npm (`npm install @kalfa/github @kalfa/config
  effect @effect/platform-node`) in place of packing, and the Node line names `@effect/platform-node` 4.2.0's own
  `engines` floor (`>=22.19.0`, read from the installed manifest), as config's tutorial does.
- **`docs/reference/types.md`** line 6: "a dependency pinned to one exact version, since the published type files
  import them" in place of "a dev dependency".
- **`docs/reference/GitHub.md`** line 166: "The package's tests check its own test documents" in place of "The build
  checks".
- **`fixtures/README.md`** line 9: run `pnpm --filter @kalfa/github exec vitest run
  src/GitHubGraphQL.document.test.ts` in place of the build.
- No new word: "Published package" (`kalfa/GLOSSARY.md`) covers github.

### The catalog

Nothing new. tsdown, publint, `@arethetypeswrong/core` and `catalogs.peers` are on the base.

## One value traced through

1. A builder moves `@octokit/openapi-types` back to `devDependencies`. `tsc` passes, and every test passes: the
   workspace resolves the types either way.
2. `pnpm build` (or `pnpm pack`, which runs it as `prepack`, or pkg.pr.new's `--pnpm` pack once 3198 lands): tsdown
   emits `dist/internal/Check.d.ts` with `import { paths } from "@octokit/openapi-types"`. `onlyImport`
   (`@kalfa/config`, `@octokit/auth-app`, `effect`) lacks it, and the build exits 1 naming `internal/Check.d.ts`
   (T1's message).
3. With the line back in `dependencies`, the build passes, and the packed manifest lists `@octokit/openapi-types
   29.0.1` (T3). A caller's `tsc` then finds the types the published `GitHub.d.ts` reaches; before, a caller with
   `skipLibCheck` off would have failed on a missing module.

## Laws

The publish shape is held by the build (B1 to B4, as in 3199 and 3200), proven by plants the builder runs for the
pull request. P1 and P2 are tests.

| Law             | Kind                | What it says                                                                                                                                       | Plant that turns it red                                                                                                                                                                     |
| --------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1              | build (`pnpm pack`) | A built `.js` or `.d.ts` imports only the package's own dependencies and peers, and no `node:` module.                                             | (o) move `@octokit/openapi-types` to `devDependencies` (T1). (n) add `import { createHash } from "node:crypto"` used in `TestGitHub.ts`. (v) import `vitest`'s `expect` in `TestGitHub.ts`. |
| B2              | build               | publint: published `exports` point at files that exist.                                                                                            | Drop `dist` from `files`.                                                                                                                                                                   |
| B3              | build               | Published `exports` point at `dist/` only.                                                                                                         | Hand-edit `publishConfig.exports["./test"]` to `./src/TestGitHub.ts`: `devExports` rewrites it on the next build (show the diff).                                                           |
| B4              | build               | attw: every entry has types it can resolve.                                                                                                        | Set `dts: false`.                                                                                                                                                                           |
| T               | type                | `tsdown.config.ts` type-checks under the package's `tsc`.                                                                                          | Read `pkg.dependencies` straight off the JSON import, past the `manifest` type.                                                                                                             |
| P1              | test (scenario)     | The catalog pins `@octokit/openapi-types` and `@octokit/auth-app` exact, auth-app at 8.3.1, and the README and `types.md` name the types' version. | Write `^29.0.1` in the catalog; or change the version the README names.                                                                                                                     |
| P2              | test (scenario)     | No package file names this repository or its records, the manifest's `repository` and the license's copyright line aside.                          | (a) the repo's name in the README. (c) in the manifest's `description`. (e) in the license's body. (w) skip all of `package.json` in `textOf`: (c) passes, red.                             |
| P3, P4, R1, GQ7 | test                | Unchanged.                                                                                                                                         | As today.                                                                                                                                                                                   |
| LE11, LE12      | test (low-end run)  | Unchanged: github is listed, and now peers from `catalog:peers`.                                                                                   | Drop github from `kalfa/effect-peers/4.2.0`'s devDependencies: LE11 names it `PeerNotRunAtLowEnd`.                                                                                          |

No law checks "src ships without its tests" or the `LICENSE` file: `files` and npm's own rule hold them. The pull
request shows the tarball listing and T5's bundle as evidence.

## Generators

None of these laws draws generated inputs: each reads one real thing (the package's built output, its own files, the
workspace file), so there is no space of inputs to sample. The classes P2's `textOf` must tell apart, each named in a
plant above:

- (a) a plain file that names the repo: red.
- (b) `package.json` naming the repo in `repository` only: passes (the real manifest).
- (c) `package.json` naming it in another field: passes the "is it the manifest" step and reaches the field filter;
  red. Reaches (w).
- (d) `LICENSE` naming it on the `Copyright ` line: passes (the real license).
- (e) `LICENSE` naming it on any other line: red.

B1's classes: (o) a type-only import of a package not listed, (n) a `node:` import under `neutral`, (v) a test
runner import from the test entry.

## Files

| File                                                 | Change                                     | Product lines expected       |
| ---------------------------------------------------- | ------------------------------------------ | ---------------------------- |
| `kalfa/github/tsdown.config.ts`                      | New, the recipe                            | about 25                     |
| `kalfa/github/package.json`                          | As sketched; export maps written by tsdown | 0 (config, about 40 changed) |
| `kalfa/github/LICENSE`                               | New, MIT, config's text                    | 0                            |
| `kalfa/github/tsconfig.json`                         | `include` gains `tsdown.config.ts`         | 0                            |
| `kalfa/github/{rslib.config.ts,tsconfig.build.json}` | Deleted                                    | 0                            |
| `kalfa/github/src/Package.test.ts`                   | P1 cut down, P2's `textOf`, header         | 0 (about 80 out, 20 in)      |
| `kalfa/github/README.md`                             | Install section                            | 0                            |
| `kalfa/github/docs/tutorials/first-call.md`          | Install from npm, Node line                | 0                            |
| `kalfa/github/docs/reference/{types,GitHub}.md`      | One line each                              | 0                            |
| `kalfa/github/fixtures/README.md`                    | One line                                   | 0                            |
| `.changeset/kalfa-github-first-release.md`           | New                                        | 0                            |
| `pnpm-lock.yaml`                                     | From `pnpm install`                        | 0                            |

## Size

1. **Laws (about 0.5 agent hours).** P1 cut down and P2's `textOf`, committed first; P2's new plants (c), (e) and (w)
   shown red. P1's deleted asserts are deletions, so nothing goes red on its own.
2. **The build swap (about 1 agent hour).** `pnpm install` with the new dev dependencies, `tsdown.config.ts`, the
   manifest, `LICENSE`, the two deletions, the `tsconfig` include. Run `pnpm build` and `pnpm pack`, then B1's three
   plants and B2 to B4 again for the evidence, and T5's bundle once. Lands whole with slice 1.
3. **Release notes and docs (about 0.5 agent hours).** The Changesets note, the README, the tutorial and the three
   one-line edits.
4. **Before the pull request opens.** The narrow checks (`turbo run test typecheck --filter=@kalfa/github...` and the
   effect-peers package), `pnpm lint`. The body says it closes 3202, shows the tarball listing and the plant table, and
   ends with the owner's steps below.

The pull request ends with:

> **Owner's first release of `@kalfa/github`**
>
> 1. Hand publish, after `@kalfa/diagnostics` and `@kalfa/config` (github depends on config), once 3198 has merged
>    and its version pull request has made `0.1.0`: from a checkout at that merge (`git switch --detach <sha>`,
>    `pnpm install --frozen-lockfile`), run `pnpm --filter @kalfa/github publish --access public --no-git-checks`.
>    Check that the packed `@kalfa/config` dependency names the version just published.
> 2. On npmjs.com, `@kalfa/github`'s Settings, Publishing: add the GitHub Actions trusted publisher (organization
>    `kamp-us`, repository `tea-fabrika`, workflow `publish.yaml`, environment `npm`), then dispatch `publish` once. Until
>    it is set, a CI publish of this package fails with 403 and uses no version.

## Words

None new. "Published package" (`kalfa/GLOSSARY.md`) covers github.

## What this cannot tell us

- No workerd run (the bar's line 5 says none yet). T5 proves the live entry _bundles_ for a Worker, `@octokit/auth-app`
  included; it does not prove an App login runs there. The Login integration law runs on Node in CI only.
- T5's esbuild options are wrangler's as config's plan read them, not from wrangler's own source.
- Doubt 1's other way (two blocks, one export map) is untried.
- The trial packed with `effect` still at `catalog:`; the `catalog:peers` pack is the builder's first run, as it was
  in the four lanes before.

## Open questions

For the lead, not the owner: doubt 1 (`./test` under `neutral`, no test peers, 75%). If the lead keeps the ticket's
letter, the other way is written out above. The license (MIT, holder `kamp-us`) is the same file the sibling lanes
ship; if the owner picks another, all kalfa packages change together, not this one alone.

Each call, with how sure I am: all five entries `neutral` (95%, tried); `@octokit/openapi-types` in `dependencies` at
its exact pin (95%, tried, 0092); `build` is plain `tsdown`, GQ7 stays in `test` (85%); P1 cut down, not deleted whole
(75%); P4's `files` assert dropped (70%, builder may keep it); `tsconfig.build.json` deleted (90%, T2 built without
it); no `sideEffects` field and no Worker law, as git, markdown and transport (80%); the Login.Injected note stays (85%);
no list edit for publish or pkg.pr.new (90%).

## Findings

1. **github's README and `docs/reference/types.md` are read by laws but classed docs only.**
   `kalfa/ci/src/DocsOnly.ts` treats Markdown under `kalfa/` as docs unless `READ_FILES` names it, and `READ_FILES` is
   empty on this base (line 23). github's P1 reads `README.md` and `types.md`, R1 reads `types.md`, and P4 reads the
   README. So a pull request that changes only one of those is classed docs only, and P1, R1 and P4 do not run on it.
   This is config's plan Finding 1 again, for a second package.
2. **`graphql` is pinned outside the catalog.** `kalfa/github/package.json` has `"graphql": "16.15.0"`, where 0051
   wants `catalog:`. A dev dependency, so it never ships.
3. **Decision 0048's consequence and `@octokit/auth-app`.** 0048 says a vendor's SDK is an optional peer, needed only
   by the entry that uses it. `@octokit/auth-app` is a plain dependency here, used only by `./live` (through
   `internal/login.ts`). github is itself the vendor's client rather than a domain package's adapter, so 0048 may not
   reach it; nothing says which. Today a caller of only the root or `./test` installs auth-app too.
