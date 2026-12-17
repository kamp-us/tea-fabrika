# Plan: ticket 3358, @kalfa/program takes tea from npm

Ticket https://github.com/kamp-us/tea-fabrika/issues/3358 and its comment. Map:
https://github.com/kamp-us/tea-fabrika/issues/3179. Version: kalfa packages (`kalfa/program`), plus the default catalog's
`@demlik/tea`, which `next/` and the root share. Today's version (`packages/`, `programs/`, `apps/`) stays on
`catalogs.old` (`@demlik/tea` 0.25.0 with its patch) and does not move. Written against the worktree's main
(6028259c3) and its lockfile: effect 4.2.0, tsdown 0.23.8 (patched), vitest 5.1.2, `@demlik/tea` 0.31.0 with
`patches/@demlik__tea@0.31.0.patch`.

`@demlik/tea` 0.40.0 is on npm (published 2026-12-05 22:05 UTC). Read from its tarball (`npm pack @demlik/tea@0.40.0`,
unpacked in a scratch folder) and its changelog
(https://github.com/kamp-us/demlik/blob/main/packages/tea/CHANGELOG.md, 0.32.0 to 0.40.0). Claims marked **read** come
from those files; **scanned** means a script over this repo's sources; nothing here ran the repo's tests on 0.40.0.

## Doubts first

1. **The peer rule narrows; it does not go (75%).** Removing `peerDependencyRules.allowedVersions['@demlik/tea>effect']`
   is in the ticket, but the lockfile holds a second tea: `@demlik/structure-sweep` 0.4.1 depends on `@demlik/tea`
   0.23.0, whose peer is `effect: ~4.1.1`, resolved against effect 4.2.0 (`pnpm-lock.yaml`, the
   `structure-sweep@0.4.1` snapshot). Its newest release, 0.4.2, pins tea 0.27.0, which asks the same. So the rule
   narrows to that one copy, `'@demlik/tea@0.23.0>effect': ^4.2.0`, with a comment naming structure-sweep. pnpm's
   `allowedVersions` takes a `parent@range>peer` key (pnpm docs, `peerDependencyRules`); if pnpm 12.16.1 refuses the
   versioned key, keep the plain key with the new comment. Either way the builder checks that `pnpm install` prints no
   peer warning about tea.
2. **The release age blocks the install for a day (90%).** pnpm refuses a version younger than its minimum release age;
   this repo adds each fresh tea to `minimumReleaseAgeExclude` (commit fe081865e added `0.24.0 || 0.25.0`). 0.40.0 is
   hours old, so the line becomes `'@demlik/tea@0.25.0 || 0.40.0'` (0.31.0 leaves the lockfile).
3. **Some program tests count the engine's journal reads, and 0.40.0 reads more (70% that one goes red).** 0.40.0's
   store boots by a probe: read after the highest position, read the newest record, read from its checkpoint pointer,
   and only then read the whole log when no checkpoint exists (read: `dist/persistence/index.js`, `read()`). Program's
   `owned` wrapper answers every engine read with one whole-log journal read, so a boot is 3 whole reads where 0.31.0
   made 1. A failed write marks the store unloaded, so the next call probes again. `JournalLedger.test.ts` O5 expects
   `["read"]` after a held append; it may now see three. See "When a test goes red".
4. **P7 goes; it does not flip (85%).** The ticket comment allows either. The readiness bar's line 8 deletes manifest
   tests; P7 was its one named exception, kept only while tea was bundled. With tea a regular dependency, tsdown's
   `onlyImport` already fails the build when a built file imports tea and the manifest lists it nowhere. What P7 held
   that the build does not: tea in `dependencies` rather than `peerDependencies`. That choice is decided
   (https://github.com/kamp-us/tea-fabrika/issues/3189#issuecomment-7404166848: "tea a pinned dependency, not a peer")
   and a reviewer sees it in a one-line diff.

## The answer

- **Bump the default catalog's `@demlik/tea` to 0.40.0.** next/, the root and program move together. Program lists it
  in `dependencies` as `catalog:`, which pnpm packs as `"0.40.0"`, exact. Dependency, not peer, as 3189 decided: no
  name of tea is exported, so an app never shares tea's types with program. I agree with the ticket (95%).
- **One product line changes in program:** `answerOf(ctx)(msg, part)` becomes `Cmd.answers(ctx)?.save(msg, part)`
  in `internal/process.ts`. Every other tea name `next/`, `kalfa/` and `fixtures/` import exists in 0.40.0 (scanned).
- **The bundle goes whole:** the patch file, its `patchedDependencies` entry, `inlinedDependencies`, the tsdown
  vendor, copy and file-name config, and the README and release-note lines. The build laws flip: tea and effect are
  imported, and the build copies no package in.
- **Answer ids change:** 0.40.0 keeps part `n` of delivery `d` under `["answer", d, "part", n]`; the patch used
  `["answer", d, n]`. U15 follows. A log written by an earlier build that stopped mid-step writes each kept tool answer
  once more under the new id when it runs again; no tool runs again (traced below). The release note says so.
- **Checks at the end:** `pnpm --filter @kalfa/program pack` packs clean (publint and attw pass) with no `vendor/` in
  the tarball and `"@demlik/tea": "0.40.0"` in its `dependencies`; the three tarballs install with npm beside
  `effect@4.2.0` with no ERESOLVE, and `.` and `/ledger` load.

## How others do it

- **tsdown** writes `inlinedDependencies` only when a build copies a package in, and leaves the field out when it copies
  none (read: tsdown 0.23.8, `mergeInlinedDeps` returns `undefined` on an empty map, and `writeExports` spreads it over
  the manifest). The field follows e18e's proposal (https://github.com/e18e/ecosystem-issues/issues/237): a copied
  dependency is the exception a package declares, a listed dependency the rule.
- **Effect's own packages** list their internal packages as dependencies and `effect` as a peer at `^X.Y.0` of the
  minor they build on. tea 0.40.0 now does the same with its own effect peer (`^4.2.0`, optional; read:
  `package.json`).
- **Elm**: an application pins each package exactly in `elm.json`; a package states ranges. A published kalfa package
  sits between: it pins tea exactly because tea is its private engine, and states a range for effect, which the app
  shares.
- **pnpm's `patchedDependencies`** apply only in the workspace that declares them, never in a consumer's install;
  decision [0046](../decisions/0046-we-build-on-kampus-libraries.md) says the bump that takes the fix deletes the patch.
  This is that bump.

## What 0.40.0 changes for us

Every tea import in `next/`, `kalfa/` and `fixtures/` (190 files in `next/`, 30 in `kalfa/program`; no other kalfa
package and no `fabrikalfa/` file imports tea) was checked name by name against 0.40.0's type files (scanned: each
`import { ... } from "@demlik/tea..."` name looked up in the subpath's `.d.ts` exports). Only `answerOf` is missing:
`kalfa/program/src/internal/process.ts` and `kalfa/program/src/internal/answers.test.ts`. (The scan also flags
`forAll` in `next/apps/fabrika/src/exam/laws-scan.integration.test.ts`; that file's tea imports are text it scans, and
0.31.0 flags it the same.) Neither repo imports `@demlik/tea/resilience` or `@demlik/tea/work-queue`, so the ADR 0047
concept exports (demlik#1057, #1043, #1044, #1048, #1055) break nothing here.

The breaks the changelog names, against what we use:

| 0.32 to 0.40 break                                                                        | Used here?                                                                                   | Verdict                                                               |
| ----------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------------------------------------- |
| `./resilience`, `./work-queue` one export per concept                                     | No import                                                                                    | Nothing to do                                                         |
| `applyCell` and the folds drop a Msg `identity` would drop                                | 74 files call `applyCell`; no machine sets `identity` (`ofMsg`/`ofState`: 0 hits)            | No change in behavior; `CellTable` accepts a machine                  |
| `foldEvents` and the guided folds run the dev checks                                      | `Merger.laws.test.ts`, `Menu.laws.test.ts`, `watchers.test.ts`, 12 `arbGuidedSequence` files | A cell that mutates its State now throws there; the test run shows it |
| `LoggedStore.checkpoint()` writes into the log, not a sibling stream                      | program's `guarded` passes it through; nothing calls it                                      | Nothing to do; `internal/ledger.ts`'s comment goes stale (below)      |
| Store boots by an anchored probe (several reads)                                          | program's `owned` and every store test                                                       | Doubt 3                                                               |
| Non-JSON record fails with `Invalid durable log object`                                   | No test matches `SyntaxError` from the store                                                 | Nothing to do                                                         |
| `Journal.read(stream, after, limit?)`, `ranged?`                                          | program's journals take two arguments and set no `ranged`                                    | Compatible: a reader cuts the tail itself                             |
| A repeated caller id is told apart only within a window                                   | program dispatches no caller id (`dispatch(message)`, `Fired`)                               | Nothing to do                                                         |
| `driveToDone`, `DriveStalledError`, `StoredEventRefusal`, `EventLogReader`, `runStepLoop` | No use                                                                                       | Nothing to do                                                         |
| `InterpretCell`'s `dispatch` returns a Promise                                            | No handler table types it by hand                                                            | Compatible                                                            |

`LoggedStore`'s type is the same in 0.31.0 and 0.40.0 (read: both `runtime-types-*.d.ts`), so program's `guarded`
store still compiles. 0.40.0 adds a hidden fast view (`Symbol("tea.durableView")`) that `guarded` does not copy, so the
engine reads through `readLog`, as it always did on 0.31.0, which had no such view.

## The shape

### `kalfa/program/src/internal/process.ts` (before and after)

```ts
// before
import { answerOf, run, type StoreFailed } from "@demlik/tea/effect";
// ...
const keep = answerOf<Answered>(ctx);
if (keep === undefined) {
  return Effect.die(new Error(`program ${parts.name}: step ${id} cannot keep a tool's answer`));
}
// ...
return Effect.map(
  saved,
  (found) => new Uses(parts.name, id, found, (answered) => keep(answered, answered.use)),
);

// after
import { Cmd, run, type StoreFailed } from "@demlik/tea/effect";
// ...
const answers = Cmd.answers<Answered>(ctx);
if (answers === undefined) {
  return Effect.die(new Error(`program ${parts.name}: step ${id} cannot keep a tool's answer`));
}
// ...
return Effect.map(
  saved,
  (found) => new Uses(parts.name, id, found, (answered) => answers.save(answered, answered.use)),
);
```

The doc comment above `usesFor` says "the cell's `Cmd.answers`" for `answerOf`. 0.40.0's type (read,
`dist/effect/index.d.ts`):

```ts
readonly answers: <M extends { readonly _tag: string }>(ctx: unknown) =>
  | { readonly save: (msg: M, part: number) => Effect.Effect<void>; readonly kept: (part: number) => Effect.Effect<M | undefined> }
  | undefined;
```

The failure text stays, so `docs/reference/failures.md` stays. `kept` is not used here (Finding 3).

### `kalfa/program/package.json`

- `"@demlik/tea": "catalog:"` moves from `devDependencies` to `dependencies`, beside `"@kalfa/ledger": "workspace:*"`.
- `inlinedDependencies` goes. tsdown leaves it out on the next build, so the build agrees.

### `kalfa/program/tsdown.config.ts` (after; a sketch of the lines that stay)

```ts
// What `pnpm build` and `pnpm pack` run: one ES module, one type file and their maps per entry, tests left out. The
// build fails when a built file imports anything but the package's own dependencies and peers and the platform's
// module, or copies a package in, or when publint or attw find a problem in the tarball pnpm packs.
import { defineConfig } from "tsdown";

import pkg from "./package.json" with { type: "json" };

const manifest: { readonly dependencies?: object; readonly peerDependencies?: object } = pkg;

/** The platform's own module, which workerd gives and no package does: the one import past the manifest. */
const PLATFORM = "cloudflare:workers";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    memory: "src/SupervisorMemory.ts",
    ledger: "src/ledger.ts",
    view: "src/view.ts",
    cloudflare: "src/cloudflare/index.ts",
  },
  platform: "neutral",
  tsconfig: "tsconfig.build.json",
  unbundle: true,
  sourcemap: true,
  dts: { sourcemap: true },
  inputOptions: { external: [PLATFORM] },
  // `neverBundle` keeps every package import as written, tea's and effect's too, so nothing is copied into `dist/`.
  deps: {
    neverBundle: true,
    onlyImport: [
      ...Object.keys({ ...manifest.dependencies, ...manifest.peerDependencies }),
      PLATFORM,
    ],
  },
  exports: { devExports: true },
  publint: { level: "error" },
  attw: { level: "error" },
});
```

Gone: the tea paragraph of the header, `join`, `TEA`, `TEA_OUT`, `UNSAFE` and its `oxlint-disable` line, `treeshake`,
`outputOptions.sanitizeFileName`, `alwaysBundle`, `onlyBundle`, `deps.dts`, `copy`. Each entry's comment stays as on
main; the sketch drops them for length.

### `pnpm-workspace.yaml`

```yaml
catalog:
  # next/, the root (tooling) and @kalfa/program, which ships it as an exact dependency. 0.28.0 keys a Msg on `_tag`
  # (demlik#966); 0.40.0 peers effect ^4.2.0 (demlik#1059) and keeps a cell's answers mid-run with `Cmd.answers`
  # (demlik#1060).
  "@demlik/tea": 0.40.0

