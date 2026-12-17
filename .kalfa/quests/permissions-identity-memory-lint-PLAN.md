# Plan: keep `@kalfa/permissions/memory` and `@kalfa/identity/memory` out of product code (ticket 2835)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2835. Version: today's tooling, the root `.oxlintrc.json`, which
reaches every folder. oxlint is `1.90.0` in `pnpm-lock.yaml` and in `node_modules`. Lane: `.oxlintrc.json` only. No
file under `kalfa/` changes: `kalfa/identity` is another lane's, and package prose is out of this ticket.

Built on https://github.com/kamp-us/tea-fabrika/pull/2828 (merged), which banned `@kalfa/codehost/memory` the same way.
Its plan is `.kalfa/quests/codehost-memory-lint-PLAN.md`; every call it made on shape (root `rules` plus one "off"
override, the four test globs, no dev glob, type imports refused too, no test that reads the config) holds here
unchanged, and this plan does not argue them again.

```jsonc
// The whole idea: two more names and two more patterns in the ban that is already there.
"no-restricted-imports": [
  "error",
  {
    "paths": [
      { "name": "@kalfa/codehost/memory", "message": "..." },      // there today
      { "name": "@kalfa/permissions/memory", "message": "..." },   // new
      { "name": "@kalfa/identity/memory", "message": "..." },      // new
    ],
    "patterns": [
      { "regex": "(^|/)MemoryHost(\\.[cm]?[jt]s)?$", "message": "..." },                // there today
      { "regex": "(^|/)permissions/src/MemoryStore(\\.[cm]?[jt]s)?$", "message": "..." }, // new: folder and name
      { "regex": "(^|/)MemoryLog(\\.[cm]?[jt]s)?$", "message": "..." },                 // new: name alone
    ],
  },
],
```

The test override at the end of the file is already there and needs no change.

## The answer to the ticket's check

The ticket says: check each package's in-memory adapter, and ban the ones that are only for tests or dev. Both are.

- **`@kalfa/permissions/memory`** is `kalfa/permissions/src/MemoryStore.ts` (`package.json` `exports`). Its `layer`
  keeps a list of relationships the caller hands it. Decision 0025 says every relationship lives on the ledger, and
  the real store's ticket (https://github.com/kamp-us/tea-fabrika/issues/2097) says "no live outside source and none
  in the config". A list handed in by code is exactly that outside source. The README calls it the only store today
  because the Ledger store is not built, not because a product should run on it.
