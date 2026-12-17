# Plan: @kalfa/git, split History.test-support.ts and Fetch.test-support.ts (ticket 2785)

This is the kalfa packages (`kalfa/git`), today's tooling. It is not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2785. The rule it meets is decision 0098: a test-support file shared by
several modules is split per module once it grows past a few hundred lines. The model is PR
https://github.com/kamp-us/tea-fabrika/pull/2784 and its plan, `.kalfa/quests/kalfa-git-shared-laws-split-PLAN.md`.

**Answer first.** Two files, one pure move each. No law's claim, name, order or run count changes.

- `History.test-support.ts` (4,621 lines) splits along its own section banners into 12 files,
  `History.<part>.test-support.ts`, 180 to 665 lines each. The old path stays as an index of about 200 lines that
  re-exports, by name, exactly the 161 names the file exports today. So none of its 35 importers changes.
- `Fetch.test-support.ts` (1,187 lines) splits into 2 helper files and 4 law-group files. The old path stays as an
  index of about 45 lines: the header, the same re-exports, and a `suite` that opens the same `describe` and calls the
  4 groups in today's order. `/test`'s `FetchTest` namespace keeps exactly its names.
- The two `max-lines` overrides (`.oxlintrc.json` lines 144-145) go. Every new file is under the 1,000-line default.
- Proof, as in PR 2784: per-file test-name lists before and after (L1), and a block compare script (L2): every moved
  block appears once, same text up to whitespace, and the index exports the same names as the old file.
- No K7-like shape law. K4 grows by one line instead: `FetchTest`'s own names, the public surface this split can break.

Product lines: zero. No file outside `kalfa/git` but `.oxlintrc.json`.

## Doubts

- **D1. The History index lists its names, it does not `export *` (70%).** About 24 private helpers (`at`, `utf8`,
  `Draw`, `file`, `textFile`, `focus`, `join`, ...) are used across the new files, so they need `export`. With
  `export * from` in the index, those 24 would leak into the module 35 files import, under generic names like `file`
  and `join`. A named list keeps the surface exact by construction, at the cost of a ~185-line list and a second line
  to write when a law needs a new export (tsc points at the missing one). The other way, `export *`, is a 15-line index
  and loses nothing at runtime: `/test/History` (`HistoryTest.ts`) picks its names by hand, and K4 holds it. If the
  lead prefers the short index, only the index and L2's surface check change; no part file does.
- **D2. Part names (80%).** Named for what each section holds (`reads`, `tree-edits`, `diffs`, `merges`, `rebase`,
  ...), as PR 2784 named the shared-law groups. Two that are mine and could read better: `draw` (the history value,
  its texture and the trees it draws) and `diff-carrier`.

## Searched first

- Ticket 2785 (no comments). PR 2784 (merged 2026-11-30): its body states the proof shape: `vitest list
  --staticParse=false --json` per file, and an all-blocks compare where one block (`failure`) was rewrapped by the
  formatter after `export` was added, "same tokens". This plan expects the same and compares with whitespace collapsed.
- `rg -il` over `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/glossary` for "re-export",
  "barrel", "index file", "test-support". Hits read: decision 0098 (split per module past a few hundred lines; review
  checks shape); `patterns/doc-comments.md` (Effect's `index.ts` is a barrel of `export * as X`, private code sits in
  `internal/`); the others name test-support files in passing.
- `.oxlintrc.json`: `max-lines` is `["error", 1000]` (line 5), all lines counted. Line 67: "Delete an entry when its
  file is split." Lines 144-145 are the two entries.
- Importers, by `grep` in `kalfa/git/src`: `History.test-support.ts` has 35 (the 11 `SharedLaws.*` group files,
  `SharedChecks`, `Laws`, `Rebase`, `Squash`, `CommitEdit`, `MergeCommit`, `Fetch`, both seeders, `RepositoryTest.ts`,
  `HistoryTest.ts`, `internal/parse.test.ts`, and more). `Fetch.test-support.ts` has 12, three of them as a namespace
  (`Fetch.test.ts`, both process integration files), and `RepositoryTest.ts` as `export * as FetchTest`.
- `Package.test.ts` K4: `Object.keys(RepositoryTest)` is `["FetchTest", "settings", "suite"]` and `/test/History` is
  `["shapes", "textureArb"]`. It does not look inside `FetchTest`, which is public through `/test`.
- `Rebase.test-support.ts:48`: `interface Run { arbitrary: { runs; seed }; timeout }`, the same shape Fetch's `suite`
  builds. `SharedChecks.test-support.ts` already imports it as a type.