peerDependencyRules:
  allowedVersions:
    # @demlik/structure-sweep 0.4.1 depends on tea 0.23.0, which asks effect ~4.1.1. tea imports only stable effect
    # modules, which keep semver across a minor. Goes when structure-sweep moves to a tea from 0.40.0 on.
    "@demlik/tea@0.23.0>effect": ^4.2.0

# patchedDependencies: the '@demlik/tea@0.31.0' entry and its three comment lines go.

minimumReleaseAgeExclude:
  - "@demlik/tea@0.25.0 || 0.40.0"
```

`patches/@demlik__tea@0.31.0.patch` is deleted with `git rm`. Then plain `pnpm install`, then
`pnpm install --frozen-lockfile`; the lockfile is never edited by hand. The effect catalog (4.2.0), `catalogs.peers`
(`effect: ^4.2.0`), the `effect-4.2.0` catalog and tea 0.40.0's peer (`^4.2.0`) agree; nothing there moves.

### `kalfa/program/vitest.config.ts`

The tea inline stays: tea from npm still imports `effect`, and on the low-end run (`kalfa/effect-peers/4.2.0`) that
import must reach the low end's copy. Only its comment changes: "tea comes from npm and imports `effect` itself" in
place of the 3207 wording.

### `kalfa/program/src/internal/ledger.ts` (comment only)

Its header says the engine reads a checkpoint stream and that "an engine that starts to keep checkpoints is loud at
once". From 0.40.0 a checkpoint rides inside the log's own append, and the checkpoint stream is read only for logs from
0.39.0 and before (read: `legacyCheckpointKey`). The header says that; the code that answers that stream empty and
refuses a write to it stays.

### Docs

- `kalfa/program/README.md`: the "bundled" paragraph goes; "It depends on `@kalfa/ledger`." becomes "It depends on
  `@kalfa/ledger`, and on `@demlik/tea`, its engine, at one exact version."
- `.changeset/kalfa-program-first-release.md`: the "bundled" paragraph goes. One sentence takes its place: "A process
  log written by a build of this package from before this release, stopped in the middle of a step that used tools,
  keeps each of that step's saved answers once more when it runs again, under the engine's new answer id; no tool runs
  again."
- `kalfa/program/docs/tutorials/first-program.md`: the "Until the package's first release" paragraph and its two code
  blocks (lines 21 to 36) go, so the install is the plain `npm install @kalfa/program effect` above them.
- `kalfa/program/docs/tutorials/index.md` line 13: "needs Node 26 or newer, pnpm, and a checkout of the package's source
  repository" becomes "needs Node 26 or newer and npm".
- `.kalfa/patterns/effect-tagged-value-is-matched.md`: its source line says "re-verify on pin bump". The claim holds on
  0.40.0 (its `docs/glossary.md` still defines a Msg as tagged by `_tag`, now at line 196). Fix the glossary line cite
  and the derived line: `effect@4.2.0` and `@demlik/tea@0.40.0`. The `pnpm-workspace.yaml:39` cite follows the
  catalog line.

## One value traced

**Outside.** An app runs `npm install @kalfa/program effect@4.2.0`. npm reads the tarball's `dependencies`:
`@demlik/tea@0.40.0` and `@kalfa/ledger`. tea's `effect` peer is `^4.2.0`, met by the app's 4.2.0: no ERESOLVE, one
`effect`. `import { Program } from "@kalfa/program"` loads `dist/index.js`, which reaches `dist/internal/process.js`,
whose first lines import `Cmd` and `run` from `@demlik/tea/effect`. Node resolves that from the app's
`node_modules/@demlik/tea`, whose `dist/effect/index.js` imports the app's `effect`. Nothing under `dist/vendor/`
exists.

**Inside, a tool answer.** Delivery 7 runs a step that uses two tools. Use 1 answers; `answers.save(answered, 1)` puts
the message on the log under `["answer", 7, "part", 1]` and succeeds once the log keeps it. The process stops before
use 2. The next life boots, folds the kept answer into the Model (`answers["7"]`, deduped by `use`), runs the step
again, and `Uses` hands use 1 its saved answer: `tool.ts` calls `uses.keep(saved)` again, which 0.40.0 finds already
on the log under that id and writes nothing, and returns the saved answer without running the tool. Use 2 runs.

**At the upgrade.** The same stop, but use 1 was kept by the patched 0.31.0 under `["answer", 7, 1]`. The boot folds it
the same way (the old record is a plain admitted message). The rerun's `uses.keep(saved)` now asks for
`["answer", 7, "part", 1]`, which the log does not hold, so it appends once and folds again; the Model drops the older
copy by `use`. The tool does not run again. That is the "redoes its saves once" in the release note.

## Laws

| Law          | Kind                                                              | What holds                                                                                                                                                                                                         | Plant that turns it red                                                                                                                                                           |
| ------------ | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| B1           | build (`pnpm --filter @kalfa/program build`)                      | A built file imports only the manifest's dependencies and peers, and `cloudflare:workers`.                                                                                                                         | Move tea back to `devDependencies`: `@demlik/tea is imported in internal/process.js but is not included in deps.onlyImport`.                                                      |
| B2           | build (`pnpm --filter @kalfa/program pack`)                       | publint and attw pass on the packed tarball; it holds no `dist/vendor/` and its manifest lists `"@demlik/tea": "0.40.0"` under `dependencies` and no `inlinedDependencies`.                                        | Keep the `copy` line: `dist/vendor/@demlik/tea/LICENSE` is in `tar -tzf` (the builder reads the list).                                                                            |
| P8           | test, `Build.test.ts` (was `Bundle.test.ts`), the build in memory | The build copies no package in: `inlinedDeps` is empty, no built module id is under `/node_modules/`; some built file imports `@demlik/tea/effect`, and some imports `effect`.                                     | `alwaysBundle: [/^@demlik\/tea/]`: the copied list holds tea and tea's modules are in the build. `alwaysBundle: ["effect"]`: effect's modules are in the build.                   |
| P7, P9       | deleted                                                           | P7 (manifest) by bar line 8 (Doubt 4); P9 folds into P8.                                                                                                                                                           | none                                                                                                                                                                              |
| P3           | test, `Package.test.ts`                                           | No patch of the engine at the version the catalog gives program: no `patchedDependencies` key `@demlik/tea@<that version>`. Today's version's `@demlik/tea@0.25.0` patch is another version and passes.            | Add `'@demlik/tea@0.40.0': patches/@demlik__tea@0.40.0.patch` under a comment that links a demlik issue: red.                                                                     |
| U15          | test, `internal/answers.test.ts`, generated                       | In a cell of a logged run, `Cmd.answers(ctx).save(msg, n)` succeeds only once the journal holds the line `["answer", 1, "part", n]`; `kept(n)` then gives `msg`; the same part again appends nothing; part 0 dies. | Pin the catalog's tea to 0.39.0 (no `Cmd.answers`): red at type and run. In the test's own build of the id, drop `"part"`: red for every drawn part, which proves the id is read. |
| U14          | test, `internal/recovery.test.ts` (unchanged)                     | A step answered but not confirmed keeps its tool answers, and every `execute` ran once.                                                                                                                            | In `process.ts`, pass `() => Effect.void` as `Uses`'s keep instead of `answers.save`: (l) is red, `execute` runs twice.                                                           |
| U3, U12, U18 | test, `Tool.test.ts` (unchanged)                                  | Saved answers reach the rerun.                                                                                                                                                                                     | Their existing plants.                                                                                                                                                            |
| LE           | test run, `@kalfa/effect-peers-4.2.0`                             | Program's unit tests pass on the low end with tea from npm.                                                                                                                                                        | Drop the tea inline from `kalfa/program/vitest.config.ts`: tea's `effect` resolves to the build pin. Not red today (both are 4.2.0); the 3207 plan says so.                       |
| I            | by hand, outside install (below)                                  | The three tarballs install with npm beside `effect@4.2.0`, no ERESOLVE, one `effect`, and `@kalfa/program` and `@kalfa/program/ledger` load.                                                                       | Set the catalog's tea to 0.39.0: npm's ERESOLVE on `effect@"~4.1.1"`.                                                                                                             |

U15's header says "the engine" for "the patched engine", and its title drops `answerOf`. Bundle.test.ts moves with
`git mv` to `Build.test.ts`, since nothing is bundled now; its header comment says what P8 holds and drops the
demlik links. `Package.test.ts`'s header drops "each patch of the engine names its upstream issue (decision 0046)" for
"no patch of the engine program ships on (decision 0046: the bump that takes the fix deletes the patch)".

P3 and P8 read one file or one build at head, so no generated input reaches them; P3's two classes (the version program
uses, another version) are both live in today's workspace file.

## Generators

U15 keeps its draws (`fast-check`, `runsFor`, seed `SEED`):

- **(o)** distinct parts from 1 up, in a drawn order: each part's line holds its own id. The "drop `part`" plant reaches
  it.
- **(r)** a part sent again after it was kept: zero lines appended. It passes (o)'s id check and reaches tea's "already
  on the log" rule.
- **(z)** part 0: a defect. Plant: pin tea to 0.39.0, where the call does not exist.
- **(k)** new: after each save, `kept(n)` gives the saved message. Plant: compare `kept(n + 1)`, which is `undefined`
  for the last part.

## When a test goes red

The bump moves 190 `next/` files' engine. The builder runs the checks below and sorts each red test:

- **Read counts.** A test that counts the engine's journal reads (O5 in `JournalLedger.test.ts`: "it reads once more,
  and calls nothing after") takes its count from 0.40.0's probe (Doubt 3), with a comment saying the count is tea's.
  The law's point, that the copy writes nothing after a takeover, stays.
- **U15 ids.** As in the Laws table.
- **A dev-check throw** in `foldEvents` or a guided fold is a cell that mutates its State or returns a function in a
  Cmd: a real bug in that machine. Fix the machine in this pull request if it is a few lines; else stop and report it
  with the file and Msg.
- **Anything else** is a possible tea bug: write the repro, file it on demlik the same day, and patch only if the bump
  must land first (decision 0046). Report it either way.

## Checks

```sh
pnpm install && pnpm install --frozen-lockfile        # after the catalog edit; no peer warning about tea
pnpm format
nice -n 15 pnpm exec vitest run kalfa/program/src/internal/answers.test.ts kalfa/program/src/Build.test.ts kalfa/program/src/Package.test.ts kalfa/program/src/internal/recovery.test.ts
nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/program --filter=@kalfa/effect-peers-4.2.0
nice -n 15 pnpm exec turbo run test typecheck --filter='./next/**'
pnpm --filter @kalfa/program pack --pack-destination <scratch>/packs   # publint and attw run; B2
tar -tzf <scratch>/packs/kalfa-program-0.0.0.tgz | grep -c vendor       # 0
tar -xOzf <scratch>/packs/kalfa-program-0.0.0.tgz package/package.json  # dependencies: "@demlik/tea": "0.40.0"
pnpm lint
pnpm check
```

The outside install (I), in an empty folder outside the repo, after packing `@kalfa/ledger` and `@kalfa/diagnostics`
the same way: `npm install effect@4.2.0 <the three .tgz>`, then `npm ls effect` (one copy), then
`node --input-type=module -e 'await import("@kalfa/program"); await import("@kalfa/program/ledger")'`. The pull request
body carries the pack list and these outputs. No `*.integration.test.*` runs on the laptop; the scheduled integration
leg runs them after merge.

## Files

| File                                                | Change                                                                                 | Product lines expected |
| --------------------------------------------------- | -------------------------------------------------------------------------------------- | ---------------------- |
| `pnpm-workspace.yaml`                               | catalog tea 0.40.0 and comment; peer rule narrowed; patch entry gone; release-age line | about 10 changed       |
| `patches/@demlik__tea@0.31.0.patch`                 | `git rm`                                                                               | -148 (patch)           |
| `pnpm-lock.yaml`                                    | from `pnpm install`                                                                    | generated              |
| `kalfa/program/package.json`                        | tea to `dependencies`; `inlinedDependencies` gone                                      | about 5                |
| `kalfa/program/tsdown.config.ts`                    | tea copy config gone                                                                   | about -35              |
| `kalfa/program/src/internal/process.ts`             | `Cmd.answers`                                                                          | 4                      |
| `kalfa/program/src/internal/ledger.ts`              | header comment                                                                         | 0 (comment, about 4)   |
| `kalfa/program/vitest.config.ts`                    | comment                                                                                | 0 (comment, 2)         |
| `kalfa/program/src/Bundle.test.ts`                  | `git mv` to `Build.test.ts`; P7 and P9 go; P8 flips                                    | about -50 test lines   |
| `kalfa/program/src/Package.test.ts`                 | P3 flips; header                                                                       | about 10 test lines    |
| `kalfa/program/src/internal/answers.test.ts`        | U15 on `Cmd.answers`, new id, (k)                                                      | about 15 test lines    |
| `kalfa/program/src/JournalLedger.test.ts`           | O5's read count, only if red (Doubt 3)                                                 | about 3 test lines     |
| `kalfa/program/README.md`                           | bundled lines go; depends line                                                         | about -3, +1           |
| `kalfa/program/docs/tutorials/first-program.md`     | pack-from-checkout block goes                                                          | about -16              |
| `kalfa/program/docs/tutorials/index.md`             | needs line                                                                             | 1                      |
| `.changeset/kalfa-program-first-release.md`         | bundled paragraph goes; upgrade sentence                                               | about 3                |
| `.kalfa/patterns/effect-tagged-value-is-matched.md` | cites and derived line                                                                 | 3                      |

## Size

1. **The bump.** Catalog, peer rule, release age, patch and its entry gone, `pnpm install`, `process.ts`, U15,
   `ledger.ts`'s comment, and any read-count test (Doubt 3). Tests and typecheck green for program, the low end and
   `next/`. About 8 files plus the lockfile; 1 to 2 agent hours, most of it the `next/` test run and sorting what is red.
2. **The build.** `package.json`, `tsdown.config.ts`, `vitest.config.ts`'s comment, `Build.test.ts`, P3. Pack check
   and the outside install, outputs in the pull request. About 5 files, 1 agent hour.
3. **Docs.** README, tutorial and its index, release note, pattern doc. About 5 files, 0.5 agent hour.

Each slice lands green alone; one pull request carries all three. The pull request says "Closes #3358" and ends with
the first-release steps of `.changeset/README.md` that program still needs (the owner's hand publish), since program
is the last of the nine.

## Glossary

No new domain word. "Answer part" is tea's word and never reaches program's callers.

## Findings

1. **A program boot on the Ledger now reads the whole stream three times.** `owned` answers every engine read with
   one whole-log read (`internal/owned.ts`, `read`), and 0.40.0's boot probe makes three engine reads where 0.31.0 made
   one (Doubt 3). Each runner wake pays it. A fix inside `owned`: keep the last view and read only entries after its
   real head, which still sees a newer open, since opens are appended. Not fixed here: a new ticket, measured first
   (count `RemoteLedger.read` calls per boot in `JournalLedger.test-support.ts`, which already counts them).
2. **`structure-sweep` drags an old tea into the lockfile.** 0.4.1 and 0.4.2 both pin a tea that asks effect
   `~4.1.1` (`npm view`), which keeps the peer rule alive (Doubt 1). An upstream issue on demlik, filed by the lead.
3. **`kept(part)` could replace program's boot read of saved answers.** `usesFor` loads the whole Model at boot to find
   a step's answers; `Cmd.answers(ctx).kept(use)` reads one answer by part. It changes when the answers are read, so
   it is its own ticket, not this bump.
4. **`.kalfa/patterns/durable-objects-sleep.md` is derived from `@demlik/tea@0.25.0`**, today's version's tea. It does
   not move here; it goes stale when today's version goes.
5. **`kalfa/git/docs/tutorials/first-commit.md` still packs from a checkout** (line 11). Git publishes with the same
   nine; its block goes at that release, by git's own ticket.

## Open questions

None for the owner. The calls above, with how sure:

- P7 is deleted, not flipped (85%, Doubt 4).
- The peer rule narrows to `'@demlik/tea@0.23.0>effect'` (75%, Doubt 1).
- `Bundle.test.ts` is renamed `Build.test.ts` (70%: nothing is bundled now; keeping the name is fine too).
- U15 stays as a contract law on tea's `Cmd.answers` rather than going with the patch (85%: it is what makes a later
  bump that breaks the wait loud).
- The upgrade sentence goes in the first-release note, though no release ran on the patch (80%: the lead asked, and a
  log packed from a checkout by the tutorial could exist).

## What this cannot tell us

- No test of this repo ran on 0.40.0. The name scan finds missing exports, not changed behavior; the `next/` run is
  the real check, and the integration tests that run only on CI's scheduled leg (`next/apps/fabrika`'s recovery and
  mail laws among them) are seen only after merge.
- Doubt 3's read counts come from reading 0.40.0's `read()`, not from a run.
- The `parent@version>peer` key form is from pnpm's docs, not tried on pnpm 12.16.1.