- **`@kalfa/identity/memory`** is `kalfa/identity/src/MemoryLog.ts`. It keeps the membership log in the process, so
  a restart forgets every key and agent. The real log's ticket
  (https://github.com/kamp-us/tea-fabrika/issues/2118) puts it on a ledger stream "so the project outlives a
  restart", and https://github.com/kamp-us/tea-fabrika/issues/2111 made `/memory` the log the `/test` laws run on.
- **Nothing breaks.** No non-test file in the repo imports either entry point or either file (checked below). No
  package outside the two imports `@kalfa/permissions` or `@kalfa/identity` at all, except `kalfa/secrets`, and only
  in its `Guard*` test files.

## How others do it

- **ESLint's `no-restricted-imports` with a test-file override** is the industry's way to keep a test tool out of
  product code (https://eslint.org/docs/latest/rules/no-restricted-imports). oxlint 1.90 ports it; its installed
  schema (`node_modules/oxlint/configuration_schema.json`, `RestrictedPattern`) has `regex` and `message`, and no
  option that scopes a pattern to the importing file. That last point decides the `MemoryStore` call below.
- **The repo already did it once:** PR 2828 (merged today) put the codehost ban in the root `rules`. Adding entries to its `paths` and
  `patterns` lists is the smallest change, and it keeps one ban with one test override.
- **Elm and OTP** have no import-time test tool to fence: Elm has no test-only modules in an app's build, and OTP
  keeps test code in a separate `test/` directory that the release never ships. Our packages ship `/memory` beside
  the product entry points, so the lint is the fence.

## What I checked by running it

oxlint 1.90.0 from the repo's `node_modules`, with a copy of `.oxlintrc.json` plus the new entries, in the session's
scratch folder. The repo's files were only read.

- **The real repo, with the new entries and the test override:** 0 `no-restricted-imports` findings.
- **The real repo, with the test override removed:** the 9 codehost hits PR 2828 knew, plus 6 new ones, every one a
  test file: `kalfa/secrets/src/Guard.test-support.ts:6` (`@kalfa/permissions/memory`), and in `kalfa/identity/src/`
  `MembershipTiming.test.ts:11`, `MemoryLog.test.ts:3`, `Log.test-support.ts:10`, `Spans.test.ts:23`,
  `Membership.types.test.ts:12` (`./MemoryLog.ts`). Permissions' own tests import `./MemoryStore.ts` and are not hit,
  by design (see the call below).
- **A scratch tree, one import per file:** every form of both package names is refused (`import * as`,
  `import type * as`, `export *`, `export { layer }`, a dynamic `import()`, a side-effect `import`).
  `../../permissions/src/MemoryStore.ts` and `../../permissions/src/MemoryStore` are refused, and so are
  `../../identity/src/MemoryLog.ts`, `./MemoryLog.ts` and `../MemoryLog.ts`. These pass: `./MemoryStore.ts` in
  `kalfa/secrets/src/` and in `kalfa/permissions/src/`, `@kalfa/secrets/memory`, `@kalfa/permissions`,
  `@kalfa/identity/test`, `./NotMemoryLog.ts`, `./MemoryLogs.ts`, and both bans in all six test file kinds.

## Calls (mine)

- **Both adapters are test or dev only, so both get the ban (80%).** The reasons are above. Doubt: the owner might
  want a dev server to run on the memory log before 2118 lands. The answer then is the one PR 2828 gave: that file's
  exact path goes into the test override with a comment, the ban stays.
- **`MemoryStore`: match the folder and the name, not the name alone (80%).** `kalfa/secrets/src/MemoryStore.ts` has
  the same name, and an import string cannot tell the two apart: `./MemoryStore.ts` in `kalfa/secrets/src/` and in
  `kalfa/permissions/src/` is the same text, and oxlint has no option that scopes a pattern to the importing folder.
  A name-only regex would refuse secrets' own relative import while `@kalfa/secrets/memory` stays allowed. That is a
  half ban on a store nobody has called a test tool: secrets' README names `memory` a store id a route can point at.
  So the regex is `(^|/)permissions/src/MemoryStore(\.[cm]?[jt]s)?$`. It catches any deep relative path from
  another package, and the package path `@kalfa/permissions/src/MemoryStore.ts`. It costs one gap: a permissions
  product file that imports its own `./MemoryStore.ts` passes. The gap is small. A file inside the package that
  leans on its own stand-in is a different smell from an app using it, and permissions' law P2
  (`kalfa/permissions/src/Package.test.ts`) already pins the root to six names, so `layer` cannot leak out through
  `index.ts`.
- **Not a per-folder override for permissions (85%).** An override for `kalfa/permissions/src/**` could refuse
  `./MemoryStore.ts` there alone. But a later block that sets the same rule replaces its options
  (`.kalfa/quests/lint-block-gaps-PLAN.md`, lines 59 to 60), so the override would have to copy every root entry, and
  each new root entry would silently skip that folder unless someone copied it again. One root list fails safe.
- **`MemoryLog`: the name alone, as PR 2828 did for `MemoryHost` (90%).** It is the only file of that name in the repo,
  so the regex also catches identity's own product files, which PR 2828's shape wants.
- **Secrets' memory store is not banned here (85%).** The ticket names two packages. Whether `@kalfa/secrets/memory`
  is a test tool is its owner's call, and the evidence points the other way. It goes under Findings.
- **The test override stays as it is (90%).** Its comment says "a test tool such as `@kalfa/codehost/memory`",
  which already covers the new names. Same globs, same place.
- **The messages say why, in plain words (90%).** Each one names what the stand-in lacks and where the real one is.

## The shape

The whole change to `.oxlintrc.json`, inside the existing `no-restricted-imports` options:

```jsonc
"paths": [
  { "name": "@kalfa/codehost/memory", "message": "..." },  // unchanged
  {
    "name": "@kalfa/permissions/memory",
    "message": "The memory store is a stand-in for tests: real relationships live on the ledger (decision 0025). Import it only in a test, test support, *Test.ts or fixture file."
  },
  {
    "name": "@kalfa/identity/memory",
    "message": "The memory log is a stand-in for tests: it forgets every key at a restart. Import it only in a test, test support, *Test.ts or fixture file."
  }
],
"patterns": [
  { "regex": "(^|/)MemoryHost(\\.[cm]?[jt]s)?$", "message": "..." },  // unchanged
  {
    // Folder and name: kalfa/secrets/src/MemoryStore.ts has the same name and is not banned.
    "regex": "(^|/)permissions/src/MemoryStore(\\.[cm]?[jt]s)?$",
    "message": "This is @kalfa/permissions/memory's file, a stand-in for tests. Import it only in a test, test support, *Test.ts or fixture file."
  },
  {
    "regex": "(^|/)MemoryLog(\\.[cm]?[jt]s)?$",
    "message": "This is @kalfa/identity/memory's file, a stand-in for tests. Import it only in a test, test support, *Test.ts or fixture file."
  }
]
```

The `max-lines` list, the `no-restricted-properties` rule and both test overrides stay byte for byte.

## One value traced

`import * as MemoryLog from "@kalfa/identity/memory"` in a new product file `kalfa/ci/src/Plant.ts`:

1. oxlint reads the root `rules`: `no-restricted-imports` is on, with the three names and three patterns.
2. No override names `no-restricted-imports` for `kalfa/ci/src/Plant.ts`: the `max-lines` entries name only
   `max-lines`, and the two test overrides match test globs only.
3. `paths` holds `@kalfa/identity/memory`, an exact match, so oxlint reports it with the message, and
   `pnpm lint:oxlint` fails (`--deny-warnings`; it is an error anyway).
4. The same line in `kalfa/ci/src/Plant.test.ts`: the last override sets the rule off, so it passes.
5. `import * as M from "./MemoryStore.ts"` in `kalfa/secrets/src/Plant.ts`: no name matches, and
   `permissions/src/MemoryStore` is not in the text, so it passes. Secrets keeps its own store.

## Laws

All lint, planted by hand in new, untracked files and removed before the commit, as PR 2828 did. No plant edits an
existing file, so `kalfa/identity` source is never touched, even for a moment. Generated inputs do not fit: the input
is a fixed list of import forms, and the list below names each one.

| Law                                                                                                              | Kind | Inputs                                                            | Plant (turns it red)                                                              | File                                                          |
| ---------------------------------------------------------------------------------------------------------------- | ---- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| N1. A product file that imports `@kalfa/permissions/memory` or `@kalfa/identity/memory`, in any form, fails lint | lint | (a) to (f), for each of the two names, in `kalfa/ci/src/Plant.ts` | delete either new `paths` entry: that name's six lines pass                       | `.oxlintrc.json`                                              |
| N2. A product file that imports permissions' `MemoryStore` by a path from outside its folder fails lint          | lint | (g)                                                               | delete the `permissions/src/MemoryStore` pattern: (g) passes                      | `.oxlintrc.json`                                              |
| N3. A product file that imports `MemoryLog` by any relative path fails lint, inside identity or out              | lint | (h)                                                               | delete the `MemoryLog` pattern: (h) passes; anchor it as `(^                      | /)identity/src/MemoryLog...`: (h)'s two in-package lines pass | `.oxlintrc.json` |
| N4. Secrets' memory store is untouched                                                                           | lint | (j) green                                                         | write the permissions pattern as the name alone, `(^                              | /)MemoryStore(\.[cm]?[jt]s)?$`: (j)'s relative line goes red  | `.oxlintrc.json` |
| N5. Test files may still import both                                                                             | lint | (k), the 6 real test imports                                      | delete the import test override: the 6 go red (with PR 2828's 9)                  | `.oxlintrc.json`                                              |
| N6. Every test file kind is covered for the new names too                                                        | lint | (l) green                                                         | drop any one glob from the import test override: (l)'s file of that kind goes red | `.oxlintrc.json`                                              |
| N7. Nothing else in the file moves                                                                               | lint | the file at head                                                  | `git diff .oxlintrc.json` shows only the four new entries; `pnpm lint` green      | `.oxlintrc.json`                                              |

## Generators

Fixed inputs, each a one-line new file, written and deleted by hand.

- (a) `import * as M from "<name>"`
- (b) `import type * as M from "<name>"`
- (c) `export * from "<name>"`
- (d) `export { layer } from "<name>"` (`layer` exists in both)
- (e) `export const load = () => import("<name>")`
- (f) `import "<name>"`
- (g) `kalfa/ci/src/Plant.ts`: `import * as M from "../../permissions/src/MemoryStore.ts"`, and the same without `.ts`
- (h) `kalfa/ci/src/Plant.ts`: `import * as M from "../../identity/src/MemoryLog.ts"`; `kalfa/identity/src/Plant.ts`:
  `import * as M from "./MemoryLog.ts"`; `kalfa/identity/src/internal/plant.ts`: `import * as M from "../MemoryLog.ts"`
- (j) `kalfa/secrets/src/Plant.ts`: `import * as M from "./MemoryStore.ts"`; `kalfa/ci/src/Plant.ts`:
  `import * as M from "@kalfa/secrets/memory"`. Both pass the paths and reach the patterns, so N4's plant is the
  only thing that can turn them red.
- (k) the 6 real test-file imports listed under "What I checked by running it"
- (l) (a) for both names, and (h)'s first line, in one new file of each kind under `kalfa/ci/src/`: `x.test.ts`,
  `x.types.test.ts`, `x.integration.test.ts`, `x.test-support.ts`, `XTest.ts`, `x.fixture.ts`

## Files

| File                                                     | Change                                                        | Product lines expected |
| -------------------------------------------------------- | ------------------------------------------------------------- | ---------------------- |
| `.oxlintrc.json`                                         | two `paths` entries, two `patterns` entries, one comment line | about 20 (config)      |
| `.kalfa/quests/permissions-identity-memory-lint-PLAN.md` | this plan                                                     | 0 (prose)              |

## Size

1. **The lint.** The four entries in `.oxlintrc.json`. Each plant in the laws table seen red or green as it says,
   then every `Plant`/`plant`/`x.*` file deleted; the PR body lists each plant and what it showed.

Checks at the end: `pnpm format`; `pnpm lint` (the whole thing, since CI's PR lint skips three passes). No package
test reads the file, so `turbo run test --affected` reaches nothing new; run it once anyway, as AGENTS.md says.
About half an agent hour.

No new domain words. "Stand-in" is plain English for what the READMEs call the memory store and log.

## What this cannot tell us

- **A permissions product file can import its own `./MemoryStore.ts`.** The cost of not banning secrets' file. P2
  keeps it off the root; nothing keeps it out of, say, `Permission.ts`.
- **A CommonJS `require("@kalfa/identity/memory")` (or permissions') passes.** The same gap PR 2828 has. These are ESM
  packages, so a product file would need `createRequire` to reach it.
- **The rule reads the import text, not where it resolves.** A product file that imports a test-support file which
  re-exports `/memory` is not caught (the same limit PR 2828 named).
- **A file named like a test is trusted as one,** and another repo that uses these packages gets no lint from ours.
- **Once 2097 and 2118 land, the bans stay right only if the Ledger stores ship under other entry points** (both
  tickets say `/ledger`), which they do as written.

## Open questions

None for the owner. Both bans follow from decision 0025 and the two Ledger tickets, and the shape is PR 2828's.

## Findings

- **Other kalfa `/memory` entry points are not checked:** `@kalfa/secrets/memory` (`MemoryStore.ts`),
  `@kalfa/transport/memory` (`MemorySocket.ts`), `@kalfa/ledger/memory` (`MemoryLedger.ts`), `@kalfa/git/memory`
  (`MemoryRepository.ts`) and `@kalfa/ci/memory` (`MemoryBuildHost.ts`), from each `package.json` `exports`. A grep
  outside test files finds each named only inside its own package. Secrets' README treats `memory` as a real store
  id, so it may not be a test tool at all; the others are unread. One ticket could sort them.
- **Neither README says its `/memory` is a stand-in now banned outside tests** (`kalfa/permissions/README.md` line
  126, `kalfa/identity/README.md` line 139). PR 2828 added that clause to codehost's README. Out of this lane; a
  one-line edit each for those packages' owners.