- Installed: vitest 5.1.2, typescript 7.0.2 (`pnpm-workspace.yaml` catalog), oxfmt with `printWidth: 120` and
  `sortImports`. TypeScript 7 has no JS scanner API, so L2 is plain text (PR 2784's finding).
- No module-level side effects or `import.meta` in either file (`grep`), so the place a block lives cannot change what
  it does. Top-level values (`commitIdArb = alphabetText(...)`, `TREE_CARRIER_CLASSES = [...]`,
  `COMMITTER_ACCEPT_CLASSES = SIGNATURE_CLASSES.filter(...)`) are why the import graph must stay a tree; see below.

## How others do it

- **A pure move first, an edit later.** Fowler's "Move Function" and "Move Statements"; Git's advice to keep a move and
  an edit in separate commits so `git blame -C -C` traces lines across files.
- **Git and renames.** Git guesses a rename only past 50% likeness (`git diff -M`). The largest History piece is about
  14% of the old file and the largest Fetch piece about 40%, and each old path keeps living as an index. So no
  `git mv`. (90%.)
- **An index that re-exports.** Effect's `src/index.ts` is a barrel of `export * as X from "./X.js"`, with private code
  in `src/internal/` that the barrel does not reach (read in `node_modules/effect/src`). Erlang states a module's surface
  as an explicit `-export([...])` list (from memory, not re-read today). D1 takes the Erlang side: the index is the
  list.
- **Erlang/OTP Common Test** splits a suite into groups listed in one `all/0`; Fetch's `suite` calling its 4 groups in
  order is that shape, as `GROUPS` is for the shared laws.

## The shape: History

Cut at today's section banners. Each part keeps its blocks in today's order. Two sections are too big for one file and
are cut at a block boundary: the diff section (2183-3162, 980 lines) and the rebase section (3714-4621, 908 lines).

| New file                               | Today's lines | Sections                                                                                              | About |
| -------------------------------------- | ------------- | ----------------------------------------------------------------------------------------------------- | ----- |
| `History.values.test-support.ts`       | 14-531        | Pieces, Commit ids, Ref names, Messages and signatures, Tree ids/modes/paths, Settings                | 530   |
| `History.draw.test-support.ts`         | 532-1075      | The history value (`History`, `Texture`, `Draw`), Trees (`shapes`, `carrier`, `treeCarrier`, `build`) | 560   |
| `History.reads.test-support.ts`        | 1076-1443     | Reads (`readModel`, `readCarrier`, `nameCarrier`)                                                     | 385   |
| `History.tree-edits.test-support.ts`   | 1444-1983     | Edits of `editTree` (`editModel`, `treeEditCarrier`, `withCanary`, `missingId`)                       | 555   |
| `History.model.test-support.ts`        | 1984-2182     | The model (`walkModel`, `basesModel`, `refsModel`, `drawRanges`, `drawPairs`)                         | 210   |
| `History.diffs.test-support.ts`        | 2183-2522     | The diff model (`diffModel`, `ModelDiff`, `blobId`, `EditCase`, `EditCarrier`)                        | 350   |
| `History.diff-carrier.test-support.ts` | 2523-2993     | `EDIT_CLASSES`, `editCarrier`, `reachedEditClasses`                                                   | 485   |
| `History.diff-ranges.test-support.ts`  | 2994-3162     | `LIMIT_CLASSES`, `limitCarrier`, `RANGE_PATCH_CLASSES`, `rangeCarrier`                                | 180   |
| `History.writes.test-support.ts`       | 3163-3350     | Writing a commit and moving a ref                                                                     | 200   |
| `History.merges.test-support.ts`       | 3351-3713     | Merging three trees                                                                                   | 375   |
| `History.rebase.test-support.ts`       | 3714-4364     | Rebase model, classes, `rebaseCarrier`, `rebaseBranches` (460 lines, one function)                    | 665   |
| `History.squash.test-support.ts`       | 4365-4621     | Squash model and carrier, against-git cases                                                           | 270   |
| `History.test-support.ts`              | header        | index: header, 12 `export { ... } from` lists                                                         | 200   |

This follows 0098's "per module": reads is `readFile`/`readText`, tree-edits is `editTree`, diffs is `diff`, merges is
`MergeCommit`, rebase and squash are theirs, writes is `writeCommit` and the ref moves.

**Cross-file helpers.** A word scan (comments and strings stripped) finds these private names used by a later part;
each gets `export` and nothing else. tsc confirms the list (a missing import fails), lint confirms nothing extra (an
unused import fails):

- values: `intBetween`, `at`, `utf8`, `byBytes`, `OFFSETS` (and `pick`, `alphabetText`, `LETTERS`, `WIDE`, `MARKS` if
  tsc says so)
- draw: `Draw`, `file`, `textFile`, `edit`, `BASE_SECONDS`, `refsFor`, `build`
- diffs: `NO_BYTES`, `joined`, `strictUtf8`
- diff-carrier: `numbered`, `replaceAt`
- merges: `Sides`, `bump`, `join`, `focus`, `beside`, `commits`
- rebase: `rebaseBranches`

None of these is in the index's lists.

**The import graph stays a tree.** Every edge goes from a later part to an earlier one, with one exception that is
still not a cycle: `reads` imports `strictUtf8` from `diffs` (today `textModel` at line 1139 uses it from line 2350),
and `diffs` imports nothing from `reads`. A cycle would let a top-level value read a name before it is set; the test
run would fail on load, so the build sees it at once. Builder's call if tsc shows another back edge: move the one
helper block up to the file that needs it first, and say so in the PR body.

```ts
// kalfa/git/src/History.test-support.ts after, a sketch. The header keeps today's text, minus "at the bottom".
// The history value and its generators, shared by every adapter's laws. HistoryTest.ts exports the part a caller of
// `/test/History` needs; the rest is for this package's own laws. Each part lives in History.<part>.test-support.ts;
// this file lists, by name, what the laws may import, so a helper the parts share stays theirs.
// ... (rest of today's header)
export {
  bytesArb,
  commitIdArb,
  // ... every name values exports today, in today's order
} from "./History.values.test-support.ts";
export {
  type FileSpec,
  type History,
  // ...
} from "./History.draw.test-support.ts";
// ... one list per part, in part order
```

```ts
// kalfa/git/src/History.reads.test-support.ts, a sketch; the others look the same.
// What `readFile` and `readText` must answer (ticket 1935, slice 1): the read model and its carriers. Part of the
// history value; History.test-support.ts re-exports what the laws use.
import { Result } from "effect";
import { at, utf8 } from "./History.values.test-support.ts";
import { BASE_SECONDS, Draw, file, refsFor, type FileSpec, type Texture } from "./History.draw.test-support.ts";
import { strictUtf8 } from "./History.diffs.test-support.ts";

export type ReadModel = /* as today */;
// ... every block of lines 1076-1443, as today
```

## The shape: Fetch

| New file                            | Today's lines            | Holds                                                                                                                                                                             | About |
| ----------------------------------- | ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- |
| `Fetch.subject.test-support.ts`     | 60-184, minus 73-90      | What a runner gives (`Hold`, `Gate`, `holdGate`, `FetchSeeded`, `FetchSubject`), Values (`ORIGIN`, `NOWHERE`, `Recorder`, `recorder`, `remoteText`), and the new `FetchLaws` type | 150   |
| `Fetch.carrier.test-support.ts`     | 185-608                  | The carrier, running an attempt, what the laws read                                                                                                                               | 470   |
| `Fetch.answers.test-support.ts`     | 617-758                  | F1, F2, F9                                                                                                                                                                        | 160   |
| `Fetch.holds.test-support.ts`       | 73-90, 760-872           | F21, with `remoteArb`, `settle`, `ENDS_WITHIN`, `endsSoon` (only F21 uses them)                                                                                                   | 150   |
| `Fetch.remotes.test-support.ts`     | 874-984                  | F3, F4, F5                                                                                                                                                                        | 130   |
| `Fetch.credentials.test-support.ts` | 986-1184                 | F6, F7, F8 (the slot, secrets, the span)                                                                                                                                          | 220   |
| `Fetch.test-support.ts`             | 1-11, 609-616, 1185-1187 | index: header (the case list (a) to (q)), re-exports, `suite`                                                                                                                     | 45    |

**How `suite` splits without changing a test.** Today `suite` is one arrow function: it builds `run`, opens
`describe(\`${name}: the laws of fetch\`)`, and registers 10 `it.effect.prop`calls. The law bodies use two names from
the function's scope,`subject`and`run`, and nothing else (`grep`: `options`and`name` appear only in the first two
lines). So each group is a function of exactly those two names, and the law text inside does not change:

