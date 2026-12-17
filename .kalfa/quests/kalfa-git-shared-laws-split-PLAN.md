# Plan: @kalfa/git, split SharedLaws.test-support.ts by its law groups (ticket 2760)

This is the kalfa packages (`kalfa/git`), today's tooling. It is not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2760. The rule it meets is decision 2563: a test-support file shared by
several modules is split per module once it grows past a few hundred lines.

**Answer first.** `kalfa/git/src/SharedLaws.test-support.ts` is 3,474 lines. It holds 11 of the 18 law groups (33 of
the 43 shared laws, S1 to S36), about 600 lines of helpers they share, and the `GROUPS` map with `title`, `runOf` and
`part`. Rebase and squash already sit in `Rebase.test-support.ts` and `Squash.test-support.ts`, as group functions
`(subject, run) => void` that `GROUPS` names. This PR copies that shape for the other 11:

- 11 new files, one per group, named like the memory files: `SharedLaws.<group>.test-support.ts` beside
  `MemoryRepository.<group>.test.ts`. Each holds its group function and the helpers only that group uses.
- 1 new file, `SharedChecks.test-support.ts`, holds the helpers two or more groups use, and the `Laws` type.
- `SharedLaws.test-support.ts` keeps its path and its job as the index: `GROUPS`, `title`, `runOf`, `part`. About 90
  lines.
- Every law body and every helper moves as it is. The only change inside a moved block is an added `export`. Full
  names, their order, and run counts do not change. The reviewer proves it with two one-off checks whose output goes in
  the PR body: a list of every test's full name before and after, and an exact compare of every moved block.
- One new law, K7, keeps the shape: each group function lives in the file named for it.

Product lines: zero. No file outside `kalfa/git`. No file that PR https://github.com/kamp-us/tea-fabrika/pull/2764
changes is touched.

## Doubts

- **D1. The file names `SharedLaws.<group>.test-support.ts` (80%).** They pair one to one with the memory files and
  avoid a clash: the `history` group cannot be `History.test-support.ts`, which is the model. The other way is
  Rebase's style, a file named for the call (`Reads.test-support.ts`, `Writes.test-support.ts`). That breaks on
  `history` and gives vague names (`Text`, `Files`). Either way, no law changes.
- **D2. The writes file stays about 620 lines (75%).** The `writes` group alone is 498 lines (S12 to S14, three long
  laws). 2563 says "a few hundred". Cutting a group in two would change `GROUPS`, add a memory file and change K6,
  which is ticket 2566's ground, not a pure move. If the reviewer reads 620 as too big, that is a follow-up ticket, not
  this PR.

## Searched first

- `rg -il` over `.kalfa/decisions`, `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/glossary` for "split.*test-support",
  "token for token", "git mv". One hit: decision 2563 (read: shared test support is split per module past a few
  hundred lines; review checks shape as well as behavior).
