# Plan: ticket 3207, @kalfa/program is ready for npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3207. Version: kalfa packages (`kalfa/`), neither `next/` nor
today's version. Decided design: lines 1 to 10 of the readiness bar
(https://github.com/kamp-us/tea-fabrika/issues/3181#issuecomment-7402706696); line 11 (docs) is
https://github.com/kamp-us/tea-fabrika/issues/3216, and only the README's "entry points for outside use" line is in
scope. The recipe is the ledger lane's (https://github.com/kamp-us/tea-fabrika/pull/3325, its last three commits on
`umut/t3205-ledger-npm`), after git's (https://github.com/kamp-us/tea-fabrika/pull/3286,
`.kalfa/quests/3201-git-npm-PLAN.md`). This plan copies it and changes only where program differs. It is written
against origin/main's `kalfa/program` (with `./view` from https://github.com/kamp-us/tea-fabrika/pull/3333 and
`./ledger` at `src/ledger.ts`) and origin/main's release pipeline (3198).

Installed: effect 4.2.0, tsdown 0.23.8 (rolldown 1.3.4, rolldown-plugin-dts 0.30.4), publint 0.3.25,
`@arethetypeswrong/core` 0.18.5, typescript 7.0.2, vitest 5.1.2, `@demlik/tea` 0.31.0 with the local patch.

Every claim marked **tried** ran on a copy of origin/main's `kalfa/program` in a scratch folder outside the repo, with
the worktree's installed packages linked in. The worktree is untouched.

## Doubts first

1. **`private: true` stays in this pull request (85%).** The bar says it goes, but an outside install of program
   today is broken in two ways, both tried (see "What an outside install hits"). Changesets, pkg.pr.new and the publish
   job all find published packages by `private` alone, so dropping it now puts a package on pkg.pr.new on every pull
   request whose root entry cannot load, and makes the next version pull request try to publish it. Everything else
   lands now; dropping `private` and moving tea is a small follow-up slice once tea ships. This leaves two acceptance
   lines open, so the pull request says "Part of #3207", not "Closes". The owner's yes is needed: Open question 1.
2. **The low-end run inlines tea by a rule in `Run.ts`, not by a line in program's own config (75%).** See "The
   low-end run". The other way, three lines in `kalfa/program/vitest.config.ts`, is fine too and the lead can flip it.
3. **`internal/alone.ts` becomes test support with `ProgramTest.ts` (85%).** Its one importer is `ProgramTest.ts`.
   Once that is test support, `runAlone` is called only from tests, which is git's G10 finding shape
   (`only-called-from-tests`). The scratch copy could not prove it: code-graph saw 0 entries there. The builder
   confirms with `pnpm lint`.
4. **While `private` stays, CI never builds program (certain, accepted).** No turbo task runs `build`; only the
   `release` job's pkg.pr.new pack and the publish job run tsdown, and both skip private packages. The builder runs
   `pnpm --filter @kalfa/program pack` by hand and pastes its output into the pull request. It becomes CI's once
   `private` drops.

## The answer

- **Builds clean today under the plain recipe, with a build tsconfig (tried).** Object `entry` with four keys:
  `index` (`.`), `memory` (`src/SupervisorMemory.ts`), `ledger` (`src/ledger.ts`), `view` (`src/view.ts`). One
  `platform: 'neutral'` block, no Node block: no shipped file imports `node:*` or uses a Node global (read: the one
  `process.exit` in `Process.ts` is the Process service). publint and attw find no problem in the packed tarball
  (tried). The built files import only `effect` (and `effect/crypto`, `effect/encoding`), `@demlik/tea` (and
  `/effect`, `/mem`, `/persistence`) and `@kalfa/ledger`. No `.d.ts` imports tea, so tea is a run-time dependency only.
- **TS4023 without the build tsconfig: yes (tried).** `Init.test-support.ts(139,14)` and `(191,14)` (`withInit`,
  `collectSeeded`: `NodeInspectSymbol`), and `Timer.test-support.ts(308,14)` (`childKinds`: `Fired` from
  `laws/timers`). `tsconfig.build.json` fixes it, as in ledger.