```ts
// Fetch.subject.test-support.ts, new. The one new declaration of the whole PR.
import type { Run } from "./Rebase.test-support.ts";

/** One group of the laws of fetch, registered for one subject at one run setting. */
export type FetchLaws = (subject: FetchSubject, run: Run) => void;
```

```ts
// Fetch.answers.test-support.ts, a sketch.
// F1, F2 and F9: what a fetch answers, what it leaves alone, and that a failure adds no commit. Fetch.test-support.ts's
// `suite` runs this group first.
export const answers: FetchLaws = (subject, run) => {
  // Plant: read the answer by text prefix ...   (today's comment, today's text)
  it.effect.prop(
    "F1 the answer: ...",
    // ... every line as today, 2 columns left
    run,
  );
  // F2, F9 the same
};
```

```ts
// Fetch.test-support.ts after: the index.
export {
  holdGate,
  NOWHERE,
  ORIGIN,
  recorder,
  type FetchSeeded,
  type FetchSubject,
  type Gate,
  type Hold,
  type Recorder,
} from "./Fetch.subject.test-support.ts";
export { fetchCarrier, readBack } from "./Fetch.carrier.test-support.ts";

export const suite = (name: string, subject: FetchSubject, options: SuiteOptions): void => {
  const run = { arbitrary: { runs: options.runs, seed: 119120 }, timeout: options.timeout };

  describe(`${name}: the laws of fetch`, () => {
    answers(subject, run);
    holds(subject, run);
    remotes(subject, run);
    credentials(subject, run);
  });
};
```

