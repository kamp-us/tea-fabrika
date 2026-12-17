# Plan: ticket 3200, @kalfa/config is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3200. Version: today's tooling (`kalfa/`). Decided design: lines 1
to 10 of the readiness bar (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696), with the two
notes the diagnostics trial added (https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7414568932 and
https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7414680451). Line 11, the docs, was ticket 3209
(closed). Stacked on ticket 3199's branch (https://github.com/kamp-us/tea-fabrika/pull/3240), whose plan,
`3199-diagnostics-ready-PLAN.md`, is the recipe this one copies. Installed on the base: effect 4.2.0,
`@effect/platform-node` 4.2.0, tsdown 0.23.8 (rolldown 1.3.4), publint 0.3.25, `@arethetypeswrong/core` 0.18.5,
esbuild 0.28.2, typescript 7.0.2. Every claim marked **tried** was run in the worktree and reverted, with the output
quoted.

```ts
// The recipe for config (tried, T3): kalfa/config/tsdown.config.ts. Diagnostics' file with config's 14 entries.
// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face, the same names as `exports`; `devExports` writes both export maps from it.
  entry: [
    "src/index.ts",
    "src/App.ts",
    "src/Cli.ts",
    "src/Codec.ts",
    "src/Files.ts",
    "src/JsonSchema.ts",
    "src/Load.ts",
    "src/Print.ts",
    "src/Reference.ts",
    "src/Setting.ts",
    "src/Snapshot.ts",
    "src/Sources.ts",
    "src/Toml.ts",
    "src/TomlParser.ts",
  ],
  // Every entry, Files, Load and Cli included: none imports a Node module once removeEmptyDir.ts is gone (T1, T3).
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

- **Every entry builds under `neutral`. No `platform: 'node'` block.** Files, Load and Cli take Effect's
  `FileSystem` and `Path` as services and import no Node module. The one Node import in the package is the dynamic
  `import("node:fs/promises")` in `src/internal/removeEmptyDir.ts`, and the neutral build fails on it (T1). With that
  one line out, all 14 entries build, and publint and attw are clean (T3).
- **That import also breaks a Worker today.** esbuild, set up for a browser-like target the way wrangler bundles,
  refuses to bundle the root entry: `Could not resolve "node:fs/promises"` in `removeEmptyDir.ts` (T7). The root
  reaches it through `SettingGroup.ts`, `internal/disk.ts` and `internal/removeEmptyDir.ts`. So the 2055 law (no
  `effect/cli` at load) is not the whole Worker story.
- **The fix is ticket 3234, folded in as slice 1.** effect 4.2.0's `FileSystem.remove` without `recursive` removes an
  empty folder in one `rmdir` and fails a full one as `DirectoryNotEmpty` (read in
  `@effect/platform-node-shared/src/NodeFileSystem.ts`, `removeFactory`, and `internal/utils.ts`). So
  `removeEmptyDir.ts` goes, `disk.ts` calls `fs.remove`, and nothing replaces the file. This pull request closes 3234
  too.
- **`sideEffects: false`, and a Worker bundle law.** The ticket's comment asks for both. The trial shows what the
  field does: a Worker that imports only `Setting` bundles 122 modules with it and 290 without it, and drops Ajv and
  the TOML parsers (T9). The CLI code is never in a Worker bundle, with or without it (T8), since 2055 took
  `effect/cli` out of the root's graph. New law W1 bundles the root as wrangler would and checks both.
- **The pack-and-install law goes, and with it the CI machinery that judged it.** `Package.integration.test.ts` and
  `test/consumer.{ts,mjs}` are deleted (line 9). So are `.github/ci/receipt.ts`, `receipt.repo.test.ts` and `list.ts`,
  and the "package receipt" and "package archive" steps in `.github/workflows/scheduled.yaml`. All of these exist only
  to keep the archive that law built. Left alone, main's integration leg would fail on a missing file.
- **License: MIT, with a `LICENSE` file in the package.** `"license": "MIT"` in the manifest, and
  `kalfa/config/LICENSE` with the MIT text, held by "the kalfa contributors".

## Doubts first

Each is my call under 80%. The lead can flip one without touching the rest.

1. **Fold 3234 in, rather than stack it as its own layer (70%).** This ticket cannot build green without 3234's
   change, and 3234 is small: one call in `disk.ts`, one file deleted, the memory stand-in's `remove` taught one
   case, and some law edits. The other way is a layer between 3199 and 3200 with its own plan, review and merge.
   That gives a cleaner history, but costs one more lane for about 2 agent hours of work. If the lead splits it, slice 1
   below is 3234's whole plan, and this branch rebases on it.
2. **W1 is a test in the package, not one-time evidence (70%).** The bar says no custom dist check and no
   pack-and-install test. W1 is neither: it bundles `src/`, not `dist/`, with esbuild, a standard tool already in the
   catalog. It runs in about a second. Two of its three plants are also caught elsewhere (L1, and tsdown's
   `onlyImport`), but the `sideEffects` plant is caught by nothing else. Without W1, a module that gains a top-level
   side effect, or a dropped `sideEffects` field, goes unseen. The other way: run the bundle once, put it in the
   pull request body, and add no law.
3. **The license holder is "the kalfa contributors", not "kamp-us contributors" (75%).** Diagnostics' D12 refuses
   any package file that says `kamp-us` (decision 1712: a kalfa package holds nothing specific to this repo). If
   diagnostics gets a LICENSE file too, the same wording passes there. "The Go Authors" and "the Node.js contributors"
   are the same style. If the lead wants the org named, D12 needs an exception like the one for `repository`.
4. **`kalfa/ci`'s `READ_FILES` loses `kalfa/config/README.md` (70%).** It is there only because P2 packed and
   installed the README. With P2 gone, no test reads it, so a README edit is docs only. The change is 3 lines in
   `kalfa/ci/src/DocsOnly.ts` and its row in `DocsOnly.test-support.ts`. The other way: leave it, which means a stale
   comment and some extra test runs on README edits.

## What I read

- **Ticket and neighbors.** 3200 and its two comments; the bar (3181's answer) and both trial notes on it; 3199's
  plan, pull request body and both reviews; 2055's ticket and pull request
  (https://github.com/kamp-us/tea-fabrika/pull/3254); 3234; the map's body (3179: the first outside user is a
  Cloudflare Worker deployed with wrangler).
- **Decisions.** [1712](../decisions/1712-kalfa-is-small-libraries-usable-alone.md) (D12's rule, the license holder),
  [0051](../decisions/0051-every-version-lives-in-the-catalog.md),
  [2563](../decisions/2563-each-package-owns-its-own-parts.md),
  [3196](../decisions/3196-kalfa-packages-reach-cloudflare-through-the-platform.md) (kalfa's outside user deploys with
  wrangler, so the Worker check bundles as wrangler does), [0018](../decisions/0018-cloudflare-only-through-alchemy.md)
  (holds for `next/` only). `rg -il` over decisions, glossaries, patterns and runbooks for "license", "sideEffects",
  "side effect", "tree-shak", "tsdown", "rmdir", "removeEmptyDir", "wrangler" and "worker bundle" found nothing more.
- **The package.** `package.json`, `Pnpm.ts`, `rslib.config.ts`, `tsconfig*.json`, `vitest.config.ts`, the imports of
  every non-test source in `src/`, `README.md`, `GLOSSARY.md`, `docs/tutorials/first-setting.md`,
  `docs/how-to/settings-for-a-worker.md`, `src/index.load.test.ts` (L1), `src/internal/removeEmptyDir.ts`,
  `src/internal/disk.ts`, `src/MemoryFiles.test-support.ts`, `src/SettingGroup.cleanup*.ts`, and the head of
  `src/Package.integration.test.ts`.
- **Who reads what goes.** `rg` for `Package.integration`, `test/consumer`, `Pnpm.ts`, `rslib`, `tsconfig.build`,
  `receipt` and `list.ts` outside old quest plans: `.github/ci/receipt.ts` (P2's path, its archive name, its 13
  subpaths), `.github/ci/receipt.repo.test.ts`, `.github/ci/list.ts` (read only by `receipt.ts`), `scheduled.yaml`
  lines 81 to 83 and 134 to 152, `kalfa/ci/src/DocsOnly.ts` line 24, `kalfa/ci/src/DocsOnly.test-support.ts` line 60,
  and a comment in `kalfa/config/src/SettingGroup.edit.test.ts` line 4. No workflow guard pins the receipt steps
  today: SC22 from the delivery plan is not in the repo.
- **effect 4.2.0's remove.** `FileSystem.ts` (`remove`: "A directory must be empty unless `recursive` is `true`"),
  `@effect/platform-node-shared/src/NodeFileSystem.ts` lines 183 to 205, `internal/utils.ts` (`ENOTEMPTY` to
  `DirectoryNotEmpty`, `EEXIST` to `AlreadyExists`, `ENOENT` to `NotFound`); Effect's PR
  https://github.com/Effect-TS/effect/pull/11075, merged 2026-11-29, which closed
  https://github.com/Effect-TS/effect/issues/10998.

## How others do it

- **Effect.** `effect` 4.2.0's manifest has `license: MIT`, ships `LICENSE` (npm and pnpm always pack it), and sets
  `sideEffects` to the two JIT-enable files. `@effect/platform-node` 4.2.0 sets `sideEffects: []` and pins its sibling
  `@effect/platform-node-shared` exactly (`"4.2.0"`). Config's `@kalfa/diagnostics: workspace:*` packs the same way:
  an exact sibling version.
- **This repo.** `next/packages/libfabrika`, `tuval` and `vitest` already set `"sideEffects": false`.
- **Bundlers.** esbuild, rolldown and webpack drop a module whose exports go unused only when its package says
  `sideEffects: false` (or lists the files that have side effects). wrangler bundles with esbuild, using the `workerd`,
  `worker` and `browser` export conditions; Node built-ins resolve only with `nodejs_compat` on. I did not read
  wrangler's source (it is not installed here). The builder confirms these options against wrangler's bundle step
  before W1 copies them.
- **The bar's own recipe** (3199), copied whole; the only config-specific line is the entry list.

## What the trial proved

Run in the worktree with tsdown, publint and attw linked in from diagnostics and the manifest edited as below, then all
of it reverted (`git status` clean after).

| #   | What was tried                                                                                                                                       | Result                                                                                                                                                                                                                                                            |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | The recipe, all 14 entries under `neutral`, code as on the base                                                                                      | **exit 1:** `node:fs/promises is imported in internal/removeEmptyDir.js but is not included in deps.onlyImport option.`                                                                                                                                           |
| T2  | `rg` over non-test `src/` for `node:`, `process.`, `Buffer`, `__dirname`, `import.meta`                                                              | One hit: `removeEmptyDir.ts:47`, `import("node:fs/promises")`. No Node global anywhere (the bar's known gap does not bite here).                                                                                                                                  |
| T3  | T1 with that line stubbed out                                                                                                                        | exit 0. `✔ [attw] No problems found`, `✔ [publint] No issues found`. 134 files in `dist/`.                                                                                                                                                                        |
| T4  | `pnpm pack`, tarball read                                                                                                                            | `dist/`, `docs/` (19 pages), `src/` (every non-test source, `internal/` included), `package.json`, `README.md`. No `*.test.ts`, no `*.test-support.ts`, no `test/`.                                                                                               |
| T5  | Each map's `sources`, resolved inside the unpacked tarball                                                                                           | 63 maps, 0 missing sources. `dist/_virtual/_rolldown/runtime.js` (rolldown's `export * as` helper) has no map, and publint and attw accept it.                                                                                                                    |
| T6  | Packed manifest                                                                                                                                      | `exports["."]` is `./dist/index.js`. Dependencies: `@decimalturn/toml-patch 3.3.2`, `@kalfa/diagnostics 0.0.0` (the workspace version), `ajv 8.20.0`, `toml-eslint-parser 1.0.3`. Peer `effect: 4.2.0`: still `catalog:`, so slice 2 moves it to `catalog:peers`. |
| T7  | esbuild 0.28.2, `platform: "browser"`, conditions `workerd`, `worker`, `browser`, bundling a Worker that imports `src/index.ts`, code as on the base | **fails:** `Could not resolve "node:fs/promises"` in `src/internal/removeEmptyDir.ts`.                                                                                                                                                                            |
| T8  | T7 with the line stubbed, two Worker entries: (w1) uses `SettingGroup.layerFromSnapshots`, (w2) uses only `Setting`                                  | No module under `effect/.../cli/`, no `Cli.ts`, no `internal/cli/` in either bundle. No `node:` import in the output (one `getBuiltinModule("node:async_hooks")` string inside effect's own guarded code). The same from the packed `dist/`.                      |
| T9  | T8, counting inputs with `bytesInOutput > 0`                                                                                                         | Without `sideEffects`: (w1) 291, (w2) 290, Ajv files 83 in both. With `sideEffects: false`: (w1) 291, (w2) **122, Ajv 0, TOML 0, `SettingGroup.ts` gone**. From `dist/`: (w2) 1.75 MB down to 0.72 MB.                                                            |

Not run here: the integration laws (CU3 and CU4 write to a temp folder; this laptop runs none), and no workerd.

### The bar, line by line, for this package

| Line                        | Met by                                                                                                                                              |
| --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1, effect peer              | `peerDependencies.effect: "catalog:peers"`. 3197's LE9 already finds config in `kalfa/effect-peers/4.2.0`'s list.                                   |
| 2, test libraries           | No shipped entry imports vitest or `@effect/vitest`; `neverBundle` plus `onlyImport` would fail the build if one did.                               |
| 3, source ships             | `files` below; T4, T5. No shipped entry imports a `*.test-support.ts` file (the 3199 review's gap): checked by `rg`, and T5's zero missing sources. |
| 4, tsdown                   | The recipe; T3. No knip, no custom dist check.                                                                                                      |
| 5, runtime                  | `neutral` for all 14 entries once slice 1 lands; no `platform: 'node'` block; `engines.node` goes.                                                  |
| 6, `/test` entries          | None. Config exports no fake and no law suite.                                                                                                      |
| 7, pnpm only                | `Pnpm.ts` deleted; `prepack` is `tsdown`.                                                                                                           |
| 8, manifest tests go        | Config's only manifest pins live in P2 (its `private`, its export list, its dependency names), which goes whole.                                    |
| 9, no pack-and-install test | `Package.integration.test.ts`, `test/`, and the receipt check that judged it, deleted.                                                              |
| 10, pkg.pr.new              | Dropping `private: true` puts config in `./kalfa/*`'s list; 3198 adds the step.                                                                     |

## The shape

### Slice 1, 3234: `fs.remove` in place of `removeEmptyDir`

What changes, as a sketch:

```ts
// Sketch: kalfa/config/src/internal/disk.ts. Before: `const remove = yield* RemoveEmptyDir; yield* remove(path)...`
/**
 * Takes a folder this call made away again, only while it is empty: one `FileSystem.remove` without `recursive`,
 * which on Node is one `rmdir` and fails a folder that holds anything (`DirectoryNotEmpty`), so a lock or a file
 * another writer has put in it since stays. A folder left in place is no failure; any other refusal is logged.
 */