- `.kalfa/quests/kalfa-git-memory-split-PLAN.md` (PR https://github.com/kamp-us/tea-fabrika/pull/2742, ticket 2566):
  made `GROUPS`, `part` and the 18 memory files, and law K6 (`Package.test.ts:253-276`): each key of `GROUPS` has
  exactly one `MemoryRepository.<key>.test.ts`, and a part file's group is its own name. Its call "groups follow
  today's order, contiguous" holds here too: `GROUPS` keeps its order, so the process adapter's run order does not
  move.
- `Rebase.test-support.ts` and `Squash.test-support.ts`: the shape to copy. Each exports group functions typed
  `(subject: Subject, run: Run): void`, imports shared helpers from `Laws.test-support.ts`, and imports nothing from
  `SharedLaws.test-support.ts`. That last point matters: see "No import cycle" below.
- PR https://github.com/kamp-us/tea-fabrika/pull/2764 (open, ticket 2759, merges first) changes
  `MemorySeed.test-support.ts`, `RepositoryTest.ts` (adds a `Plain` type, `Seeded.fingerprint` becomes
  `Effect<Plain>`), `Fetch.test-support.ts`, `MemoryRepository.test.ts`, `README.md` and adds
  `RepositoryTest.types.test.ts`. It does not change `SharedLaws.test-support.ts`. This plan touches none of those
  files. The moved laws read `seeded.fingerprint` only through `toEqual`, so `Plain` changes nothing in them.
- Installed versions (`pnpm-workspace.yaml` catalog): vitest 5.1.2, typescript 7.0.2. TypeScript 7 is the native
  compiler and has no JS scanner API (`require("typescript").createScanner` is `undefined`), so the block compare below
  is plain text, not a tokenizer. That is stricter, not weaker: equal text means equal tokens.

## How others do it

- **Splitting a big test helper file** is plain refactoring: Fowler's "Move Function" and "Split Phase", done as a pure
  move with no edit in the same commit, so a reviewer checks the move apart from any change. Same rule as Git's own
  advice to keep a move and an edit in separate commits so `git blame -C` and `git log --follow` can trace lines.
- **Git and moves:** Git records no renames. It guesses them at diff time when a file is at least 50% like the old one
  (`git diff -M`, default threshold 50%). Lines moved between files are traced by `git blame -C -C`, which finds lines
  copied from any file in the same commit. Here no new file holds more than about 18% of the old one (writes, about 620
  of 3,474 lines), so a `git mv` would not be seen as a rename, and would also force a new `SharedLaws.test-support.ts`.
  So: no `git mv`. `SharedLaws.test-support.ts` keeps its path and its own history; the moved lines are traced with
  `git blame -C -C`. (90%.)
- **Erlang/OTP Common Test** groups cases in `groups/0` and lists them in `all/0`, one suite module per area. `GROUPS`
  is our `all/0`; one module per group is the same move. (From memory; erlang.org was not re-read today.)

## The shape

```ts
// kalfa/git/src/SharedChecks.test-support.ts, a sketch. Every helper that two or more groups of the shared laws use,
// moved from SharedLaws.test-support.ts in today's order, each now `export`ed. Not exported from /test.
import type { Run } from "./Rebase.test-support.ts";
import type { Seeded, Subject } from "./RepositoryTest.ts";

/** One group of laws, registered for one subject at one run setting. */
export type Laws = (subject: Subject, run: Run) => void;

export const nodeAt = (history: History, i: number): History["nodes"][number] => { /* as today */ };
export const nonEmpty = /* ... */;
// expectedCommit, sorted, everyShape, DEFAULT, readBack, isMissing, failure, refused, answered, encodeDiff, isNotUtf8,
// Outcome, diffResult, expectedOutcome, everyEditClass, pathFrom, ReadOutcome, readOutcome, expectRead, readAll,
// everyReadClass, editWant, expectEdit, everyTreeEditClass, editing, answerTree, AUTHOR, readEdited, treeIdFrom, writeCall
```

```ts
// kalfa/git/src/SharedLaws.reads.test-support.ts, a sketch; the other ten files look the same.
// The laws of reading back (S1 to S4), one group of the shared laws of Repository. `GROUPS` in SharedLaws.test-support.ts
// names it, so `/test`'s `suite` and MemoryRepository.reads.test.ts run it.
import { expect, it } from "@effect/vitest";

// ... only what this group uses
import {
  DEFAULT,
  everyShape,
  failure,
  isMissing,
  nonEmpty,
  readBack,
  sorted,
  type Laws,
} from "./SharedChecks.test-support.ts";

/** S1 to S4: read back, unknown ids, refs and walk. */
export const reads: Laws = (subject, run) => {
  // every line as today
};
```

```ts
// kalfa/git/src/SharedLaws.test-support.ts after: the index of the groups, about 90 lines.
import { describe } from "@effect/vitest";

import * as Rebase from "./Rebase.test-support.ts";
import type { Run } from "./Rebase.test-support.ts";
import type { Subject, SuiteOptions } from "./RepositoryTest.ts";
import type { Laws } from "./SharedChecks.test-support.ts";
import { diffs } from "./SharedLaws.diffs.test-support.ts";
// ... one import per group file
import * as Squash from "./Squash.test-support.ts";

export const GROUPS = {
  /* the same keys, the same values, the same order */
} as const satisfies Record<string, Laws>;
// Group, isGroup, title, runOf, PART_FILE, part: unchanged.
```

The groups, their laws, their source lines today, and what moves with them:

| Group           | Laws                 | Lines today | Helpers only this group uses (move with it)                                                        | New file, about |
| --------------- | -------------------- | ----------- | -------------------------------------------------------------------------------------------------- | --------------- |
| reads           | S1 S2 S3 S4          | 740-909     | none                                                                                               | 200             |
| history         | S5 S6 S7 S8          | 910-1188    | none                                                                                               | 310             |
| spans           | S9                   | 1189-1515   | `Extra`, `NO_EXTRA`, `NOTHING_PATCHED`, `patched`, `counted`, `expectSpan`, `editSpans`, `reading` | 480             |
| no-working-copy | S10                  | 1516-1660   | `readPath`                                                                                         | 180             |
| patch-ids       | S11 S11b S20 S21 S17 | 1661-1943   | `patchIds`                                                                                         | 320             |
| ranges          | S18 S22              | 1944-2123   | `isUnclear`                                                                                        | 210             |
| diffs           | S23 S24 S19          | 2124-2357   | `diffCase`                                                                                         | 270             |
| writes          | S12 S13 S14          | 2358-2856   | `REFUSAL_CLASSES`, `MOVE_CLASSES`, `writeAndRead`, `refusedWrite`, `readModelBack`                 | 620             |
| files           | S25 S26 S27 S28      | 2857-3111   | `sampled`, `largestContent`                                                                        | 320             |
| text            | S29 S30 S36          | 3112-3245   | none                                                                                               | 170             |
| tree-edits      | S31 S32 S33          | 3246-3416   | none                                                                                               | 210             |

Each file's group-only helpers go above its group function, in today's order. `SharedChecks.test-support.ts` gets the
rest of lines 130-736, in today's order, about 340 lines plus imports, about 420. The usage map above was made by a
word scan of each group's lines; the build confirms it, since tsc fails on a name a file does not import, and lint
fails on an import a file does not use.

The section banner comments (`// ---- The checks a few laws share ----` and the like) are not law text. Each new file
gets a header in Rebase's style instead: what laws it holds, and that `GROUPS` names it. `SharedLaws.test-support.ts`'s
header is reworded to say it is the index of the groups. These comments are the only lines the compare below lets
change.

### No import cycle

The group files must not import `SharedLaws.test-support.ts`, since it imports them. That is why the shared helpers
and the `Laws` type go to their own file and do not stay in `SharedLaws.test-support.ts`. The other way, keeping the
helpers in `SharedLaws.test-support.ts` and moving `GROUPS` and `part` out, would change the import line of the 18
memory files, `Package.test.ts` and `RepositoryTest.ts` (which PR 2764 also changes). (90%.)

`Laws.test-support.ts` is not the home either: it is shared with the merge-commit, commit-edit and fetch laws, and
adding 340 lines would push it past a few hundred lines, the thing 2563 forbids. (80%.)

## One value traced: S1, on the memory adapter

1. `MemoryRepository.reads.test.ts` calls `part("memory", memorySubject, MEMORY, import.meta.filename)`. Unchanged.
2. `part` reads `reads` from the file name, finds `GROUPS.reads`, and opens `describe("memory: the shared laws of
   Repository", ...)`. Unchanged.
3. `GROUPS.reads` is now the `reads` that `SharedLaws.reads.test-support.ts` exports: the same arrow function, the same
   text.
4. It calls `it.effect.prop("S1 read back: readCommit gives its tree, ...", ..., run)` with the same `run`
   (`runOf(MEMORY)`, 100 runs, seed 119120). The helpers it calls (`everyShape`, `readBack`, `DEFAULT`) are the same
   text, now imported from `SharedChecks.test-support.ts`.
5. The full name is `memory: the shared laws of Repository > S1 read back: ...`, in the same file, in the same place.

## Laws

No product code changes, so the laws here hold the move. Two are one-off proofs for the PR body, as 2742's name list
was. Inputs are fixed, not generated: they are this package's own files, which is the whole set to check.

| Law                                                                                                                                                                                                                                                                                                       | Kind                       | Inputs                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | Plant (turns it red)                                                                                                                                                             | Where                                                         |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| L1 every test, by its full name and file, in the same order, before and after                                                                                                                                                                                                                             | one-off check              | `pnpm exec vitest list --json=<out>` in `kalfa/git`, on main and on the branch. `list` collects and does not run, so the integration file (`process: the shared laws of Repository > ...`) is listed too, with no git process started. Compare the `(file, name)` list, in order, with `diff`; it must be empty                                                                                                                                                                                                                                                 | delete one `it.effect.prop` from a group; swap two laws inside a group; swap two keys of `GROUPS` (the integration file's order moves)                                           | PR body: the count (it must match main's), and the empty diff |
| L2 every moved block is the same text                                                                                                                                                                                                                                                                     | one-off check              | a short Node script (about 60 lines, no dependency, in the PR body, not committed): split the old file and every new file into top-level blocks at each column-0 line that starts a declaration, with the comment lines just above it; key each block by its declared name; drop import blocks and the `export ` added before `const`, `type` and `interface`; each old name must be found exactly once in the new files, with the same text; no new name but `Laws` (moved from its old spot) may appear in the new files outside `SharedLaws.test-support.ts` | change a law's message, a `run` into `{ ...run, arbitrary: { runs: 10, seed: 1 } }`, or one character of a helper; drop a helper; define one helper in two files                 | PR body: the script and its "N blocks, all equal" line        |
| L3 run counts and limits                                                                                                                                                                                                                                                                                  | covered by L2 and the diff | `runOf`, `title`, `part`, `PART_FILE` sit in `SharedLaws.test-support.ts` unchanged; `MEMORY` and the integration file are not touched; L2 covers each `run` passed to each law                                                                                                                                                                                                                                                                                                                                                                                 | change `runOf`'s seed or `runs`, or a law's `run`                                                                                                                                | the diff, and L2                                              |
| K6 unchanged: one memory file per group, and a part file's group is its name                                                                                                                                                                                                                              | test                       | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | as today                                                                                                                                                                         | `Package.test.ts`, untouched                                  |
| K4 unchanged: `/test` exports `FetchTest`, `settings`, `suite` only                                                                                                                                                                                                                                       | test                       | as today                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | export `GROUPS` from `RepositoryTest.ts`                                                                                                                                         | `Package.test.ts`, untouched                                  |
| K7 each group function lives in the file named for it: for each file `SharedLaws.<k>.test-support.ts`, `k` is a key of `GROUPS` and the file exports `GROUPS[k]` (same object); every key of `GROUPS` whose value is not exported by `Rebase.test-support.ts` or `Squash.test-support.ts` has such a file | test                       | scenario: the package's files as git lists them (`filesUnder`, as K6 does), each `SharedLaws.*.test-support.ts` loaded with `import()`                                                                                                                                                                                                                                                                                                                                                                                                                          | define a group again in `SharedLaws.test-support.ts` and point `GROUPS` at it (no file exports it); export `reads` from the history file; add `SharedLaws.extra.test-support.ts` | `Package.test.ts`, about 30 lines                             |
| Types and lint                                                                                                                                                                                                                                                                                            | type, lint                 | `turbo run typecheck --filter=@kalfa/git`; `pnpm lint`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | leave an import a file does not use; miss an import a group needs                                                                                                                | `tsc`, oxlint                                                 |
| Every law still passes, at the same runs                                                                                                                                                                                                                                                                  | test                       | `turbo run test --filter=@kalfa/git`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | (the move itself)                                                                                                                                                                | CI                                                            |

K7 earns its place: without it, a later law could be written inline in `SharedLaws.test-support.ts` again and nothing
would say so. 2563 says review alone holds the shape until a lint rule does (issue 2559); K7 holds this one file now.
(75%: it is cheap, but it is a new rule the owner did not ask for; the lead may drop it without changing the rest.)

## Files

| File                                                             | Change                                                                                                                                                                     | Product lines expected |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/git/src/SharedLaws.test-support.ts`                       | keeps `GROUPS`, `Group`, `isGroup`, `title`, `runOf`, `PART_FILE`, `part` as they are; imports the 11 group files and `Laws`; header reworded; about 90 lines (from 3,474) | 0                      |
| `kalfa/git/src/SharedChecks.test-support.ts`                     | new: the shared helpers and `Laws`, moved, each `export`ed; about 420 lines                                                                                                | 0                      |
| `kalfa/git/src/SharedLaws.<group>.test-support.ts` × 11          | new: one group function and its own helpers each, moved; 170 to 620 lines (table above)                                                                                    | 0                      |
| `kalfa/git/src/Package.test.ts`                                  | K7, about 30 lines; the file header's "K1 to K6" becomes "K1 to K7"                                                                                                        | 0                      |
| `kalfa/git/src/Rebase.test-support.ts`, `Squash.test-support.ts` | untouched: their headers name `SharedLaws.test-support.ts`, still true                                                                                                     | 0                      |
| `kalfa/git/README.md`                                            | untouched: line 538 stays true. (PR 2764 also edits this file.)                                                                                                            | 0                      |

Not touched: `RepositoryTest.ts`, `MemorySeed.test-support.ts`, `Fetch.test-support.ts`, `MemoryRepository.test.ts`,
the 18 memory files, `Laws.test-support.ts`. No file outside `kalfa/git`. No new dependency, no new script.

## Size

1. **The move.** `SharedChecks.test-support.ts`, the 11 group files, the trimmed `SharedLaws.test-support.ts`, in one
   commit with no other edit, so `git blame -C -C` traces it. L1 and L2 run against it. Lands whole: the suite and every
   memory file register the same tests. About 1.5 agent hours, most of it imports.
2. **K7.** A second commit in the same PR. About 0.5 agent hour. Lands whole on top of 1.

Base the branch on main after PR 2764 merges, so L1's "before" list is taken from the main the PR lands on.

## Is this a setting?

No. Nothing here is a number or a choice a person makes per run.

## What fact is lost if it is not recorded now

None. L1's and L2's outputs go in the PR body; the old file stays in git history.

## New names

No domain word for `kalfa/git/GLOSSARY.md`: these are test files. In code, `SharedChecks.test-support.ts` and the
`SharedLaws.<group>.test-support.ts` pattern. _Avoid_: `utils`, `helpers` as a file name (says nothing of what it
holds), `shard` (Vitest's word for splitting runs across machines).

## Calls taken

- **No `git mv` (90%).** No group keeps most of the file; the largest piece is about 18%, far under Git's 50% rename
  guess. `SharedLaws.test-support.ts` keeps its path, so its own log stays whole. Moved lines are traced with
  `git blame -C -C`.
- **Group-only helpers move with their group; shared ones go to `SharedChecks.test-support.ts` (85%).** Each module
  owns its own test support (2563). Putting a cluster in the group that uses it most (say, the read helpers in
  `files`) would make `files` and `tree-edits` import each other: `readEdited` needs the read helpers and `files`
  needs the edit helpers.
- **`Laws` moves to `SharedChecks.test-support.ts` (90%).** So each group's first line changes only by `export`, and
  no group file imports the index.
- **`Run` stays in `Rebase.test-support.ts` (85%).** Moving it would touch Rebase, Squash and their importers for no
  gain in this PR.

## Validation

`pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`, then `--affected`
and `pnpm check` once at the end. L1 and L2 are run by the builder and again by the reviewer. The integration suite
(process adapter) runs in CI only; L1 still covers its names through `vitest list`.

## What this cannot tell us

- L2 matches blocks by their declared name and the column-0 layout. It relies on the file being formatted (it is:
  `pnpm format` runs on it). A block the script cannot name fails the script rather than passing.
- The usage map in "The shape" came from a word scan, so it can be off by a helper. That costs nothing: tsc and lint
  catch a wrong guess, and L2 catches a helper copied into two files.
- `vitest list` in vitest 5.1.2 is assumed to list the integration file without starting git. If it does not, L1 falls
  back to the unit files' `--reporter=json` names, plus a read that `GROUPS`' order is unchanged in the diff.

## Open questions

None for the owner. Everything follows decision 2563 and the shape 2742 already set.

## Findings

1. **`History.test-support.ts` is 4,621 lines and `Fetch.test-support.ts` 1,243.** Both are test support shared by
   several modules, past the few hundred lines decision 2563 allows. Same kind of split as this ticket; not done here.
2. **The `writes` group alone is 498 lines** (S12 to S14). Its file stays about 620 lines (D2). Cutting it in two is a
   change to `GROUPS` and the memory files, so its own ticket if wanted.