Why this keeps every test as it is:

- **Names:** `it.effect.prop` inside a function called inside the `describe` callback registers under that describe,
  exactly as when written inline (vitest collects by call order, not by lexical place; the 11 shared-law groups already
  rely on it). Each law's title string is unchanged.
- **Order:** the groups are called in the order their laws stand today: F1 F2 F9 | F21 | F3 F4 F5 | F6 F7 F8.
- **Run counts:** `run` is built once, as today, and the same object reaches every law.
- **The one text change:** each law body moves 2 columns left. oxfmt may then join a line that fits in 120 columns.
  Whitespace only; L2 compares with whitespace collapsed and reports how many blocks are byte-equal besides.
- `suite`'s own block changes (10 laws become 4 calls). It is the only declaration whose text changes in either file;
  the PR body shows it whole.

Calls inside:

- **`settings` comes from `Repository.test-support.ts` in the new files (80%).** Today Fetch imports it from
  `RepositoryTest.ts`, which itself does `export * as FetchTest from "./Fetch.test-support.ts"`: a cycle that works
  only because `settings` is read inside functions. The new files import it from where it is defined, so the cycle
  stays only in the index, as today. `Plain` and `SuiteOptions` stay type imports from `RepositoryTest.ts`.
- **Private carrier helpers the groups use get `export`:** `found`, `EMPTY`, `FETCH_CLASSES`, `reachedClasses`,
  `remoteFor`, `remoteForms`, `call`, `modelRefs`, `expectOutcome`, `eachAttempt`, `refsOfFolders`, `shown`, and
  `remoteText` from the subject file. The index does not re-export them, so `FetchTest` does not grow.
- **`FetchLaws` is not re-exported.** `/test` keeps its surface.

## One value traced

**F21, memory.** `Fetch.test.ts` calls `FetchTest.suite("memory", memoryFetchSubject, { runs: 100, timeout: 300_000 })`
(unchanged). The index's `suite` builds `run = { arbitrary: { runs: 100, seed: 119120 }, timeout: 300_000 }` and opens
`describe("memory: the laws of fetch")`. `answers` registers F1, F2, F9. `holds(subject, run)` registers
`it.effect.prop("F21 cut short at every hold ...", ..., run)`; its body calls `remoteArb`, `settle` and `endsSoon`,
now in the same file, and `fetchCarrier`, `eachAttempt`, `found` from the carrier file, same text. Full name:
`memory: the laws of fetch > F21 cut short ...`, fourth in the file, as today.

**`textureArb`, any importer.** `SharedLaws.reads.test-support.ts` still has `import { ..., textureArb } from
"./History.test-support.ts"`. The index's `export { ... } from "./History.draw.test-support.ts"` names it; the value
is the same `Arbitrary.all({...})` block, same text. `HistoryTest.ts`'s `export { shapes, textureArb } from
"./History.test-support.ts"` resolves the same way, so K4's `["shapes", "textureArb"]` holds.

## Laws

No product code changes, so the laws hold the move. Inputs are fixed, not generated: they are this package's own files,
which is the whole set to check, so there is no `## Generators` list.