const unmake = (fs: FileSystem.FileSystem, call: Call, path: string) =>
  fs.remove(path).pipe(
    Effect.catchIf(
      (cause) => LEFT.has(cause.reason._tag), // not empty (POSIX allows either code), or already gone
      () => Effect.void,
    ),
    Effect.ignore({ log: "Warn", message: `${call.name}'s folder was not removed.` }),
  );

const LEFT: ReadonlySet<PlatformError.SystemErrorTag> = new Set([
  "DirectoryNotEmpty",
  "AlreadyExists",
  "NotFound",
]);
```

- `unmake` takes `fs`, which its one caller (`disk.ts` line 165) already holds.
- `src/internal/removeEmptyDir.ts` is deleted, with its `RemoveEmptyDir` reference. So are the
  `Layer.succeed(RemoveEmptyDir)(...)` lines in `Cli.test-support.ts`, `SettingGroup.shared.test-support.ts`,
  `SettingGroup.disk.test-support.ts` and `MemoryFiles.test-support.ts`.
- **The memory stand-in** (`MemoryFiles.test-support.ts`) drops its `removeEmptyDir` and teaches `remove` what Node's
  4.2.0 `remove` does. Without `recursive`, an empty folder goes, a folder that holds anything fails
  `DirectoryNotEmpty`, a file goes (as today), and a missing path fails `NotFound` unless `force`. Today it fails
  every folder with `BadResource`. Its `Platform` type loses `removeEmptyDir`, and its step names lose
  `"removeEmptyDir"`.
- **The cleanup laws** (`SettingGroup.cleanup.test.ts`, `.test-support.ts`) look for `{ method: "remove", path: dir }`
  in place of `"removeEmptyDir"`, and must also see that call made without `recursive`. Their header comments say
  `FileSystem.remove` in place of the edge.
- **CU3 and CU4** (`SettingGroup.cleanup.integration.test.ts`) check the stand-in's `remove` against
  `NodeServices.layer`'s `remove` on a temp folder, in place of `removeEmptyDir` against Node's `rmdir`. CU4's five
  calls keep their paths. The file case now answers "removed" on both. CU3's "default edge" case goes, since there is
  no default edge left. They run in CI only.
- 3234's question, answered on 3234 by the builder with the source line: **yes, still one `rmdir`.** `fs.rm` without
  `recursive` refuses a folder (`ERR_FS_EISDIR`) and deletes nothing, then `rmdir` runs once
  (`NodeFileSystem.ts`, `removeFactory`). A file added inside the folder in between makes `rmdir` fail
  `ENOTEMPTY`, so it stays.
- **One new gap, accepted:** if another writer deletes the empty folder and puts a _file_ at the same path between
  the failed set and the clean-up, `remove` deletes that file. Before, `rmdir` refused it (`ENOTDIR`). The window is
  two system calls wide, and the path is a configuration folder this call itself just made.

### Slice 2: the build swap

`kalfa/config/package.json`, as a sketch; key order as today, both export maps written by tsdown:

```jsonc
{
  "name": "@kalfa/config",
  "version": "0.0.0",
  "type": "module",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/config",
  },
  "sideEffects": false,
  "scripts": {
    "build": "tsdown",
    "prepack": "tsdown",
    "test": "vitest run --exclude '**/*.{integration,visual,repo}.test.*'",
    "test:integration": "vitest run integration.test",
    "typecheck": "tsc --noEmit -p .",
  },
  "devDependencies": {
    "@arethetypeswrong/core": "catalog:",
    "@effect/platform-node": "catalog:",
    "@effect/vitest": "catalog:",
    "@kalfa/quality": "workspace:*",
    "@kampus/vitest": "workspace:*",
    "@types/node": "catalog:",
    "effect": "catalog:",
    "esbuild": "catalog:",
    "fast-check": "catalog:",
    "mdast-util-from-markdown": "catalog:",
    "mdast-util-gfm": "catalog:",
    "micromark-extension-gfm": "catalog:",
    "publint": "catalog:",
    "tsdown": "catalog:",
    "typescript": "catalog:",
    "vitest": "catalog:",
  },
  "files": ["dist", "docs", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"],
  "exports": {
    ".": "./src/index.ts",
    "./App": "./src/App.ts",
    "...": "the 14 as today, sorted by tsdown",
  },
  "publishConfig": {
    "exports": { ".": "./dist/index.js", "./App": "./dist/App.js", "...": "./dist/<Name>.js each" },
    "access": "public",
  },
  "dependencies": {
    "@decimalturn/toml-patch": "3.3.2",
    "@kalfa/diagnostics": "workspace:*",
    "ajv": "catalog:",
    "toml-eslint-parser": "catalog:",
  },
  "peerDependencies": {
    "effect": "catalog:peers",
  },
}
```

- **Gone:** `private`, `engines`, `@rslib/core`, `"!dist/.rsbuild"`, `Pnpm.ts` from `prepack`, the `{ types, default }`
  objects. tsdown's `devExports` also sorts `exports` by name (T3's diff showed it), which is fine.
- **Added:** `license`, `repository` (trusted publishing needs it, as in 3199), `sideEffects`, `publishConfig.access`,
  `src` in `files`, and the four dev tools. `esbuild` is for W1 alone.
- **`@decimalturn/toml-patch: "3.3.2"`** is written bare, not `catalog:`. That breaks 0051, but it is outside this
  ticket: Findings 2.
- **Files deleted:** `Pnpm.ts`, `rslib.config.ts`, `tsconfig.build.json`, `src/Package.integration.test.ts`,
  `test/consumer.ts`, `test/consumer.mjs`.
- **Files added:** `tsdown.config.ts` (the recipe at the top), and `LICENSE` (the MIT text, `Copyright (c) 2026 the
  kalfa contributors`). `tsconfig.json`'s `include` gains `"tsdown.config.ts"`.
- **`SettingGroup.edit.test.ts` line 4** drops "and P1 in Package.integration.test.ts".
- **The packed dev dependencies** still name `@kalfa/quality` and `@kampus/vitest` at `0.0.0`. Installs never read
  them; it is the same as 3199's Findings 4.

### Slice 2, the CI files that judged P2

| File                                                   | Change                                                                                                                                                                                                      |
| ------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `.github/ci/receipt.ts`                                | Deleted. Its whole job is to judge P2's archive (`PACKAGE`, `ARCHIVE`, `SUBPATHS`, `STAGES`).                                                                                                               |
| `.github/ci/receipt.repo.test.ts`                      | Deleted with it.                                                                                                                                                                                            |
| `.github/ci/list.ts`                                   | Deleted. `receipt.ts` is its only reader (`rg "list.ts"`).                                                                                                                                                  |
| `.github/workflows/scheduled.yaml`                     | The "package receipt" and "package archive" steps go, and so does the comment's last sentence at lines 82 and 83 ("On main the integration leg also keeps the tested @kalfa/config archive (receipt.ts)."). |
| `kalfa/ci/src/DocsOnly.ts`, `DocsOnly.test-support.ts` | `READ_FILES` loses `kalfa/config/README.md` with its comment; the test row flips to `docsOnly: true` (doubt 4).                                                                                             |

After this, the archive is not kept by main's full run any more. pkg.pr.new (3198) gives an installable build per pull
request, and npm keeps every release.

### Slice 3: the Worker law, W1

`kalfa/config/src/index.worker.test.ts`, beside L1's `index.load.test.ts`. A sketch:

```ts
// Sketch. W1: the root entry bundles for a Worker the way wrangler bundles one (esbuild, the `workerd`, `worker` and
// `browser` conditions, no Node built-ins), with no command-line code and no Node import, and a Worker that uses only
// `Setting` leaves the group's machinery out (the package's `sideEffects: false`).
import * as esbuild from "esbuild";

