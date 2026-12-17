# Plan: ticket 3203, @kalfa/markdown is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3203. Version: today's tooling (`kalfa/`). Decided design: lines 1
to 10 of the readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696) and its two
notes from the first package (3181's later comments). The pattern is ticket 3199, `@kalfa/diagnostics`
(https://github.com/kamp-us/tea-fabrika/pull/3240, plan `3199-diagnostics-ready-PLAN.md`). This plan copies 3199 and
says only where markdown differs. Stacked on `umut/t3199-diagnostics-ready`, so the tsdown, publint and attw catalog
pins and the `peers` catalog are already on the base.

Tried in the worktree and reverted, every claim marked **tried**: tsdown 0.23.8 (rolldown 1.3.4), publint 0.3.25,
`@arethetypeswrong/core` 0.18.5, effect 4.2.0, typescript 7.0.2, pnpm 12.16.1. npm's latest tsdown is still 0.23.8.

```ts
// The recipe for markdown (tried): 3199's, byte for byte, with two entries. The build fails on its first run until
// tsdown's `onlyImport` accepts `@types/mdast` for the `mdast` import in `Markdown.d.ts` (the patch below).
export default defineConfig({
  entry: ["src/Frontmatter.ts", "src/Markdown.ts"],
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

- **3199's recipe holds for markdown with one gap, in tsdown.** `Markdown.d.ts` says `import { Root } from "mdast"`,
  and the package that gives `mdast` is `@types/mdast`. tsdown already maps `mdast` to `@types/mdast` when it decides
  what to keep external in a `.d.ts`, but its `onlyImport` check does not, so the build fails:
  `mdast is imported in Markdown.d.ts but is not included in deps.onlyImport option.` (tried). Fix: a `pnpm patch` on
  tsdown that lets a `.d.ts` import `x` when `@types/x` is listed, plus the upstream issue the same day. The recipe
  stays 3199's. Fallback, tried green: a 4-line helper in the config.
- **All five dependencies stay in `dependencies`, `@types/mdast` included.** The published `Markdown.d.ts` imports it,
  which is the bar's own rule (line 4: "a type a published `.d.ts` imports is a real dependency"). Moving it to dev
  dependencies fails the build (tried, once the gap is closed).
- **Every dependency is neutral.** The four runtime packages stay external (`neverBundle`), so the build does not read
  them. A separate scratch build bundled all of them under `neutral` (tried): no `node:` import. The only `Buffer`
  use is yaml's binary tag, guarded by a `typeof` check, with `atob` as the other path.
- **No catalog change.** The dependencies pack as the catalog's exact pins (`yaml: 2.9.1` and so on), the way demlik
  publishes `@demlik/tea`'s dependencies. Only `effect` moves, to `catalog:peers` (`^4.2.0`, tried). Markdown is
  already in `kalfa/effect-peers/4.2.0`'s list, and the low-end repo law passes with the new peer (tried, 2 of 2).
- **License: MIT, and this package sets the pattern.** Neither main nor 3199 has one. The manifest gets
  `"license": "MIT"`, and `kalfa/markdown/LICENSE` holds the MIT text with `Copyright (c) 2026 kamp-us`. npm packs
  `LICENSE` without it being in `files` (tried). P2, the law that no file names this repo, then fails on two lines that
  must name it, so it learns to skip exactly those two.
- **The two known gaps, checked on markdown's source.** No Node global: `process`, `Buffer`, `__dirname`, `require`
  and `global` appear nowhere in `Frontmatter.ts` or `Markdown.ts`. No shipped entry imports a `*.test-support.ts`
  file. The test-support gap is real here too: a planted `export *` from `Markdown.test-support.ts` packs clean and
  ships `dist/*.test-support.*` (tried), since those files import only `effect` and the package's own modules.

## Doubts first

Each is my call under 80%. The lead can flip one without touching the rest.

1. **A `pnpm patch` on tsdown over a config helper (70%).** The repo's rule is "never wait on upstream: patch with
   `pnpm patch` and file the issue the same day" (the design reference). A patch keeps every package's config the
   same as the recipe, and it can tell a `.d.ts` from a `.js`: a `.js` that imports `mdast` at run time must still fail,
   since `@types/mdast` has no code. The helper (tried) cannot: it adds `mdast` to `onlyImport` for both. The helper's
   gain: nothing to rebase when tsdown is bumped. The patch is untried; if it will not apply cleanly, the builder
   takes the helper (sketched below) and says so.
2. **Exact pins ship, not ranges (75%).** Our base, demlik, ships `@demlik/tea`'s dependencies as exact pins from the
   default catalog and ranges only for peers (its `catalogs.peers` comment: "a peer range is a promise to consumers").
   The wider npm habit is `^` (mdast-util-gfm asks for `mdast-util-from-markdown: ^2.0.0`). The cost of exact: a user
   who also has `yaml@2.9.2` gets a second copy, and a fix in a dependency reaches users only with our release. Both
   are small for a 0.1.0 with one first user, and a later release can widen them. If the lead wants ranges, they go
   in `catalogs.peers` beside effect (its comment widened to "the ranges a published package asks for"), and the
   effect-peers check only reads effect's family there, so nothing else changes.
3. **Diagnostics gets the same license in this pull request (65%).** The owner's MIT pick covers every published kalfa
   package, and 3240's body still lists "pick the license" as owner step 1. Without this, diagnostics' first release
   (the same 3198 run) ships with no license. It costs `LICENSE`, one manifest line and the same `LICENSE` arm in D12.
   The other way: a two-line follow-up ticket that must land before 3198's first publish.
4. **The "not on npm yet" lines go now (75%).** npm shows the README of the version it holds, so a `0.1.0` README that
   says "it is not on npm yet" is wrong for as long as 0.1.0 is the latest. Between merge and the hand publish, the
   README's `npm install` fails for anyone who tries; pkg.pr.new's preview (3198) covers that window.

## What I read

- **Ticket, bar and the pattern.** 3203; 3181's answer and both notes after 3199; 3199's plan, ticket comments,
  3240's body and its four review comments; `kalfa/diagnostics/{tsdown.config.ts,package.json,tsconfig.json}` and
  `src/Package.test.ts` (D12's `readable`).
- **Decisions.** [0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md),
  [0051](../decisions/0051-every-version-lives-in-the-catalog.md),
  [0098](../decisions/0098-each-package-owns-its-own-parts.md). `rg -il` over decisions, glossaries, patterns and
  runbooks for "licen", "publish" and "range / exact pin / caret": no license or dependency-range ruling exists. The
  publish hits (0110, 0092, 0058, 0039, pattern docs) are about other things. `kalfa/GLOSSARY.md` already has
  "Published package" from 3199.
- **The package.** `package.json`, `rslib.config.ts`, both tsconfigs, `src/Frontmatter.ts`, `src/Markdown.ts`, the
  imports of both test-support files, `Package.test.ts`, `README.md`, `GLOSSARY.md`, `docs/` (the tutorial's install
  lines).
- **tsdown 0.23.8, installed source** (`dist/deps-*.mjs`): the `onlyImport` check matches
  `parsePackageSpecifier(source)[0]` against the list and nothing else. The external check a few lines on maps a
  `.d.ts` import to `getTypesPackageName(id)` (`@types/<name>`, `@scope/x` to `@types/scope__x`) and keeps it external
  if that name is a dependency. So tsdown knows the mapping and uses it in one place but not the other.
  `gh search issues --repo rolldown/tsdown` for "onlyImport" finds nothing.
- **Who else uses these dependencies.** `kalfa/config` (the mdast ones, as dev dependencies only), `kalfa/records`,
  the frozen `programs/markdown`. Nothing changes in the catalog, so none of them moves. Nothing outside
  `effect-peers` depends on `@kalfa/markdown`.
- **demlik** (our base): `@demlik/tea` 0.39.0 on npm has `dependencies` `{ "fossil-delta": "2.0.0",
  "@standard-schema/spec": "1.1.0" }`, exact, and `license: MIT`; its root `LICENSE` is MIT.

## How others do it

- **Effect** ships `license: MIT`, `src/`, and maps with `sourcesContent`; effect 4 has no runtime dependencies, so it
  says nothing on pins.
- **unified / mdast** packages ask for `^` ranges and depend on `@types/mdast` in `dependencies`, for the same reason
  we do: their `.d.ts` names its types (mdast-util-from-markdown's own `dependencies` list `@types/mdast`).
- **demlik**: exact pins for dependencies, ranges for peers (above). We follow our base.
- **npm** packs `LICENSE` (any case, any extension) whatever `files` says (npm's `files` docs; tried with pnpm pack).
- **MIT text**: the SPDX `MIT` text, as demlik's and `.agents/skills/diataxis/LICENSE` hold it, with the year and
  holder line changed.

## What the trial proved

Run in the worktree: the recipe, the manifest below, `pnpm exec tsdown`, `pnpm pack`, the package's tests, then every
change reverted and `pnpm install --offline` run again. The shell had Node 22.22.3 (the repo asks for 26.13.0); tsdown
warned and ran.

| #   | What was tried                                                                                    | Result                                                                                                                                                                 |
| --- | ------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | 3199's recipe as is                                                                               | exit 1: `mdast is imported in Markdown.d.ts but is not included in deps.onlyImport option.`                                                                            |
| M2  | M1 with the helper (below) adding `mdast`                                                         | exit 0; `✔ [attw] No problems found`, `✔ [publint] No issues found`. 2 `.js`, 2 `.d.ts`, 4 maps.                                                                       |
| M3  | Imports in `dist/`                                                                                | `effect`, `yaml`, `mdast-util-from-markdown`, `mdast-util-gfm`, `micromark-extension-gfm`, and `mdast` (types only).                                                   |
| M4  | `pnpm pack`, tarball read                                                                         | `LICENSE`, `README.md`, `package.json`, 8 `dist` files, `src/Frontmatter.ts`, `src/Markdown.ts`, 15 `docs` files. No test or test-support file.                        |
| M5  | Each map's `sources`, inside the unpacked tarball                                                 | all 4 are `../src/<Name>.ts`, and each file exists; the `.js.map` files keep `sourcesContent`.                                                                         |
| M6  | Packed manifest                                                                                   | `exports` at `./dist/<Name>.js` only; peer `effect: ^4.2.0`; `dependencies` as the catalog's exact pins; `license: MIT`; `access: public`; no `private`, no `engines`. |
| M7  | Plant: `@types/mdast` moved to `devDependencies`                                                  | exit 1: `mdast is imported in Markdown.d.ts`.                                                                                                                          |
| M8  | Plant: `yaml` moved to `devDependencies`                                                          | exit 1: `yaml is imported in Frontmatter.js`.                                                                                                                          |
| M9  | Plant: `import { readFileSync } from "node:fs"` in `Markdown.ts`                                  | exit 1: `node:fs is imported in Markdown.js`.                                                                                                                          |
| M10 | Plant: `export * from "./Markdown.test-support.ts"` in `Markdown.ts`                              | **exit 0**, attw and publint clean; `dist/` gains both test-support modules (the known gap).                                                                           |
| M11 | Scratch build, every dependency bundled, `neutral`, only `effect` allowed                         | exit 0; no `node:` import; yaml's browser build guards `Buffer` with `typeof`.                                                                                         |
| M12 | `tsc --noEmit -p .` with `tsdown.config.ts` in `include`; oxlint; oxfmt                           | all clean.                                                                                                                                                             |
| M13 | `Package.test.ts` on the new manifest and a `LICENSE`                                             | P1 fails (string exports), P2 fails (`LICENSE holds kamp-us`), P3 and P4 pass.                                                                                         |
| M14 | `vitest run --project repo kalfa/effect-peers/4.2.0/src/LowEnd.repo.test.ts` with `catalog:peers` | 2 pass.                                                                                                                                                                |

3199's T6 to T17 (publint, attw, `devExports`, `neverBundle`, `pnpm pack` running `prepack`) were not run again; the
builder runs B2 and B3's plants as evidence.

### The bar, line by line, for this package

| Line                        | Met by                                                                                                                             |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 1, effect peer              | `peerDependencies.effect: "catalog:peers"`, packs as `^4.2.0` (M6); already in the low-end run (M14).                              |
| 2, test libraries           | No shipped entry imports vitest or `@effect/vitest`; `neverBundle` with `onlyImport` fails the build if one does.                  |
| 3, source ships             | `files` below; M4, M5.                                                                                                             |
| 4, tsdown                   | The recipe and the patch; M1 to M9. `@types/mdast` stays a dependency (M7).                                                        |
| 5, runtime                  | `neutral` for both entries, no `node` block; `engines.node` goes. No Node global (checked by reading). Dependencies neutral (M11). |
| 6, `/test` entries          | None.                                                                                                                              |
| 7, pnpm only                | No guard; `prepack` is `tsdown`.                                                                                                   |
| 8, manifest tests go        | P1 deleted.                                                                                                                        |
| 9, no pack-and-install test | None here.                                                                                                                         |
| 10, pkg.pr.new              | Dropping `private: true` lists it; 3198 adds the step.                                                                             |

## The shape

### The tsdown patch (sketch, untried)

`pnpm patch tsdown@0.23.8`, one hunk in `dist/deps-*.mjs`'s `generateBundle`, registered in `patchedDependencies`
with a comment naming the upstream issue and "drop at the release that carries it", as the Alchemy patches are:

```js
// Sketch. Before:
if (matchPattern(parsePackageSpecifier(source)[0], onlyImport)) continue;
// After: a type file may import `x` when `@types/x` is listed, the same mapping tsdown's external check uses.
const name = parsePackageSpecifier(source)[0];
if (matchPattern(name, onlyImport)) continue;
if (/\.d\.[cm]?ts$/.test(chunk.fileName) && matchPattern(getTypesPackageName(name), onlyImport))
  continue;
```

The upstream issue (rolldown/tsdown), filed by the builder before the pull request opens: one repro, `@types/mdast`
in `dependencies`, `import type { Root } from "mdast"` exported from an entry, `deps.onlyImport` from the manifest,
and M1's error.

The fallback, if the patch cannot be made to apply (tried, M2):

```ts
// A type package `@types/x` is imported as `x` in a `.d.ts` (`@types/scope__x` as `@scope/x`); tsdown's onlyImport
// does not map it (upstream issue link). Goes when tsdown does.
const depended = Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies });
const typesOf = (name: string): ReadonlyArray<string> =>
  name.startsWith("@types/")
    ? [name.slice("@types/".length).replace(/^(.+)__(.+)$/u, "@$1/$2")]
    : [];
// deps: { neverBundle: true, onlyImport: [...depended, ...depended.flatMap(typesOf)] }
```

### `kalfa/markdown/package.json`

```jsonc
// Sketch of the result; tsdown writes both export maps (3199's T16).
{
  "name": "@kalfa/markdown",
  "version": "0.0.0",
  "type": "module",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/markdown",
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
  "files": ["dist", "docs", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"],
  "exports": {
    "./Frontmatter": "./src/Frontmatter.ts",
    "./Markdown": "./src/Markdown.ts",
    "./package.json": "./package.json",
  },
  "publishConfig": {
    "exports": {
      "./Frontmatter": "./dist/Frontmatter.js",
      "./Markdown": "./dist/Markdown.js",
      "./package.json": "./package.json",
    },
    "access": "public",
  },
  "dependencies": {
    "@types/mdast": "catalog:",
    "mdast-util-from-markdown": "catalog:",
    "mdast-util-gfm": "catalog:",
    "micromark-extension-gfm": "catalog:",
    "yaml": "catalog:",
  },
  "peerDependencies": {
    "effect": "catalog:peers",
  },
}
```

- **Gone:** `private`, `engines`, `@rslib/core`, `"!dist/.rsbuild"`, the `{ types, default }` objects.
- **Same as 3199:** `repository`, `publishConfig.access`, the `files` list (with `docs`, which P4 holds).
- **New beside 3199:** `license`.
- Delete `rslib.config.ts` and `tsconfig.build.json`; add `tsdown.config.ts` (the recipe, with 3199's comments);
  `tsconfig.json`'s `include` gains `"tsdown.config.ts"`.

### `kalfa/markdown/LICENSE`

The SPDX MIT text, holder line `Copyright (c) 2026 kamp-us`. No personal name (AGENTS.md: a license notice is the one
place an account name may appear).

### Package.test.ts

| Law                                                                                               | Fate                                   | Why                                                                                               |
| ------------------------------------------------------------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------- |
| P1 (the dependency list, one peer, no sibling package, the export lists, publishConfig's objects) | **Deleted**, with `QUALITY`, `devOnly` | Bar line 8, as 3199 deleted D11. It also fails on the string exports (M13).                       |
| P2 (no file names this repo; no source holds Records' words)                                      | Stays, narrowed                        | 0047's rule. It skips the manifest's `repository` and the license's copyright line, nothing else. |
| P3 (docs' code blocks compile)                                                                    | Stays                                  | Docs, not the manifest.                                                                           |
| P4 (four kinds, README links, `docs` in `files`)                                                  | Stays                                  | 3199's doubt 3: no tsdown check sees `docs/`. `Manifest` shrinks to `{ files }`.                  |

```ts
// Sketch: the file's text as P2 reads it. Two lines name this repo by design: the manifest's `repository`, since npm's
// trusted publishing refuses a package whose repository.url is not this repo, and the license's copyright line, which
// names the holder. Every other line of both files is read.
const readable = (file: string, text: string): string =>
  file === "package.json"
    ? JSON.stringify({ ...JSON.parse(text), repository: undefined })
    : file === "LICENSE"
      ? text
          .split("\n")
          .filter((line) => !line.startsWith("Copyright "))
          .join("\n")
      : text;
```

The header comment drops P1 and its plant, and says, as diagnostics' does, that the build holds what the package
publishes. If doubt 3 holds, diagnostics' `readable` gains the same `LICENSE` arm.

### README and the tutorial

- The README's entry-points table already names both entries (AC 7 met). No change to it.
- Remove the "It is not on npm yet. Until its first release, pack it ..." paragraph and its `sh` block (doubt 4).
- "The package runs on Node 26 or later." becomes: "It imports `effect` and its YAML and Markdown readers, never a
  Node module, and its build checks that, so it is not tied to Node."
- `docs/tutorials/first-frontmatter.md`: drop the sentence "Until the package is on npm, install the archive instead,
  as the README shows." Keep "Node 26 runs a TypeScript file as it is", which is about running the tutorial's `.ts`
  file (3240's review made the same call).

### The Changesets note

`.changeset/kalfa-markdown-first-release.md`:

```md
---
"@kalfa/markdown": minor
---

First release: read, write and set a Markdown file's frontmatter against a schema, and read its body into mdast's tree.
```

## One value traced through

1. A builder runs `pnpm pack` in `kalfa/markdown`. `prepack` runs tsdown. `onlyImport` is `effect`, `yaml`, the three
   mdast and micromark packages and `@types/mdast`.
2. `Markdown.ts`'s `import type { Root } from "mdast"` is erased in `dist/Markdown.js` and kept in
   `dist/Markdown.d.ts`. `neverBundle` keeps it as an import. Without the patch, `onlyImport` sees `mdast`, finds no
   such name, and fails (M1). With it, the chunk is a `.d.ts` and `@types/mdast` is listed, so it passes.
3. publint and attw read the tarball pnpm packs: clean (M2). pnpm writes `effect: ^4.2.0` and the exact dependency pins,
   adds `LICENSE`, and leaves the tests out (M4, M6).
4. A user on a Worker runs `npm install @kalfa/markdown effect`. npm brings the five dependencies; their bundler takes
   yaml's `default` (browser) build. `Frontmatter.read` runs with no Node module (M11). Their editor resolves
   `Document` through the installed `@types/mdast`.

## Laws

The publish shape is held by the build (bar lines 8 and 9). No law takes generated inputs: each reads the package's
own files at head, and no generated value says what a package ships.

| Law    | Kind                | What it says                                                                                                                         | Plant that turns it red                                                                                                                                                                    |
| ------ | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| B1     | build (`pnpm pack`) | A built `.js` or `.d.ts` imports only the package's own dependencies and peers, a type package counting for its module in a `.d.ts`. | `node:fs` in `Markdown.ts` (M9); `yaml` to dev dependencies (M8); `@types/mdast` to dev dependencies (M7).                                                                                 |
| B1t    | build               | A `.js` may not import a module whose only package is `@types/x`.                                                                    | A value import from `mdast` in `Markdown.ts` (for example `export * from "mdast"`), with the patch dropping its `.d.ts` test. Untried; the builder runs it.                                |
| B2     | build               | Published `exports` point at files that exist, `types` first.                                                                        | 3199's T11 and T13 plants.                                                                                                                                                                 |
| B3     | build               | Published `exports` point at `dist/` only.                                                                                           | 3199's T15 plant.                                                                                                                                                                          |
| P2     | test                | No file of the package names this repo, the manifest's `repository` and the license's copyright line aside.                          | Put the repo's name in `description` (red); put it in a non-copyright line of `LICENSE` (red, so `readable` skips one line, not the file); drop the `LICENSE` arm (red on the clean tree). |
| P3, P4 | test                | Unchanged.                                                                                                                           | As today; P4 also goes red if `docs` leaves `files`.                                                                                                                                       |
| T      | type                | `tsdown.config.ts` type-checks under the package's `tsc`.                                                                            | Read `pkg.dependencies` straight from the JSON import (TS2551, 3199's T18).                                                                                                                |

No law holds "no shipped entry imports a test-support file" or "no Node global" (M10 and 3199's T10): both are the
bar's known gaps, and markdown has neither today.

## Files

| File                                                                                         | Change                                                 | Product lines expected             |
| -------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------- |
| `kalfa/markdown/tsdown.config.ts`                                                            | New, the recipe                                        | about 20                           |
| `kalfa/markdown/package.json`                                                                | As sketched; partly written by tsdown                  | 0 (config, about 25 lines changed) |
| `kalfa/markdown/LICENSE`                                                                     | New, MIT                                               | 0 (21 lines of text)               |
| `kalfa/markdown/tsconfig.json`                                                               | `include` gains `tsdown.config.ts`                     | 0 (1 line)                         |
| `kalfa/markdown/rslib.config.ts`, `tsconfig.build.json`                                      | Deleted                                                | 0                                  |
| `kalfa/markdown/src/Package.test.ts`                                                         | P1 and its helpers out; P2's `readable` in             | 0 (about 45 out, 12 in)            |
| `kalfa/markdown/README.md`, `docs/tutorials/first-frontmatter.md`                            | Install lines (above)                                  | 0                                  |
| `patches/tsdown@0.23.8.patch`, `pnpm-workspace.yaml` (`patchedDependencies` and its comment) | New patch                                              | 0 (about 5 patch lines)            |
| `pnpm-lock.yaml`                                                                             | From `pnpm install`                                    | 0                                  |
| `.changeset/kalfa-markdown-first-release.md`                                                 | New                                                    | 0                                  |
| `kalfa/diagnostics/LICENSE`, `package.json`, `src/Package.test.ts`                           | Doubt 3 only: MIT, `license`, the `LICENSE` arm in D12 | 0 (about 25)                       |

## Size

1. **The tsdown patch (about 0.75 agent hours).** `pnpm patch tsdown@0.23.8`, the hunk, `pnpm patch-commit`, the
   workspace comment; file the upstream issue and put its link in the comment. Lands whole: diagnostics still builds
   clean (it lists no `@types/*`). If the patch fails, skip it and take the helper in slice 2.
2. **The build swap (about 1.5 agent hours).** The recipe, the manifest, `LICENSE`, the rslib files out, the tsconfig
   include, P1 out, P2 narrowed. Run `pnpm build`, `pnpm pack`, and B1, B1t, B2, B3 and P2's plants for the evidence.
   Lands whole: the package builds, packs and tests green, the peer at `catalog:peers`.
3. **Release notes (about 0.5 agent hours).** The Changesets note, the README and tutorial lines.
4. **Diagnostics' license (about 0.25 agent hours), if doubt 3 holds.** Its `LICENSE`, `license`, and D12's arm; its
   D12 plants again.
5. **Before the pull request opens.** Comment on 3181: the `@types` gap and its patch with the upstream link, so the
   next packages know a type package their `.d.ts` imports works.

The pull request ends with:

> **Owner's first release of `@kalfa/markdown`**
>
> 1. Hand publish, once 3198 has merged and its version pull request has made `0.1.0`: from a clean checkout of that
>    main commit, `pnpm install --frozen-lockfile`, then in `kalfa/markdown` run `pnpm publish` (npm login with 2FA;
>    `access` is in the manifest).
> 2. Within the same days, on npmjs.com, add the trusted publisher for `@kalfa/markdown`: this repository and 3198's
>    publish workflow file. A new entry expires if it has not published within 2 days. Until it is set, a CI publish
>    of this package fails with 403.

### Handoff for 3198

Nothing new beyond 3199's handoff: markdown is the second package without `private: true`, so the "not private" list
picks it up. Its note waits in `.changeset/`.

## Words

No new word. "Published package" is already in `kalfa/GLOSSARY.md`.

## What this cannot tell us

- The patch is a sketch; only the helper was tried. B1t is untried.
- The trial ran on Node 22.22.3, not the repo's 26.13.0. tsdown, publint and attw ran clean on it; the builder's run on
  26 is the one that counts.
- M11 shows the dependencies have no Node import today, at these exact pins. A later pin could add one, and the
  package's own build would not see it (`neverBundle` keeps them external). The first user's Worker is the real check.
- Whether exact pins cause the first user a duplicate copy depends on their tree, which I did not read.

## Open questions

None for the owner. The license is picked; every other call is above, with how sure I am.

## Findings

1. **tsdown's `onlyImport` ignores `@types/*` for a `.d.ts`.** tsdown 0.23.8 (npm's latest), `dist/deps-*.mjs`: the
   external check maps `mdast` to `@types/mdast`, the `onlyImport` check does not (M1). No upstream issue exists
   (`gh search issues --repo rolldown/tsdown onlyImport`: none). Slice 1 files it.
2. **Diagnostics has no license.** If doubt 3 is flipped, it needs a ticket that lands before 3198's first publish.
   3240's body still lists the license as an owner step, which is now answered.
3. **The repo itself has no license.** Each published package now carries MIT in its tarball, but the public repo's
   other code still has no reuse grant. That is the owner's call, apart from this ticket.
4. **P1 took the "no sibling package in dependencies" check with it,** as D11 did in diagnostics. `onlyImport` lets any
   listed dependency through, a `@kalfa/*` one included, so 0047's "usable alone" has no check on markdown's
   dependency list now. Nothing adds one today; markdown has none.