| Law                                                              | Kind                               | Inputs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | Plant (turns it red)                                                                                                                                                      | Where                                                                                           |
| ---------------------------------------------------------------- | ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| L1 every test, by file and full name, in order, before and after | one-off check                      | `pnpm exec vitest list --staticParse=false --json=<out>` in `kalfa/git`, on main and on the branch; `diff` of the `(file, name)` list, which must be empty (K4 gains a line, not a test, so its name stays)                                                                                                                                                                                                                                                                                                                                                                 | call `holds` before `answers` (F21 moves up); drop `credentials(subject, run)`; change one law's title; register F3 in two groups                                         | PR body: per-file counts (must match main), and the empty diff                                  |
| L2 every moved block is the same text, once                      | one-off check                      | a short Node script (no dependency, in the PR body, not committed), as PR 2784's: split the old file and the new files into top-level blocks at each column-0 declaration with its comment lines above; key by declared name; for Fetch, also split the old `suite` body into its 10 `it.effect.prop` blocks (with their plant comments), keyed by law id (F1 ...); drop a leading `export `, collapse whitespace; each old block must be found exactly once in the new files with the same text; no new name but `FetchLaws`, the four group functions and the new `suite` | change a law's message; turn a `run` into `{ ...run, arbitrary: { runs: 10, seed: 1 } }`; change one character of a helper; drop a helper; copy one helper into two parts | PR body: the script and its "N blocks, all equal (M byte for byte)" line, for each file         |
| L3 same surface                                                  | one-off check, part of L2's script | the names the old file `export`s, against the names its index re-exports (read from the `export { ... } from` lists)                                                                                                                                                                                                                                                                                                                                                                                                                                                        | add `at` to the History index; leave `rangeCarrier` out; `export *` from `Fetch.carrier`                                                                                  | PR body: "161 = 161", "12 = 12"                                                                 |
| K4, one more line: `FetchTest`'s names are exactly today's       | test                               | `Object.keys(RepositoryTest.FetchTest).sort()` equals `["NOWHERE", "ORIGIN", "fetchCarrier", "holdGate", "readBack", "recorder", "suite"]`                                                                                                                                                                                                                                                                                                                                                                                                                                  | `export *` from `Fetch.carrier.test-support.ts` in the index (`eachAttempt` leaks into `/test`); drop `readBack` from the index                                           | `Package.test.ts`, K4, 1 line; its plant comment gains "leak a carrier helper into `FetchTest`" |
| No override, every file under 1,000 lines                        | lint                               | `pnpm lint`; the two lines gone from `.oxlintrc.json`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | leave either override; a part over 1,000 lines                                                                                                                            | oxlint                                                                                          |
| Types and lint                                                   | type, lint                         | `turbo run typecheck --filter=@kalfa/git`; `pnpm lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | miss an `export` a later part needs; leave an unused import                                                                                                               | tsc, oxlint, `lint:dead`                                                                        |
| Every law still passes, at the same runs                         | test                               | `turbo run test --filter=@kalfa/git`; the process files in CI                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | (the move itself; a load-order cycle fails here)                                                                                                                          | CI                                                                                              |

**Why no K7-like law (75%).** K7 checks each shared-law group against `GROUPS`, a registry the tests run from. Neither
file here has one: the History parts are plain modules, and Fetch's 4 groups are called in one 4-line function. A text
law would only restate the file list. What can actually drift is held already: a part growing back past a few hundred
lines meets the 1,000-line cap with no override, and a helper leaking into `/test` meets K4's new line. The K4 line is
the one law this split earns: `FetchTest` is public through `/test`, nothing checks its names today, and a careless
`export *` in the new index would grow it.

## Files

| File                                                                      | Change                                                                                    | Product lines expected |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/git/src/History.test-support.ts`                                   | index: header, 12 named re-export lists; ~200 lines (from 4,621)                          | 0                      |
| `kalfa/git/src/History.<part>.test-support.ts` × 12                       | new: today's blocks, moved by section; ~24 private helpers get `export`; 180 to 665 lines | 0                      |
| `kalfa/git/src/Fetch.test-support.ts`                                     | index: header, re-exports, `suite` calling 4 groups; ~45 lines (from 1,187)               | 0                      |
| `kalfa/git/src/Fetch.subject.test-support.ts`                             | new: runner types, values, `FetchLaws`; ~150 lines                                        | 0                      |
| `kalfa/git/src/Fetch.carrier.test-support.ts`                             | new: carrier, running, reading; ~13 helpers get `export`; ~470 lines                      | 0                      |
| `kalfa/git/src/Fetch.{answers,holds,remotes,credentials}.test-support.ts` | new: one group function each; 130 to 220 lines                                            | 0                      |
| `kalfa/git/src/Package.test.ts`                                           | K4: one `expect` line and its plant comment                                               | 0                      |
| `.oxlintrc.json`                                                          | delete lines 144-145                                                                      | 0                      |