const bundle = (code: string) =>
  esbuild.build({
    stdin: { contents: code, resolveDir: packageDir, loader: "ts" }, // imports "./src/index.ts"
    bundle: true,
    write: false,
    metafile: true,
    format: "esm",
    platform: "browser",
    conditions: ["workerd", "worker", "browser"],
    logLevel: "silent",
  });

/** The inputs that put bytes into the output, as paths: what the Worker really carries. */
const carried = (result: esbuild.BuildResult<{ metafile: true }>) =>
  Object.values(result.metafile.outputs).flatMap((out) =>
    Object.entries(out.inputs)
      .filter(([, input]) => input.bytesInOutput > 0)
      .map(([path]) => path),
  );
```

- (w1) a Worker that starts a group from snapshots (`SettingGroup.make`, `layerFromSnapshots`): the build succeeds
  (an unresolved `node:` import fails it). No carried path is under `effect`'s `cli/` folder, `src/Cli.ts` or
  `src/internal/cli/`. The output has no `import` or `from` of a `node:` specifier.
- (w2) a Worker that only declares a setting (`Setting.make`): no carried path is `src/SettingGroup.ts` or under
  `ajv/`, `toml-eslint-parser/` or `@decimalturn/toml-patch/`.
- It runs in the plain `test` run, so on every pull request: it starts no process and writes nothing. It takes about
  a second (T8).
- No `@effect/vitest` service is needed. Use `it.effect` with `Effect.promise` around `esbuild.build`, or the repo's
  usual form for a promise in a test; the builder follows `no-promises`' edge comment if the lint asks.

### Slice 4: release notes and docs

- `.changeset/kalfa-config-first-release.md`:

  ```md
  ---
  "@kalfa/config": minor
  ---

  First release: declare an app's settings once with an Effect Schema, read them through one layer from flags, the
  environment and two TOML files, and mount the `config` command.
  ```

- **README.** The "Entry points meant for outside use" table already names the three outside entries (`.`, `/Cli`,
  `/JsonSchema`). That meets the ticket's README line, so the table stays. The install section becomes:
  "`npm install @kalfa/config effect`", with `@effect/platform-node` added to read real files. The peer is "`effect`
  4.2 or later in 4.x". "Use Node 26 or newer" becomes the diagnostics wording: no Node module is imported, the build
  checks that, and the file system comes from the platform's `FileSystem` layer. The "It is not on npm yet ... pack"
  paragraph and the "Build an archive from source" section go (they describe `Pnpm.ts` and rslib).
- **`docs/tutorials/first-setting.md`** lines 7 and 11 to 16: install from npm in place of packing. The tutorial
  runs on Node through `@effect/platform-node`, so its Node line names that package's own `engines` floor (the
  builder reads it from the installed manifest), not 26.
- No glossary word is new: "Published package" is already in `kalfa/GLOSSARY.md` from 3199.

### The catalog

Nothing new. tsdown, publint, `@arethetypeswrong/core`, esbuild and `catalogs.peers` are all on the base already.
`pnpm install` adds config's new dev dependencies to the lockfile, and drops its `@rslib/core`.

## One value traced through

1. A builder adds `const rm = () => import("node:fs/promises")` to `internal/disk.ts`, as `removeEmptyDir.ts` did.
   `tsc` passes, and L1 passes too (a dynamic import loads nothing at load).
2. `pnpm build` (or `pnpm pack`, which runs it as `prepack`): tsdown under `neutral` with `neverBundle` keeps the
   specifier, `onlyImport` (`@decimalturn/toml-patch`, `@kalfa/diagnostics`, `ajv`, `toml-eslint-parser`, `effect`)
   lacks it, and the build exits 1 naming `internal/disk.js` (T1's message). pkg.pr.new fails the same way once 3198
   adds it.
3. Before anyone builds, `pnpm test` runs W1: esbuild cannot resolve `node:fs/promises` for the browser target, so
   (w1) is red in the plain run of the pull request.
4. With the line gone, W1 (w1) bundles 291 modules with no CLI module. (w2) carries 122 with no Ajv or TOML code.
   tsdown packs, publint and attw pass, and the owner's `pnpm publish` ships `exports` at `dist/`, `effect` at
   `^4.2.0`, `src/` without tests, and maps that point into it.

## Laws

The publish shape is held by the build (B1 to B4, as in 3199), proven by plants the builder runs again for the pull
request. W1 and the slice 1 laws are tests.

| Law      | Kind                 | What it says                                                                                                                                           | Plant that turns it red                                                                                                                                                                     |
| -------- | -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1       | build (`pnpm pack`)  | A built `.js` or `.d.ts` imports only the package's own dependencies and peers.                                                                        | Restore `import("node:fs/promises")` (T1); or import `@effect/platform-node` as a value from `Load.ts`.                                                                                     |
| B2       | build                | Published `exports` point at files that exist, `types` first.                                                                                          | Drop `dist` from `files`.                                                                                                                                                                   |
| B3       | build                | Published `exports` point at `dist/` only.                                                                                                             | As 3199's B3: `devExports` rewrites it.                                                                                                                                                     |
| B4       | build                | Every entry has types attw can resolve.                                                                                                                | Point one published `types` at a missing file.                                                                                                                                              |
| T        | type                 | `tsdown.config.ts` type-checks under the package's `tsc`.                                                                                              | Read `pkg.dependencies` straight off the JSON import (TS2551).                                                                                                                              |
| W1 (w1)  | test                 | A Worker using the group bundles for the `workerd` target, carries no CLI module and imports no `node:` module.                                        | (k) value-import `internal/cli/flags.ts` from `SettingGroup.ts`: a `cli` path is carried. (m) restore the `node:fs/promises` import: the bundle fails.                                      |
| W1 (w2)  | test                 | A Worker using only `Setting` carries no `SettingGroup.ts`, Ajv or TOML code.                                                                          | (s) drop `"sideEffects": false` from the manifest: 290 carried, Ajv in (T9).                                                                                                                |
| L1, L1g  | test                 | Unchanged (2055).                                                                                                                                      | As today.                                                                                                                                                                                   |
| CU1, CU2 | test (property)      | A failed set's clean-up removes its own folder only while empty, in one `remove` without `recursive`; another writer's file stays.                     | (r) call `fs.remove(path, { recursive: true })` in `unmake`: an arriving lock is deleted. (e) treat `DirectoryNotEmpty` as a failure to log, not as left: CU1's log check sees the warning. |
| MF       | test (stand-in)      | The memory `remove` without `recursive`: empty folder goes, full folder fails `DirectoryNotEmpty`, missing fails `NotFound` unless `force`, file goes. | (f) keep today's `BadResource` for every folder: the cleanup laws' empty folder stays, red.                                                                                                 |
| CU3, CU4 | integration, CI only | The stand-in's `remove` and Node's give the same answers and leave the same entries on (a) to (e) below.                                               | (f) as above; (n) answer `NotFound` as a failure in the stand-in.                                                                                                                           |

No law checks "src ships without its tests" or the `LICENSE` file: `files` and npm's own rule hold them. The pull
request shows the tarball listing as evidence.

## Generators

W1 takes no generated inputs: it observes one module graph, the repo's own, and its classes are the two fixed Worker
entries (w1) and (w2). The slice 1 laws keep their existing draws (`CleanupDraw`, `FAULTS`, the arrivals). Their
classes, each named in a plant above:

- (a) an empty folder the call made, nothing arriving: removed.
- (b) a folder another writer has put a file in: `DirectoryNotEmpty`, left. Reaches (e).
- (c) a lock that arrives between the failed set and the clean-up: left. Reaches (r).
- (d) a path that is already gone: `NotFound`, left. Reaches (n).
- (e) a file at the path: removed (CU4's fifth call, the new answer). Reaches (f) with (a).
- (k), (m), (s) are W1's three plant classes: a CLI module reached, a Node module reached, and an unused module kept.

## Files

| File                                                                                        | Change                                                 | Product lines expected             |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------- |
| `kalfa/config/src/internal/disk.ts`                                                         | `unmake` calls `fs.remove` (slice 1)                   | about 10                           |
| `kalfa/config/src/internal/removeEmptyDir.ts`                                               | Deleted                                                | 0 (about 70 out)                   |
| `kalfa/config/src/MemoryFiles.test-support.ts`                                              | `remove` learns empty folders; `removeEmptyDir` out    | 0 (test support, about 40 changed) |
| `kalfa/config/src/{Cli,SettingGroup.shared,SettingGroup.disk}.test-support.ts`              | One layer line each out                                | 0                                  |
| `kalfa/config/src/SettingGroup.cleanup.test.ts`, `.test-support.ts`, `.integration.test.ts` | Method name, `recursive` check, CU3's default case out | 0 (about 40 changed)               |
| `kalfa/config/tsdown.config.ts`                                                             | New, the recipe                                        | about 25                           |
| `kalfa/config/package.json`                                                                 | As sketched; written partly by tsdown                  | 0 (config, about 50 changed)       |
| `kalfa/config/LICENSE`                                                                      | New, MIT                                               | 0                                  |
| `kalfa/config/tsconfig.json`                                                                | `include` gains `tsdown.config.ts`                     | 0                                  |
| `kalfa/config/{Pnpm.ts,rslib.config.ts,tsconfig.build.json}`, `test/`                       | Deleted                                                | 0                                  |
| `kalfa/config/src/Package.integration.test.ts`                                              | Deleted                                                | 0 (402 out)                        |
| `kalfa/config/src/index.worker.test.ts`                                                     | New, W1                                                | 0 (about 60)                       |
| `kalfa/config/src/SettingGroup.edit.test.ts`                                                | One comment clause                                     | 0                                  |
| `kalfa/config/README.md`, `docs/tutorials/first-setting.md`                                 | Install from npm, Node line                            | 0                                  |
| `.github/ci/{receipt.ts,receipt.repo.test.ts,list.ts}`                                      | Deleted                                                | 0 (about 880 out)                  |
| `.github/workflows/scheduled.yaml`                                                          | Two steps and a comment sentence out                   | 0                                  |
| `kalfa/ci/src/DocsOnly.ts`, `DocsOnly.test-support.ts`                                      | `READ_FILES` entry out                                 | about 3                            |
| `.changeset/kalfa-config-first-release.md`                                                  | New                                                    | 0                                  |
| `pnpm-lock.yaml`                                                                            | From `pnpm install`                                    | 0                                  |

## Size

1. **3234's swap (about 2 agent hours).** `disk.ts`, delete `removeEmptyDir.ts`, the stand-in's `remove`, the
   cleanup laws and CU3/CU4, the test-support layer lines. Comment 3234's answer with the 4.2.0 source line. Lands
   whole: the package's plain tests pass; CU3 and CU4 are left to CI (never run on the laptop).
2. **The build swap (about 1.5 agent hours).** `pnpm install` with the new dev dependencies, `tsdown.config.ts`, the
   manifest, `LICENSE`, delete the rslib, pnpm-guard, P2 and `test/` files, the `tsconfig` include, and the
   `.github/ci` and `scheduled.yaml` and `kalfa/ci` edits. Run `pnpm build` and `pnpm pack`, then the B1 to B4 plants
   again for the evidence. Lands whole.
3. **W1 (about 1 agent hour).** The test, then its three plants, (k), (m) and (s), each red, then reverted.
4. **Release notes (about 0.5 agent hours).** The Changesets note, the README and tutorial install text.
5. **Before the pull request opens.** The body says it closes 3200 and 3234, shows the tarball listing and the plant
   table, and ends with the owner's steps below.

The pull request ends with:

> **Owner's first release of `@kalfa/config`**
>
> 1. Hand publish, after `@kalfa/diagnostics` (config depends on it), once 3198 has merged and its version pull
>    request has made `0.1.0`: from a clean checkout of that main commit, `pnpm install --frozen-lockfile`, then in
>    `kalfa/config` run `pnpm publish` (npm login with 2FA; `access` is in the manifest). Check that the packed
>    `@kalfa/diagnostics` dependency names the version just published.
> 2. Within 2 days, on npmjs.com, add the trusted publisher for `@kalfa/config`: this repository and 3198's publish
>    workflow file. A new entry expires if nothing publishes through it in 2 days. Until it is set, a CI publish of
>    this package fails with 403 and uses no version.

### Handoff

- **For 3199 (the lead's call):** diagnostics has no `license` and no `LICENSE`. MIT is decided, so the same two
  lines belong there before its hand publish. "The kalfa contributors" passes its D12.
- **For 3198:** config is the second package without `private`; nothing else changes for its lists. Config's archive
  is no longer kept by main's full run.
- **For @kalfa/github's readiness ticket:** `kalfa/github/README.md` line 45 and `docs/tutorials/first-call.md`
  line 29 still install config and diagnostics from packed archives at `0.0.0` with effect 4.1.3.

## Words

None new. "Published package" (`kalfa/GLOSSARY.md`) covers config. Configuration's glossary already says
"Configuration never reads a host", which the neutral build now holds for imports.

## What this cannot tell us

- No workerd run (the bar's line 5 says none yet). W1 proves the Worker _bundles_. It does not prove the code runs:
  `JsonSchema.ts` makes an Ajv instance at load, and Ajv compiles rules with `new Function`, which Workers refuse. A
  rule is compiled only when a JSON Schema rule is made. fabrikalfa's Worker imports the root today and its workerd
  laws pass in CI, so loading works; a group with a `JsonSchema.rule` in a Worker is untested.
- W1's esbuild options are wrangler's as I understand them, not read from wrangler's source.
- The integration laws CU3 and CU4 are rewritten but not run here; CI's integration leg is their first run.
- The trial stubbed `removeEmptyDir`; the real `fs.remove` version is built and tried in slice 1.
- Whether `sideEffects: false` is wrong for some module: none has a top-level side effect a caller needs today (no
  bare `import "..."` in `src/`; module-level values are pure), but nothing checks that beyond W1 (w2).

## Open questions

None for the owner. Each call above, with how sure I am: fold 3234 in (70%), W1 as a law (70%), "the kalfa
contributors" (75%), `READ_FILES` edit (70%), every entry neutral with no node block (95%, tried), `LICENSE` ships
(85%), `sideEffects: false` (85%), receipt machinery deleted (90%), sibling pin `workspace:*` packed exact as Effect
does (85%).

## Findings

1. **Diagnostics' README and docs laws can be skipped by the docs-only check.** `kalfa/ci/src/DocsOnly.ts` treats every
   Markdown file under `kalfa/` as docs unless `READ_FILES` names it. Diagnostics' D24 and D25 read its README and
   `docs/`, and neither is named. So a pull request that changes only diagnostics' README is classed docs only, and
   D24 and D25 do not run on it. Proof: `READ_FILES` is `new Set(["kalfa/config/README.md"])` (line 27), and
   `kalfa/diagnostics/src/Package.test.ts` reads `README.md` and `docs/`.
2. **`@decimalturn/toml-patch` is pinned outside the catalog.** `kalfa/config/package.json` has `"3.3.2"`, where 0051
   wants `catalog:`. It packs the same either way.
3. **Published runtime dependencies are exact pins.** The catalog holds `ajv 8.20.0` and `toml-eslint-parser 1.0.3`
   exact, so a user's install cannot share a nearby version (T6). Effect uses `^` for an outside dependency
   (`undici: ^8.14.0`). It is a call for the whole bar, not this package: a `peers`-style catalog for published
   dependencies would settle it.
4. **`kalfa/github`'s README and tutorial** install from packed `0.0.0` archives with effect 4.1.3 (Handoff).
