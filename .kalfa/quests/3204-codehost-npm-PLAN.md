# Plan: ticket 3204, @kalfa/codehost is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3204 and its comments. Version: today's tooling (`kalfa/`).
Decided design: lines 1 to 10 of the readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696)
and the notes the earlier packages left on 3181. Line 11, the docs, already landed (https://github.com/kamp-us/tea-fabrika/pull/3265).
Stacked on ticket 3202's branch (`umut/t3202-github-npm`), itself on 3200's (https://github.com/kamp-us/tea-fabrika/pull/3302).
The recipe is 3202's plan and 3200's, with what git added (https://github.com/kamp-us/tea-fabrika/pull/3286: object
`entry`, `tsconfig.build.json`, law suites become `*.test-support.ts`) and what ledger did for the same `./test` move
(branch `umut/t3205-ledger-npm`, its plan `3205-ledger-npm-PLAN.md`). This plan says only where codehost differs.

Installed on the base: effect 4.2.0, tsdown 0.23.8 (rolldown 1.3.4), publint 0.3.25, `@arethetypeswrong/core` 0.18.5,
typescript 7.0.2, Node 26.13.0. Every claim marked **tried** was run in the worktree, with tsdown, publint and attw
linked in from `kalfa/github`, then reverted (`git status` clean after).

```ts
// The recipe for codehost (tried, T5): kalfa/codehost/tsdown.config.ts. git's file with codehost's three entries.
// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face. Each key is an export name (`index` is `.`), so `memory` and `github` keep their names
  // though their files are MemoryHost.ts and github/CodeHostGitHub.ts; `devExports` writes both export maps from these keys.
  entry: {
    index: "src/index.ts",
    memory: "src/MemoryHost.ts",
    github: "src/github/CodeHostGitHub.ts",
  },
  // No Node built-in is exempt, so the build fails on a `node:` import. `github` too: it reaches GitHub through
  // `@kalfa/github`'s service, never a Node module.
  platform: "neutral",
  // The type build reads the shipped source only, so a test file's type that cannot be named never fails it.
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of
  // it in `dist/node_modules/`. `@kalfa/github` is in the list as an optional peer.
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

Each is my call; the lead can flip one without touching the rest.

1. **The three pending codehost notes fold into one first-release note (80%).** `.changeset/` holds
   `codehost-closing-issues.md`, `codehost-issue-comments.md` and `codehost-issue-reads.md`, all `minor`. Each ends
   "`/test` gives the shared laws as ...", which is false once this lands, and `codehost-issue-comments.md` tells a
   caller to rename a type from a version nobody could install. Kept, they put those lines in 0.1.0's changelog.
   Ledger folded its notes the same way (its doubt 2). github kept its one note (3202's doubt 2), but that note was
   still true. The version is 0.1.0 either way. **The other way:** keep all three and edit each note's `/test`
   sentence out; three changelog lines for one first release.
2. **K3 stays, reading only `exports` from the manifest (75%).** K3 checks every entry point gives exactly its own
   names, and that every entry point in `exports` has a row. Today it decodes the whole manifest with a schema that
   needs `private`, so it goes red the moment `private` goes (tried). Bar line 8 deletes tests that _pin_ the
   manifest; K3's row check pins nothing, it keeps K3 covering a new entry. So the decode narrows to
   `Schema.Struct({ exports: Schema.Record(Schema.String, Schema.String) })`, and the `./test` row goes. **The other
   way:** drop the "every entry point has a row" assert, keep the per-entry name lists.
3. **`docs/reference/laws.md` is deleted, not rewritten (75%).** It documents an entry that no longer ships. Its
   "owner's try" steps already live in the header of `CodeHostGitHub.try.integration.test.ts`, and its "adapter's side"
   section is for this package's own authors, who read the code. Ledger deleted its page the same way. **The other
   way:** keep a short "How the package tests its hosts" explanation page; about 30 lines.

## The answer

- **One `neutral` block builds all three entries** (tried, T5): exit 0, `✔ [attw] No problems found`,
  `✔ [publint] No issues found`, 133 files in `dist/`. No `platform: 'node'` block; `engines.node` goes.
- **`./test` leaves `exports`, and the law suite becomes test support.** The twelve law files
  (`CodeHostTest.ts` and the eleven `*Test.ts` it imports) and `src/internal/lawTally.ts`, which only they use, are
  renamed `*.test-support.ts` with `git mv`, as git (3286) and ledger did. Without the rename the tarball ships all
  thirteen (tried, T4). With it, `src/` in the tarball holds 42 files and none is a test, test support or law file
  (tried, T6).
- **A build tsconfig is needed**, git's file byte for byte. Without it the type build fails with TS4023 in
  `Closing.test-support.ts` and `IssueComment.test-support.ts` (tried, T1), which `tsc --noEmit` never shows. The
  plain test-support excludes are enough only after the rename (T2 failed before it, T5 passed after).
- **`@kalfa/github` stays an optional peer, as `workspace:^`.** Decision
  [0048](../decisions/0048-each-adapter-is-an-entry-point.md) settles that it is an optional peer: only `./github`
  needs it. `workspace:^` packs as `^0.0.0` today (tried, T4) and `^0.1.0` after github's first release, so a caller's
  github patch or minor inside 0.1 still fits. `workspace:*` would pack as an exact `0.1.0`. Ledger made the same call
  for its `@kalfa/transport` peer (its doubt 4). It is in `peerDependencies`, so `onlyImport` covers it; with it gone
  from the peers the build fails naming `github.js`, `github.d.ts` and four more files (tried, plant (h)). It stays a
  `workspace:*` dev dependency for the laws.
- **`vitest` and `@effect/vitest` stop being peers.** No shipped file imports them (T3's built imports:
  `effect`, `effect/SubscriptionRef`, `effect/encoding`, `@kalfa/config`, `@kalfa/diagnostics/Hidden`, five
  `@kalfa/git/*` entries, `@kalfa/github` and `@kalfa/github/AccessToken`). With neither listed, `onlyImport` refuses
  one in any entry (tried, plant (v)). Both stay dev dependencies.
- **Every dependency is published by the time this merges.** `@kalfa/diagnostics` and `@kalfa/git` are public on main
  (https://github.com/kamp-us/tea-fabrika/pull/3240, https://github.com/kamp-us/tea-fabrika/pull/3286);
  `@kalfa/config` and `@kalfa/github` go public on this stack (3200, 3202). **But this branch does not have git's
  merge yet:** `kalfa/git/package.json` here still says `private: true`. Once 3198's Changesets lands, a public package
  that depends on a private one fails every Changesets command ("Invalid tree", read by ledger's plan in
  `@changesets/config` 4.1.0). So main must be in this branch before the pull request merges. The lead does the stack
  rebase; nothing in this plan changes for it (codehost imports none of git's dropped `./test` entries, `rg`).
- **No list edit for publish or pkg.pr.new.** Both take every non-private `./kalfa/*` package (3198's `publish.yaml`
  and `check.yaml`), as 3202 found. Dropping `private` is the entry.
- **No LE12 edit.** `kalfa/effect-peers/4.2.0` already lists `@kalfa/codehost` in its devDependencies and LE12's list
  (`src/config.test.ts` line 18). Once codehost peers `effect` from `catalog:peers`, LE11's `PeerNotRunAtLowEnd` is
  already satisfied.

## What I read

- **Ticket and bar.** 3204 and its two comments (keep `docs` in `files`; lane started); the bar and every note on 3181
  (diagnostics, test-support gap, markdown's `@types` gap and license, git's object entry and build tsconfig,
  ledger's platform module and low-end run); git's review (https://github.com/kamp-us/tea-fabrika/pull/3286#issuecomment-7423004538).
- **The lanes.** 3200's and 3202's plans; `kalfa/github/{tsdown.config.ts,package.json,LICENSE,turbo.json}` here;
  main's `kalfa/git/{package.json,tsdown.config.ts,tsconfig.build.json,src/Package.test.ts}`; ledger's branch
  (`package.json`, `tsdown.config.ts`, its plan, commits 8b57d735c and 9e610473d); transport's manifest.
- **Release.** 3198's branch: `.changeset/config.json`, `.changeset/README.md`, `check.yaml`'s release job. The three
  pending codehost notes.
- **Changesets' source.** `@changesets/assemble-release-plan` 7.1.0, what `@changesets/cli` 3.1.0 depends on (downloaded
  to a scratch folder and read): when a peer goes out of range, the dependent gets a `patch`, not a `major`
  (`determineDependents`); `workspace:^` is read as `^<old version>`.
- **Decisions.** [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md),
  [0048](../decisions/0048-each-adapter-is-an-entry-point.md),
  [0051](../decisions/0051-every-version-lives-in-the-catalog.md),
  [0098](../decisions/0098-each-package-owns-its-own-parts.md). `rg -il` over decisions, glossaries, patterns and
  runbooks for "optional peer", "workspace:^", "law suite", "test-support" and "codehost/test": nothing more.
- **The package.** `package.json`, `tsconfig.json`, `vitest.config.ts`, `README.md`, `GLOSSARY.md`, every shipped
  file's imports, `src/Package.test.ts`, `src/CodeHostTest.ts` and its imports, `src/internal/lawTally.ts`, the
  docs pages that name `/test` or the pack steps, and the root `.oxlintrc.json`, `layer-rules.json` and
  `boundary-rules.json` rows for codehost.
- **Who reads it.** `fabrikalfa` imports the root and `./github`; `kalfa/effect-peers/4.2.0` runs its tests. Nothing
  outside `kalfa/codehost` imports `@kalfa/codehost/test` (`rg`).

## How others do it

- **Effect** keeps its runner helpers in their own package (`@effect/vitest`) and ships no test suite of a package as
  an entry; a package's own laws stay in its tests. The bar's line 6 says the same for codehost.
- **pnpm** writes `workspace:^` as `^<version>` and `workspace:*` as the exact version when it packs (pnpm's workspace
  docs; T4 shows `^0.0.0` and `0.0.0`). A peer is a promise to the user, so a range is the industry's shape for it.
- **This repo.** git (3286) and ledger (3205) moved a law suite out of `exports` by renaming it to test support. Copied
  whole.
- Elm and Erlang/OTP say nothing about npm packaging; not read for this.

## What the trial proved

| #   | What was tried                                                                                           | Result                                                                                                                                                                                                                         |
| --- | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T1  | The recipe without `tsconfig`, manifest as sketched, law files not renamed                               | **exit 1:** `src/Closing.test-support.ts(38,14): error TS4023: Exported variable 'closingScene' has or is using name 'Scene' ...`, and two more of the same in `Closing.test-support.ts` and `IssueComment.test-support.ts`.   |
| T2  | T1 with git's `tsconfig.build.json`                                                                      | **exit 1**, the same three errors: the `*Test.ts` law files are still in the type build and import test support.                                                                                                               |
| T3  | T2 with the `*Test.ts` files and `lawTally.ts` excluded too (what the rename gives)                      | exit 0. `133 files`, attw and publint clean. Built imports as listed above; no `node:`, no `vitest`. `devExports` writes `.`, `./github`, `./memory`, `./package.json` at `./dist/<key>.js`.                                   |
| T4  | `pnpm pack` of T3 (prepack runs tsdown), tarball read                                                    | exit 0. `src/` ships all twelve `*Test.ts` and `internal/lawTally.ts`. Packed deps `@kalfa/config`, `@kalfa/diagnostics`, `@kalfa/git` at `0.0.0`; peers `@kalfa/github: ^0.0.0` (optional), `effect: ^4.2.0`; `license: MIT`. |
| T5  | The rename done (`git mv` of 13 files, imports followed by `sed`), git's `tsconfig.build.json` unchanged | exit 0, 133 files, attw and publint clean. `tsc --noEmit -p .` clean. `Package.test.ts`: K1 and K3 red at `["private"]`, the other five green; `MemoryClosing.test.ts` 8 of 8.                                                 |
| T6  | `pnpm pack` of T5, tarball read                                                                          | 211 files: `README.md`, `package.json`, `dist/`, `docs/` (34 pages), `src/` (42 files, none a test, test support, law or tally file). 65 maps, 64 sources, 0 missing.                                                          |
| (h) | Plant: `@kalfa/github` out of `peerDependencies`                                                         | **exit 1:** `@kalfa/github is imported in github.d.ts but is not included in deps.onlyImport option`, and `github.js`, `github/ChangeRequestWrites.js`, `github/CheckWrite.js`, `@kalfa/github/AccessToken` in `github.js`.    |
| (g) | Plant: `@kalfa/git` out of `dependencies`                                                                | **exit 1:** `@kalfa/git/Repository is imported in github.js ...`, `@kalfa/git/CommitId is imported in memory.d.ts ...`, and more.                                                                                              |
| (n) | Plant: `import { createHash } from "node:crypto"` used in `MemoryHost.ts`                                | **exit 1:** `node:crypto is imported in memory.js but is not included in deps.onlyImport option.`                                                                                                                              |
| (v) | Plant: `import { expect } from "@effect/vitest"` used in `MemoryHost.ts`                                 | **exit 1:** `@effect/vitest is imported in memory.js but is not included in deps.onlyImport option.`                                                                                                                           |

Every build warned that tsdown's next minor drops TypeScript 7.0, as in the lanes before. In a folder outside the
worktree, Volta picked Node 22; the trial forced Node 26 through `PATH` (the builder does the same for `pnpm pack`
and the tutorial run).

Not run: `CodeHostGitHub.try.integration.test.ts` (an owner's try, no CI), the whole test suite, the low-end run.

### The bar, line by line, for this package

| Line                        | Met by                                                                                      |
| --------------------------- | ------------------------------------------------------------------------------------------- |
| 1, effect peer              | `peerDependencies.effect: "catalog:peers"` (`^4.2.0`). Already in the low-end run and LE12. |
| 2, test libraries           | `vitest` and `@effect/vitest` leave the peers; nothing shipped imports them (plant (v)).    |
| 3, source ships             | `files` below, `docs` kept (the ticket's comment); the rename; T6.                          |
| 4, tsdown                   | The recipe; T5. No knip, no custom dist check.                                              |
| 5, runtime                  | One `neutral` block; `engines.node` goes.                                                   |
| 6, `/test` entries          | `./test` leaves `exports`; callers use `./memory`.                                          |
| 7, pnpm only                | codehost has no guard; `prepack` is `tsdown`.                                               |
| 8, manifest tests go        | K1 deleted; K3's manifest read narrowed to `exports` (doubt 2).                             |
| 9, no pack-and-install test | codehost has none.                                                                          |
| 10, pkg.pr.new              | Dropping `private` puts codehost in `./kalfa/*`'s list.                                     |

## The shape

### Slice 1: the law suite becomes test support

`git mv` each of these to `<name>.test-support.ts`, in `src/`: `AccessGrantTest`, `ChangeRequestTest`,
`ClosingTest`, `CodeHostTest`, `CommentTest`, `HostCommitTest`, `HostSettingsTest`, `IssueCommentTest`, `IssueTest`,
`PostCheckTest`, `ReviewCheckTest`, `WatchTest`; and `src/internal/lawTally.ts` to
`src/internal/lawTally.test-support.ts`. Every import follows (43 files, about one line each; T5 did it with one `sed`
per name over `"/<Name>.ts"`).

- Doc comments that name the entry change in shipped files only: `src/index.ts` line 6 ("and the laws every host
  adapter passes are `@kalfa/codehost/test`" goes) and `src/HostCommit.ts` line 8 ("the laws of `/test` pin it"
  becomes "the package's shared laws pin it"). `lawTally`'s own comment says "each suite of the shared laws". The
  test files' comments that say "of `/test`" (about 30 lines) may stay or be reworded; they do not ship. Builder's
  pick; I lean reword the few in the renamed files' headers only.
- `src/MemoryHost.ts`'s header and the root `.oxlintrc.json` messages name `*Test.ts` files as allowed importers of
  `/memory`. That rule is shared by every kalfa package and still true; no edit.
- Run `code-graph kalfa/codehost --unreachable` (git's review ran it): a type re-export of `CodeHostTest` that only
  K3's namespace import kept alive may now show as unused. Drop what it names.

### Slice 2: the build swap

`kalfa/codehost/package.json`, as a sketch; both export maps written by tsdown (T3's output):

```jsonc
{
  "name": "@kalfa/codehost",
  "version": "0.0.0",
  "type": "module",
  "description": "Read a change request from a code host, write to it, and ask it for an access grant: three services, a host held in memory for tests, and a host over GitHub.",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/codehost",
  },
  "scripts": {
    "build": "tsdown",
    "prepack": "tsdown",
    "test": "vitest run --exclude '**/*.{integration,visual,repo}.test.*'",
    "typecheck": "tsc --noEmit -p .",
  },
  "files": ["dist", "docs", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"],
  "exports": {
    ".": "./src/index.ts",
    "./github": "./src/github/CodeHostGitHub.ts",
    "./memory": "./src/MemoryHost.ts",
    "./package.json": "./package.json",
  },
  "publishConfig": {
    "access": "public",
    "exports": {
      ".": "./dist/index.js",
      "./github": "./dist/github.js",
      "./memory": "./dist/memory.js",
      "./package.json": "./package.json",
    },
  },
  "dependencies": {
    "@kalfa/config": "workspace:*",
    "@kalfa/diagnostics": "workspace:*",
    "@kalfa/git": "workspace:*",
  },
  "peerDependencies": {
    "@kalfa/github": "workspace:^",
    "effect": "catalog:peers",
  },
  "peerDependenciesMeta": {
    "@kalfa/github": { "optional": true },
  },
  "devDependencies": {
    "@arethetypeswrong/core": "catalog:",
    "@effect/vitest": "catalog:",
    "@kalfa/github": "workspace:*",
    "@kalfa/quality": "workspace:*",
    "@types/node": "catalog:",
    "effect": "catalog:",
    "graphql": "16.15.0",
    "publint": "catalog:",
    "tsdown": "catalog:",
    "typescript": "catalog:",
    "vitest": "catalog:",
  },
}
```

- **Gone:** `private`, `engines`, `./test`, the peers `vitest` and `@effect/vitest` and their meta.
- **Changed:** `description` drops "and the laws every host adapter passes" (it ships in the manifest; the new text
  above is a sketch). The `@kalfa/github` peer goes from `workspace:*` to `workspace:^`.
- **Added:** `license`, `repository` (npm's trusted publishing checks it), `files`, `publishConfig.access`, and the
  three build tools.
- **`graphql: "16.15.0"`** stays as it is: a dev pin outside the catalog, the same as github's (Findings 1).
- **Files added:** `tsdown.config.ts` (the recipe at the top); `tsconfig.build.json`, main's `kalfa/git` file byte for
  byte (`extends ./tsconfig.json`, `include: ["src"]`, `exclude` the two test globs); `LICENSE`, `kalfa/github/LICENSE`
  byte for byte (MIT, `Copyright (c) 2026 kamp-us`). `tsconfig.json`'s `include` becomes
  `["src", "tsdown.config.ts", "vitest.config.ts"]`.
- **No `turbo.json`.** The root's tasks need nothing more; git and ledger have none.
- **`pnpm install`** rewrites the lockfile: codehost gains the three tools, its peer specs change.

### Slice 2, the laws in `src/Package.test.ts`

- **K1 is deleted** (bar line 8). What it held that is not the publish shape is held elsewhere: which kalfa packages
  codehost may import, Ledger and Permissions included, is `layer-rules.json`'s `kalfa-codehost` row (lint:layers)
  and `boundary-rules.json`; what the tarball holds is the build.
- **K3** reads `exports` through a narrow decode (doubt 2), drops the `./test` row and the `CodeHostTestEntry`
  import, and keeps its other rows. Its plant list loses "export `writerOf` from `/test`".
- **The header** says what git's header says: what the package publishes, and which packages it may import, is held by
  its build and the layer rules, not here. The `QUALITY`, `devOnly`, `Manifest` and `part` helpers go with K1 if
  nothing else uses them.
- K2, CR8, PC8, HS8, CW7 unchanged.

### Slice 3: release notes and docs

- **Changesets** (doubt 1): delete the three `codehost-*.md` notes and add `.changeset/kalfa-codehost-first-release.md`:

  ```md
  ---
  "@kalfa/codehost": minor
  ---

  First release: read and write a code host with Effect, in the host's own words. Read change requests, reviews,
  checks, issues, issue comments, closing issues and host settings; make a commit with no clone, comment, open and
  close change requests, post checks, and ask for an access grant. A host held in memory for tests (`/memory`), and a
  host over `@kalfa/github` (`/github`).
  ```

- **README, Install:** "`npm install @kalfa/codehost effect`", and "`npm install @kalfa/github` only for
  `@kalfa/codehost/github`". `effect` is a peer, 4.2 or later in 4.x; `@kalfa/github` is an optional peer that only
  `/github` needs. "The package imports no Node module, and its build checks that." The Node 26 line, the 4.1.3 pin,
  the `vitest` peers line, the "not on npm yet" paragraph with its pack loop, and the `tsx` paragraph go. The
  `@kalfa/codehost/test` paragraph under the entry table goes; the table already names the three entries.
- **`docs/tutorials/first-read.md`** lines 6 to 30: ledger's shape. "You need Node 26 or newer, npm, and a terminal";
  `npm install @kalfa/codehost @kalfa/git effect` (the tutorial imports `@kalfa/git/CommitId` and `/Ref` itself);
  "Node 26 runs a TypeScript file as it is"; each `npx tsx host.ts` becomes `node host.ts`.
  `docs/tutorials/index.md` line 12: "Node 26 or newer and npm".
- **`docs/reference/laws.md`** deleted (doubt 3); its row in `docs/reference/index.md` goes.
  `docs/reference/CodeHost.md` line 55: "For this package's own adapters." in place of the link.
- **`docs/explanation/about-one-contract.md`** "One suite of laws": the laws live in the package's own tests, which
  run them on the memory host and the GitHub host; nothing about `@kalfa/codehost/test`.
- **`docs/how-to/connect-to-github.md`** line 6 to 7: "Install `@kalfa/github` beside this package" stays; "Build its"
  stays (it means build the service). No edit unless the builder finds a pack step.
- No new word.

## One value traced through

1. A builder adds `import { expect } from "@effect/vitest"` to `src/MemoryHost.ts`, for a quick check. `tsc` passes
   (it is a dev dependency) and every test passes.
2. `pnpm build` (or `pnpm pack`, or 3198's pkg.pr.new pack on the pull request): tsdown emits `dist/memory.js` with
   that import. `onlyImport` is `@kalfa/config`, `@kalfa/diagnostics`, `@kalfa/git`, `@kalfa/github`, `effect`, and
   the build exits 1: `@effect/vitest is imported in memory.js but is not included in deps.onlyImport option.`
   (plant (v)).
3. Before this change, `@effect/vitest` was a peer, so the same import would have built and shipped a test runner
   import to every caller of `/memory`.

## Laws

The publish shape is held by the build (B1 to B4, as in 3200 and 3202), proven by plants the builder runs for the
pull request. K3 is a test.

| Law                    | Kind                | What it says                                                                                           | Plant that turns it red                                                                                                                                                                                  |
| ---------------------- | ------------------- | ------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1                     | build (`pnpm pack`) | A built `.js` or `.d.ts` imports only the package's own dependencies and peers, and no `node:` module. | (h) `@kalfa/github` out of the peers. (g) `@kalfa/git` out of the dependencies. (n) `node:crypto` used in `MemoryHost.ts`. (v) `@effect/vitest` used in `MemoryHost.ts`. All tried.                      |
| B2                     | build               | publint: published `exports` point at files that exist.                                                | Drop `dist` from `files`.                                                                                                                                                                                |
| B3                     | build               | Published `exports` point at `dist/` only, under the names `.`, `./memory`, `./github`.                | Hand-edit `publishConfig.exports["./memory"]` to `./src/MemoryHost.ts`: the next build rewrites it (show the diff). The array-form `entry` gives no red, only a manifest diff (git's review, finding 1). |
| B4                     | build               | attw: every entry has types it can resolve.                                                            | Set `dts: false`.                                                                                                                                                                                        |
| T                      | type                | `tsdown.config.ts` type-checks under the package's `tsc`.                                              | Read `pkg.dependencies` straight off the JSON import, past the `manifest` type.                                                                                                                          |
| K3                     | test (scenario)     | Each entry point in `exports` has a row, and gives exactly its own names.                              | (e) add `"./extra": "./src/Author.ts"` to `exports` with no row: red. (k) export one more name from `MemoryHost.ts`: red.                                                                                |
| K2, CR8, PC8, HS8, CW7 | test                | Unchanged.                                                                                             | As today.                                                                                                                                                                                                |
| LE11, LE12             | test (low-end run)  | Unchanged: codehost is listed, and now peers from `catalog:peers`.                                     | Drop codehost from `kalfa/effect-peers/4.2.0`'s devDependencies: LE11 names it `PeerNotRunAtLowEnd`.                                                                                                     |

No law checks that `src/` ships without its law suite or that `LICENSE` is there: `files` and npm's own rule hold them,
and the bar rules out a manifest or tarball test. The pull request shows T6's listing as evidence.

## Generators

None of these laws draws generated inputs: each reads one real thing (the built output, one module's exports, the
workspace), so there is no space of inputs to sample. B1's classes, each named in a plant above, each passing `tsc` and
the tests and reaching `onlyImport`:

- (h) a kalfa package that is an optional peer, imported by one entry only;
- (g) a kalfa package that is a plain dependency, imported by two entries, from `.js` and `.d.ts`;
- (n) a Node built-in under `neutral`;
- (v) a test runner that is a dev dependency.

K3's classes: (e) an entry with no row; (k) an entry with one name too many.

## Files

| File                                                                   | Change                                     | Product lines expected       |
| ---------------------------------------------------------------------- | ------------------------------------------ | ---------------------------- |
| `kalfa/codehost/src/{12 law files}Test.ts`, `src/internal/lawTally.ts` | Renamed `*.test-support.ts`                | 0                            |
| 43 test, test-support and law files under `kalfa/codehost/src`         | One import line each                       | 0                            |
| `kalfa/codehost/src/index.ts`, `src/HostCommit.ts`                     | One doc comment line each                  | 2                            |
| `kalfa/codehost/tsdown.config.ts`                                      | New, the recipe                            | about 25                     |
| `kalfa/codehost/tsconfig.build.json`                                   | New, git's file                            | 0                            |
| `kalfa/codehost/tsconfig.json`                                         | `include` gains `tsdown.config.ts`         | 0                            |
| `kalfa/codehost/package.json`                                          | As sketched; export maps written by tsdown | 0 (config, about 35 changed) |
| `kalfa/codehost/LICENSE`                                               | New, github's text                         | 0                            |
| `kalfa/codehost/src/Package.test.ts`                                   | K1 out, K3 narrowed, header                | 0 (about 90 out, 5 in)       |
| `kalfa/codehost/README.md`                                             | Install section, `/test` paragraph         | 0                            |
| `kalfa/codehost/docs/tutorials/{first-read,index}.md`                  | Install from npm, run with Node            | 0                            |
| `kalfa/codehost/docs/reference/{laws,index,CodeHost}.md`               | `laws.md` deleted, one row, one line       | 0                            |
| `kalfa/codehost/docs/explanation/about-one-contract.md`                | One paragraph                              | 0                            |
| `.changeset/codehost-{closing-issues,issue-comments,issue-reads}.md`   | Deleted                                    | 0                            |
| `.changeset/kalfa-codehost-first-release.md`                           | New                                        | 0                            |
| `pnpm-lock.yaml`                                                       | From `pnpm install`                        | 0                            |

## Size

1. **Laws (about 0.5 agent hours).** K1 deleted, K3 narrowed with its `./test` row gone, header rewritten; committed
   first. K3's plants (e) and (k) shown red. K1 is a deletion, so nothing goes red on its own.
2. **The law suite becomes test support (about 0.5 agent hours).** The 13 `git mv`s, the imports, the two shipped
   doc comments, `code-graph kalfa/codehost --unreachable`. Tests by path for the renamed suites' runners
   (`MemoryHost.test.ts`, `MemoryClosing.test.ts`, `github/CodeHostGitHub.test.ts`, `github/Grants.test.ts`). Lands
   whole.
3. **The build swap (about 1 agent hour).** `pnpm install` with the new dev dependencies, `tsdown.config.ts`,
   `tsconfig.build.json`, the manifest, `LICENSE`, the `tsconfig` include. Run `pnpm build` and `pnpm pack` (Node 26
   forced through `PATH` if Volta picks another), then B1's four plants and B2 to B4 again for the evidence. Lands
   whole with slice 2.
4. **Release notes and docs (about 0.75 agent hours).** The note swap, the README, the tutorial, the three reference
   edits, the explanation paragraph. Run the tutorial once against packed tarballs of codehost, git, config and
   diagnostics (npm has none yet) with Node 26, and paste what it prints.
5. **Before the pull request opens.** Main merged into the branch (git's #3286 must be in; the lead's stack call).
   `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost --filter=@kalfa/effect-peers-4.2.0`,
   `pnpm lint`. The body closes 3204, shows T6's listing and the plant table, and ends with the owner's steps below.
   Post a short 3181 note only if something new turned up (so far: nothing beyond git's and ledger's notes).

The pull request ends with:

> **Owner's first release of `@kalfa/codehost`**
>
> 1. Hand publish, after `@kalfa/diagnostics`, `@kalfa/config`, `@kalfa/git` and `@kalfa/github` (codehost depends
>    on the first three and peers the fourth), once 3198 has merged and its version pull request has made `0.1.0`:
>    from a checkout at that merge (`git switch --detach <sha>`, `pnpm install --frozen-lockfile`), run
>    `pnpm --filter @kalfa/codehost publish --access public --no-git-checks`. Check that the packed dependencies name
>    the versions just published and the peer reads `^0.1.0` for `@kalfa/github`.
> 2. On npmjs.com, `@kalfa/codehost`'s Settings, Publishing: add the GitHub Actions trusted publisher (organization
>    `kamp-us`, repository `tea-fabrika`, workflow `publish.yaml`, environment `npm`), then dispatch `publish` once.
>    Until it is set, a CI publish of this package fails with 403 and uses no version.

## Words

None new. "Published package" (`kalfa/GLOSSARY.md`) covers codehost.

## What this cannot tell us

- The trial built against this branch's `@kalfa/git`, which is still private with source exports. Main's git exports
  the same five entries codehost imports, so the build should not change after the merge, but that build is untried.
- No workerd run (the bar says none yet). `neutral` proves no `node:` import; a Node global would still pass (3181's
  first note).
- The whole test suite and the low-end run were not run on the renamed files; T5 ran `tsc` and two test files.
- A shipped entry that type-imports a test-support file still builds clean (3181's known gap). codehost will have 42 test-support
  files, so more ways in; no new guard here.
- K3's narrow decode (doubt 2) and the note fold (doubt 1) are untried.

## Open questions

For the lead, not the owner: doubts 1 to 3 above, and the stack rebase onto main before merge. The license (MIT,
holder `kamp-us`) is the same file the sibling lanes ship.

Each call, with how sure I am: one `neutral` block, three object entries (95%, tried); git's `tsconfig.build.json`
(95%, tried: needed); rename the 12 law files and `lawTally.ts` to test support (95%, tried, the settled rule);
`@kalfa/github` an optional peer at `workspace:^` (85%, 0048, ledger's call, tried pack); `vitest` and
`@effect/vitest` leave the peers (95%, tried); K1 deleted (95%, bar line 8); K3 narrowed (75%); note fold (80%);
`laws.md` deleted (75%); no list edit for publish, pkg.pr.new or LE12 (90%); no `turbo.json` (85%).

## Findings

1. **`graphql` is pinned outside the catalog in codehost too.** `kalfa/codehost/package.json` has
   `"graphql": "16.15.0"` in devDependencies, where [0051](../decisions/0051-every-version-lives-in-the-catalog.md)
   wants `catalog:`. 3202's plan found the same in github. A dev dependency, so it never ships.
2. **`CodeHost.make` and `AccessGrant.make` are documented "for an adapter's author", but no outside author can write
   a full adapter.** `writerOf` lives in a file no entry exports (`docs/reference/laws.md`, "An adapter's side"), and
   after this change the laws an adapter must pass are not published either. The root still exports both `make`s
   (K3's root rows). Whether they stay public is a design call for a later minor, not this ticket.
3. **The array-form `entry` gap holds here too.** codehost's `memory` and `github` keys differ from their file names,
   as git's did; an array `entry` would build clean and rename both exports (git's review, finding 1). The CI check that
   fails on a changed `package.json` after the build belongs to 3198's job.