- **`./test` leaves `exports` (90%).** Bar line 6: only `@kalfa/github/test` ships now; a law suite stays out "so a law
  change is never a breaking release"; callers use the `./memory` adapters as fakes. `ProgramTest.ts` holds `suite`
  (the journal laws, a law suite) and `step` (one step run alone). Nothing outside `kalfa/program` imports any program
  entry (searched). `step` imports no Vitest, so a neutral `./test` with `step` alone could ship later if the first user
  asks; that is a new entry, not this ticket's.
- **Test-only files become `*.test-support.ts` with `git mv`:** `ProgramTest.ts`, `laws/journal.ts`,
  `laws/support.ts`, `laws/timers.ts`, `laws/tools.ts` and `internal/alone.ts`. Without it, `files` ships them: the
  pack list of the tried build holds `src/ProgramTest.ts` and all four `src/laws/*.ts`, and `laws/journal.ts` imports
  `@effect/vitest`. The name `ProgramTest.test-support.ts` is taken by A1's generators, so that file moves first to
  `ProgramTest.draws.test-support.ts` (the `Name.part.test-support.ts` shape of git's `Fetch.answers.test-support.ts`).
- **Peers: `effect` alone, from `catalog:peers`.** `vitest` and `@effect/vitest` leave the peers (they served
  `./test` only), so `peerDependenciesMeta` goes. With them gone, a shipped file that reaches the laws fails the build
  (tried: `@effect/vitest is imported in laws/journal.js but is not included in deps.onlyImport`).
- **tea stays exact at 0.31.0 from the catalog**, which pnpm packs as `"0.31.0"`. No tea release meets the bar's line
  (below).
- **Program joins the low-end run.** Once `effect` is `catalog:peers`, `PeerNotRunAtLowEnd` goes red unless program is
  a dev dependency of `kalfa/effect-peers/4.2.0`. The ticket's own comment asks that tea be inlined there, so tea's
  `effect` import resolves to the low end too.
- **Release notes: the nine `kalfa-program-*.md` notes go, one first-release note comes**, as ledger did with
  `ledger-object-class.md`: they say what changed from a version nobody could install. A note for a private package is
  kept untouched until `private` drops (`.changeset/README.md`).

## What an outside install hits (tried)

1. **npm refuses the install.** `npm install @demlik/tea@0.31.0 effect@4.2.0` in an empty folder, npm 11.2.0, dry run:
   `ERESOLVE ... Conflicting peer dependency: effect@4.1.7 ... peerOptional effect@"~4.1.1" from @demlik/tea@0.31.0`.
   tea's effect peer is optional, and npm still refuses. Every tea release, 0.39.0 the newest, asks `~4.1.1`
   (https://github.com/kamp-us/demlik/issues/1059, open). This repo's `overrides` entry `'@demlik/tea>effect': ^4.2.0`
   does not travel with the package. pnpm warns instead of failing (from memory, not tried).
2. **With `--legacy-peer-deps`, the root entry and `/ledger` fail to load.** `internal/process.ts` imports `answerOf`
   from `@demlik/tea/effect`, which only `patches/@demlik__tea@0.31.0.patch` adds
   (https://github.com/kamp-us/demlik/issues/1060, open); pnpm applies a patch only in the workspace that declares it.
   Traced through the built files: `dist/index.js` and `dist/ledger.js` reach `internal/process.js`, whose first line
   is `import { answerOf, run } from "@demlik/tea/effect"`, so Node stops at link time with "does not provide an export
   named 'answerOf'". `/view` and `/memory` do not reach it and would load.
3. **No build check sees either.** publint, attw and `onlyImport` all pass (tried): they check the package's own shape,
   not whether a dependency's release has the names it imports.

So the bar's line "an exact tea that accepts `^4.2.0`" cannot be met now, and a published 0.1.0 would not install
with npm and, forced, would not load. The 3189 answer also asks for "the whole designed chain" before program is used
for a pane (https://github.com/kamp-us/tea-fabrika/issues/3189#issuecomment-7404166848), which keeps program from
being useful outside before 2143 and 2146 land anyway.

## How others do it

- **Effect** ships `src/` with `dist/`, its maps carrying the source (3199's and 3201's reading), and peers `effect`
  at `^X.Y.0` from its own packages. A package with a bug in a dependency waits for that dependency's release before it
  publishes; it ships no patch to users, since npm has no way to.
- **pnpm's `patchedDependencies`** applies at install in the project that declares it, never in a consumer's install
  (pnpm docs, from memory). Decision [0046](../decisions/0046-we-build-on-kampus-libraries.md) patches to keep building
  and deletes the patch "at the bump that takes the release"; a published package has to wait for that bump.
- **Erlang/OTP** keeps its test framework (`common_test`) apart from the libraries it tests; the bar's line 6 does the
  same by packaging.
- **Vitest** externalizes `node_modules` packages to Node, so a Vite plugin never sees their imports;
  `test.server.deps.inline` hands a package to Vite instead (read: vitest 5.1.2 `ServerDepsOptions.inline`, "Vite
  will process inlined modules").

## The shape

### `kalfa/program/tsdown.config.ts` (new; ledger's file with program's entries and no platform module)

```ts
// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers, or when publint or
// attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

export default defineConfig({
  // The package's public face. Each key is an export name (`index` is `.`), so `memory` keeps its name though its file
  // is SupervisorMemory.ts; `devExports` writes both export maps from these keys.
  entry: {
    index: "src/index.ts",
    memory: "src/SupervisorMemory.ts",
    ledger: "src/ledger.ts",
    view: "src/view.ts",
  },
  // No Node built-in is exempt, so the build fails on a `node:` import.
  platform: "neutral",
  // The type build reads the shipped source only, so a test file's type that cannot be named never fails it.
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  // `neverBundle` keeps every package import as written, so `onlyImport` sees a dev dependency instead of a copy of it.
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

`tsconfig.build.json` is ledger's five lines. `tsconfig.json`'s `include` gains `tsdown.config.ts`.

### `kalfa/program/package.json` (after)

```jsonc
{
  "name": "@kalfa/program",
  "version": "0.0.0",
  "private": true, // stays until tea ships (Doubt 1); the follow-up slice deletes this line
  "type": "module",
  "description": "(unchanged)",
  "license": "MIT",
  "repository": {
    "type": "git",
    "url": "git+https://github.com/kamp-us/tea-fabrika.git",
    "directory": "kalfa/program",
  },
  "scripts": {
    "build": "tsdown",
    "prepack": "tsdown",
    "test": "(unchanged)",
    "typecheck": "(unchanged)",
  },
  "files": ["dist", "src", "!src/**/*.test.ts", "!src/**/*.test-support.ts"],
  "exports": {
    ".": "./src/index.ts",
    "./ledger": "./src/ledger.ts",
    "./memory": "./src/SupervisorMemory.ts",
    "./view": "./src/view.ts",
    "./package.json": "./package.json",
  },
  "publishConfig": {
    "access": "public",
    "exports": {
      /* written by tsdown: ./dist/index.js, ./dist/ledger.js, ./dist/memory.js, ./dist/view.js */
    },
  },
  "dependencies": { "@demlik/tea": "catalog:", "@kalfa/ledger": "workspace:*" },
  "peerDependencies": { "effect": "catalog:peers" },
  "devDependencies": {
    "@arethetypeswrong/core": "catalog:",
    "@effect/vitest": "catalog:",
    "@kalfa/quality": "workspace:*",
    "@types/node": "catalog:",
    "effect": "catalog:",
    "publint": "catalog:",
    "tsdown": "catalog:",
    "typescript": "catalog:",
    "vitest": "catalog:",
  },
  // `engines` goes. No `docs` in `files`: program has none yet; 3216 adds both.
}
```

`exports` and `publishConfig.exports` are what tsdown wrote in the tried build, sorted. `LICENSE` is ledger's text
(MIT, `Copyright (c) 2026 kamp-us`).

### The low-end run: `kalfa/effect-peers/4.2.0/src/Run.ts` (a sketch)

```ts
/**
 * The dependencies from npm of one listed package that peer effect themselves, optional peers too. The run inlines
 * them, so Vite, not Node, loads them, and their own `effect` goes through the low-end resolver: without it Node gives
 * them the build pin's copy, a second effect. A workspace dependency is source and Vite loads it already.
 */
export const findInlined = (
  manifest: { readonly dependencies?: Record<string, string> },
  peersOf: (name: string) => Readonly<Record<string, string>> | undefined,
): ReadonlyArray<string> =>
  Object.entries(manifest.dependencies ?? {})
    .filter(
      ([name, spec]) => !spec.startsWith("workspace:") && peersOf(name)?.["effect"] !== undefined,
    )
    .map(([name]) => name);

// project(name) gains: test.server.deps.inline = findInlined(<the package's manifest>, <reads
// <root>/node_modules/<dep>/package.json's peerDependencies>)
```

For program this gives `["@demlik/tea"]`; every package listed today gives `[]` (none has an npm dependency that
peers effect). `package.json` gains `"@kalfa/program": "workspace:*"`; LE12's list gains `@kalfa/program` (eight with
ledger, nine with transport's 3322; whichever lands second takes the count).

### README (entry points line and install; the rest is 3216's)

- Replace the "Testing: `@kalfa/program/test`" section with nothing: the entry is gone.
- Add an "Install" section after the opening example, ledger's shape: `npm install @kalfa/program effect`; `effect`
  4.2 or newer as a peer; the four entry points meant for outside use, one line each: `@kalfa/program` (programs,
  states, tools, the Journal, Process and Supervisor services, the memory layers), `/memory` (the Supervisor's records
  in memory), `/ledger` (the journal, processes and Supervisor records on the Ledger), `/view` (a page's view of a
  process, and the inbox admission). One line says it is not on npm yet: it waits on a tea release that accepts effect
  4.2 and has `answerOf`, with the two demlik links.

### Release note (new; replaces the nine)

`.changeset/kalfa-program-first-release.md`, `"@kalfa/program": minor`: "First release: a program with named states,
run as a stream of messages on a journal, with Effect. Programs, states and tools; the Journal, Process and Supervisor
services with their memory layers; processes with names, links, monitors, timers and supervision; the journal,
processes and Supervisor records on the Ledger (`/ledger`); the Supervisor's records in memory (`/memory`); and a
page's view of a process with the inbox admission (`/view`)." The builder checks each deleted note's text is covered.

## One value traced

**Outside, after a forced install.** An app runs `import { Program } from "@kalfa/program"`. Node reads
`publishConfig.exports["."]`, `./dist/index.js`, which imports `./Process.js`, which imports `./internal/process.js`,
whose first line asks `@demlik/tea/effect` for `answerOf`. tea 0.31.0 from npm has no such export, and the module
graph fails to link before any line of the app runs. With tea's next release (1059 and 1060 shipped), the same chain
links, and tea's `effect` peer `^4.2.0` meets the app's effect, so npm installs without `--legacy-peer-deps`.

**Inside, the low-end run.** `Process.test.ts` runs in the project `@kalfa/program on effect 4.2.0`. It imports
`./Process.ts`, which reaches `internal/process.ts` and `import ... from "@demlik/tea/effect"`. tea is in
`test.server.deps.inline`, so Vite loads tea's `dist/effect/index.js`, whose `import { Effect, ... } from "effect"` hits
the `kalfa-effect-low-end` plugin and resolves from `kalfa/effect-peers/4.2.0/package.json`: the low end's copy.
Without the inline, Node loads tea and gives it the effect beside tea in the store: the build pin. Today the pin is
4.2.0 too, so both are one file; they part when the pin moves to 4.2.x.

## Laws

| Law               | Kind                                                                                | What holds                                                                                                         | Plant that turns it red                                                                                                                                                                                                                                                                           |
| ----------------- | ----------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1                | build (`pnpm --filter @kalfa/program build`)                                        | A shipped file imports only the manifest's dependencies and peers, and no `node:*`.                                | Add `export { isDeepStrictEqual } from "node:util"` to `src/view.ts`: `node:util is imported in view.d.ts but is not included in deps.onlyImport` (tried). Export `suite` from `./laws/journal.test-support.ts` in `src/view.ts`: `@effect/vitest is imported in ...` (tried, before the rename). |
| B2                | build (`pnpm --filter @kalfa/program pack`)                                         | publint and attw pass on the packed tarball.                                                                       | Drop `dist` from `files`: publint, `pkg.exports["."] is ./dist/index.js but the file does not exist` (ledger's plant).                                                                                                                                                                            |
| B3                | build, manifest diff                                                                | `exports` keep the names `./memory`, `./ledger`, `./view`.                                                         | An array `entry`: `./memory` becomes `./SupervisorMemory` (seen in the diff tsdown writes; git's G3).                                                                                                                                                                                             |
| B4                | build                                                                               | The type build reads shipped source only.                                                                          | Drop `tsconfig: "tsconfig.build.json"`: TS4023 at `Init.test-support.ts(139,14)` and `Timer.test-support.ts(308,14)` (tried).                                                                                                                                                                     |
| B5                | pack list, by eye                                                                   | The tarball holds no test file and no test support.                                                                | Drop `!src/**/*.test-support.ts` from `files`: `src/ProgramTest.test-support.ts` and `src/laws/*.test-support.ts` show in `pnpm pack --dry-run`. No check fails on it; the builder reads the list.                                                                                                |
| T                 | type (`tsc -p kalfa/program`)                                                       | `tsdown.config.ts` typechecks.                                                                                     | Read `pkg.optionalDependencies` from the JSON import: TS2339 (ledger's plant).                                                                                                                                                                                                                    |
| D                 | lint (`pnpm lint`, its `lint:dead` pass)                                            | No product export is called only from tests.                                                                       | Leave `ProgramTest.ts` or `internal/alone.ts` unrenamed: `only-called-from-tests` (expected by git's G10; Doubt 3).                                                                                                                                                                               |
| P2                | test, `Package.test.ts`                                                             | The public files hold none of the engine's words; the root exports its six names. Its list drops `ProgramTest.ts`. | Its existing plants (name `Cmd` in a doc comment of `Program.ts`, and the rest).                                                                                                                                                                                                                  |
| P6                | test, `Package.test.ts`                                                             | No other entry exports a timer. It now imports `./SupervisorMemory.ts` only.                                       | Its existing plant (export the timer code from `./memory`).                                                                                                                                                                                                                                       |
| L15, ledger-entry | test, `Package.test.ts`                                                             | Unchanged but the manifest line goes.                                                                              | Their existing plants.                                                                                                                                                                                                                                                                            |
| V13               | test, `ViewPackage.test.ts`                                                         | Unchanged but the manifest line goes.                                                                              | Its existing plants.                                                                                                                                                                                                                                                                              |
| LE11              | test, `LowEnd.repo.test.ts`                                                         | Every `catalog:peers` effect peer runs at the low end.                                                             | Drop `@kalfa/program` from `effect-peers/4.2.0`'s dev dependencies: `_tag PeerNotRunAtLowEnd` (ledger's plant).                                                                                                                                                                                   |
| LE12              | test, `config.test.ts`                                                              | The list names program.                                                                                            | Drop it from the list: the list line is red.                                                                                                                                                                                                                                                      |
| LE14              | test, `config.test.ts`, generated manifests                                         | `findInlined` keeps exactly the npm dependencies that peer effect, optional peers too.                             | Count only non-optional peers (read `peerDependenciesMeta`): class (d) red. Drop the `workspace:` filter: (c) red. Return `[]`: (a) red.                                                                                                                                                          |
| LE14, real        | test, `config.test.ts`                                                              | `project("@kalfa/program").test.server.deps.inline` is `["@demlik/tea"]`; every other listed project's is `[]`.    | Drop the `server` key from `project()`: red.                                                                                                                                                                                                                                                      |
| R                 | test run (`nice -n 15 pnpm exec turbo run test --filter=@kalfa/effect-peers-4.2.0`) | Program's unit tests pass on the low end.                                                                          | None honest today: the pin and the low end are one copy (see "One value traced"). The stand-in proof of 3236 showed the resolver moves a listed package's imports.                                                                                                                                |
| C                 | `pnpm exec changeset status`                                                        | The notes parse; none names a private and a published package together.                                            | Name `@kalfa/ledger` beside program in the new note while ledger is published: Changesets refuses.                                                                                                                                                                                                |

P1 (the manifest pin) is deleted whole, with its doc lines, by bar line 8. No test in program pins the manifest after
this.

## Generators

For LE14, one generated manifest and a generated `peersOf`, with fast-check and `runsFor` as LE12's other laws use:

- **(a)** an npm dependency (`catalog:` or a version) whose own manifest peers `effect` as required: inlined.
- **(b)** an npm dependency whose manifest peers nothing, or peers something else (`react`): not inlined.
- **(c)** a `workspace:` dependency whose manifest peers `effect`: not inlined. It passes (a)'s peer check and reaches
  the `workspace:` filter.
- **(d)** an npm dependency that peers `effect` as optional (tea's real shape): inlined. It passes the spec filter and
  reaches the peer read, where a check on `peerDependenciesMeta` would drop it.
- **(e)** a manifest with no `dependencies` key: `[]`.
- **(f)** a dependency whose manifest `peersOf` cannot read (`undefined`): not inlined.

The expected list is built from the drawn classes, in manifest order, never by calling `findInlined`.

## Files

| File                                                        | Change                                                                                                     | Product lines expected |
| ----------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/program/src/ProgramTest.test-support.ts`             | `git mv` to `ProgramTest.draws.test-support.ts`                                                            | 0                      |
| `kalfa/program/src/ProgramTest.ts`                          | `git mv` to `ProgramTest.test-support.ts`; doc comment says the package's own tests use it                 | 0 (test support)       |
| `kalfa/program/src/laws/{journal,support,timers,tools}.ts`  | `git mv` each to `*.test-support.ts`; their imports follow                                                 | 0                      |
| `kalfa/program/src/internal/alone.ts`                       | `git mv` to `internal/alone.test-support.ts`                                                               | -1 file of product     |
| about 25 test and test-support files in `kalfa/program/src` | import paths follow; `Journal.test.ts` and `ProgramTest.test.ts` headers stop naming `@kalfa/program/test` | 0                      |
| `kalfa/program/src/Package.test.ts`                         | P1 goes; P2's list, P6's import and the ledger-entry test's manifest line change; header                   | about -80 test lines   |
| `kalfa/program/src/ViewPackage.test.ts`                     | the manifest lines go                                                                                      | about -6 test lines    |
| `kalfa/program/tsdown.config.ts`                            | new                                                                                                        | about 30               |
| `kalfa/program/tsconfig.build.json`                         | new                                                                                                        | 5                      |
| `kalfa/program/tsconfig.json`                               | `include` gains `tsdown.config.ts`                                                                         | 1                      |
| `kalfa/program/package.json`                                | as above                                                                                                   | about 30 changed       |
| `kalfa/program/LICENSE`                                     | new, ledger's text                                                                                         | 21                     |
| `kalfa/program/README.md`                                   | Install section, entry points, `/test` section goes                                                        | about +15, -25         |
| `kalfa/effect-peers/4.2.0/package.json`                     | `@kalfa/program` dev dependency                                                                            | 1                      |
| `kalfa/effect-peers/4.2.0/src/Run.ts`                       | `findInlined`, `project()` sets `server.deps.inline`                                                       | about 20               |
| `kalfa/effect-peers/4.2.0/src/config.test.ts`               | LE12 list, LE14                                                                                            | about 70 test lines    |
| `.changeset/kalfa-program-*.md` (nine)                      | deleted                                                                                                    | 0                      |
| `.changeset/kalfa-program-first-release.md`                 | new                                                                                                        | 7                      |
| `pnpm-lock.yaml`                                            | from `pnpm install`                                                                                        | generated              |

## Size

1. **Renames.** The six `git mv`s and every import and header that follows. Tests and typecheck green, nothing else
   changes. About 30 files, 1 agent hour.
2. **Build, manifest and the low-end run.** tsdown config, build tsconfig, manifest (keeping `private: true`), LICENSE,
   P1 deleted and the other manifest lines dropped, effect-peers (dev dependency, LE12, `findInlined`, LE14), lockfile.
   B1 to B5 by hand, with the pack output in the pull request body. About 10 files, 2 agent hours, most of it the
   low-end run's test time (unmeasured).
3. **README and the release note.** About 11 files, 0.5 agent hour.
4. **Later, its own small pull request, once tea ships 1059 and 1060:** delete the tea patch, bump tea (see Finding 4),
   drop `private`, delete the README's "not on npm yet" line, and end the pull request with the owner's two
   first-release steps (`.changeset/README.md`, "A package's first release", steps 2 and 3). It also needs ledger's
   first version on npm first, since `workspace:*` packs as ledger's exact version.

The pull request for slices 1 to 3 ends with the owner's two first-release steps for program, marked "after slice 4",
so the acceptance line holds.

## Glossary

No new domain word. "Published package", "Release note" and "Test release" are in `kalfa/GLOSSARY.md` already;
"test support" is the `*.test-support.ts` kind in `node-kinds.json`.

## Findings

1. **A patched dependency in a published package's run-time path ships broken, and no check sees it.** Decision 0046
   patches to keep building, but a patch never reaches a consumer, and publint, attw and `onlyImport` all pass with
   program's patched `answerOf` import (tried). A check like the low end's `LowEndPatched` drift could read
   `patchedDependencies` against every published package's dependencies. Proof: this plan's section "What an outside
   install hits". Not fixed here.
2. **`.changeset/README.md` says "today only `@kalfa/diagnostics`" is published.** On origin/main, `@kalfa/config`,
   `@kalfa/diagnostics` and `@kalfa/git` have no `private` (read each manifest).
3. **https://github.com/kamp-us/tea-fabrika/pull/3330 adds `.changeset/kalfa-program-takeover.md` and edits
   `Package.test.ts` and `README.md`.** Whichever of the two lands second folds the note into the first-release note
   and takes the conflicts.
4. **Moving tea moves all of `next/` and the root.** `@demlik/tea` is one entry in the default catalog. The slice that
   takes tea's new release bumps every user of it, across nine or more 0.x minors (0.31.0 to at least 0.40.0). Program
   could pin tea in its own manifest instead, at the cost of two tea copies in the workspace. A call for slice 4.
5. **tsdown warns that its `tsgo` generator on TypeScript 7.0 is deprecated** and goes in the next minor (seen in every
   tried build). The catalog's comment on tsdown already holds it at 0.23.8 for this.

## Open questions

1. Keep `private: true` until tea ships 1059 and 1060? Lean yes, 85%: npm refuses the install and the root entry
   cannot load.
2. `@kalfa/ledger`: stay a dependency (packs exact), or become an optional peer, as decision 1715 makes a vendor SDK?
   Only `/ledger` and `/view`'s types use it. Lean optional peer, 65%; slice 4's call, not this pull request's.

## What this cannot tell us

- publint and attw ran on a tarball packed by the global pnpm in a scratch folder, with `@kalfa/ledger` set to
  `0.0.0`; the builder's run in the workspace is the real one.
- code-graph saw no entries in the scratch copy, so Doubt 3's `lint:dead` claim rests on git's G10, not on a run here.
- The low-end run's inline cannot be shown to matter until the build pin leaves 4.2.0.
- pnpm's warning-not-error on tea's peer is from memory.

## Second slice: bundle tea

Taken on the ticket after the first slice (https://github.com/kamp-us/tea-fabrika/pull/3337) landed. Instead of
waiting for tea's release, program ships now with our patched tea inside it.

- **Bundle tea.** tsdown copies `@demlik/tea` 0.31.0 with `patches/@demlik__tea@0.31.0.patch` applied into
  `@kalfa/program`'s build, its subpaths too. Why: every published tea asks effect `~4.1.1`
  (https://github.com/kamp-us/demlik/issues/1059), so npm refuses the install, and none has `answerOf`
  (https://github.com/kamp-us/demlik/issues/1060), so the root entry cannot load.
- **tea leaves the published manifest.** It moves from `dependencies` to `devDependencies` (the build and tests need
  it). It is in no published field: `dependencies`, `peerDependencies`, `optionalDependencies`,
  `peerDependenciesMeta`.
- **`effect` stays outside the build,** a peer from `catalog:peers` (`^4.2.0`). The bundled tea imports the app's
  `effect` and carries no copy. tea's other imports (`@standard-schema/spec` and its optional peers: react, ws,
  vitest, fast-check, otel) must not reach a built file; one that does is reported, not added.
- **`"private": true` goes.** Program publishes with the next version pull request.
- **tea's MIT notice ships in the tarball,** copied from the installed tea at build time into `dist/`, never committed.
- **Laws, in a plain `.test.ts`:** (1) `@demlik/tea` is in no published dependency field; (2) no built file imports a
  `@demlik/tea` path; (3) the built files import `effect` and carry no copy of it. The build laws run tsdown in memory.
  The `onlyImport` guard in `tsdown.config.ts` stays, and so do P3, the Vitest inline of tea, the
  `@demlik/tea>effect` override and the low-end run.
- **Proof of the outside install:** the three tarballs (program, ledger, diagnostics) install with npm beside
  `effect@4.2.0` in an empty folder, with no ERESOLVE, one `effect`, and both `@kalfa/program` and
  `@kalfa/program/ledger` load.
- **Docs:** the README's Install section, the first-program tutorial, the release note and `.changeset/README.md`
  drop the "not on npm yet" lines and say tea is bundled until tea ships 1059 and 1060.