Not touched: every importer of either file (35 and 12), `HistoryTest.ts`, `RepositoryTest.ts`, both seeders, the memory
files, `Fetch.test.ts`, `README.md`, `GLOSSARY.md`. No new dependency, no new script.

## Size

1. **History.** The 12 parts and the index, one commit with no other edit, so `git blame -C -C` traces it. L1, L2, L3
   run on it. Lands whole: every importer resolves through the index. About 2 agent hours, most of it imports.
2. **Fetch.** The 6 new files and the index, one commit. L1, L2, L3. About 1 agent hour.
3. **Guards.** K4's line and the two `.oxlintrc.json` deletions, one commit. About 0.25 agent hour.

Each slice lands whole on its own; 3 needs 1 and 2 (the overrides go once both files are small).

## Is this a setting?

No. Nothing here is a number or a choice a person makes per run.

## What fact is lost if it is not recorded now

None. L1's, L2's and L3's outputs go in the PR body; the old files stay in git history.

## New names

No domain word for `kalfa/git/GLOSSARY.md`: these are test files. In code: the `History.<part>.test-support.ts` and
`Fetch.<group>.test-support.ts` file patterns, `FetchLaws`, and the group functions `answers`, `holds`, `remotes`,
`credentials`. _Avoid_: `utils`, `helpers`, `common` as a file name (says nothing of what it holds); `shard` (Vitest's
word for splitting runs across machines).

## Calls taken

- **Keep both old paths as indexes (90%).** 35 and 12 importers, `HistoryTest.ts` and `RepositoryTest.ts` need no
  edit, and the import line every law file has stays true. Nothing found argues the other way.
- **No `git mv` (90%).** No piece keeps half of either file.
- **Cut History at its own section banners (85%).** The sections are already the module lines 0098 asks for, and
  keeping each section whole keeps the blocks in the order a reader knows. The two big sections are cut at a declaration
  boundary, never inside a block.
- **Fetch groups follow today's law order (90%).** F1 F2 F9 | F21 | F3 F4 F5 | F6 F7 F8. A regrouping by number would
  move F21 and F9, which L1 forbids.
- **F21's four helpers move with F21 (85%).** Only F21 uses `remoteArb`, `settle`, `ENDS_WITHIN`, `endsSoon` (`grep`).
- **`Run` stays in `Rebase.test-support.ts`, imported as a type (85%).** As `SharedChecks` does; moving it would touch
  Rebase and Squash for no gain here.

## Validation

`pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`, then `--affected`
and `pnpm check` once at the end. L1 to L3 run by the builder and again by the reviewer, each with their own script.
The process integration files run in CI only; L1 covers their names through `vitest list`.

## What this cannot tell us

- The cross-file helper list came from a word scan, so it can be off by a name. tsc and lint catch a miss either way,
  and L2 catches a helper copied into two files.
- L2 compares text with whitespace collapsed. A change inside a string literal's spaces would hide; none is expected,
  and the byte-for-byte count in the PR body shows how many blocks needed the collapse.
- The rebase part stays about 665 lines because `rebaseBranches` is one 460-line function. A pure move cannot cut it.
- No law holds that Fetch's 4 group calls stay in order; only L1, once, does. That was true of the 10 inline laws too.

## Open questions

None for the owner. D1 is the lead's pick inside decision 0098; either way no law changes.

## Findings

1. **`rebaseBranches` in `History.test-support.ts` (lines 3906-4364) is one 460-line function.** It builds every rebase
   and squash case. Cutting it per case class would make the rebase part a few hundred lines; that is an edit, not a
   move, so its own ticket if wanted.
2. **`Fetch.test.ts` runs all 10 fetch laws in one file**, unlike the shared laws, which PR
   https://github.com/kamp-us/tea-fabrika/pull/2742 cut into one memory file per group. With the 4 groups this plan
   makes, the same cut is now possible. It changes test file names, so not here.
3. **Ticket 2785's body says `Fetch.test-support.ts` is 1,243 lines; on main it is 1,187**, and the override says 1,187.
   The ticket was written before a later change trimmed it. Nothing to fix.
