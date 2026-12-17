# Plan: split CI.test.ts into eight law groups (ticket 2810)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2810. Version: today's tooling, `kalfa/ci`. Pull request:
https://github.com/kamp-us/tea-fabrika/pull/2940. Vitest is `5.1.2`, `@effect/vitest` and Effect are `4.1.3`
(`pnpm-workspace.yaml` catalog). Measured on main bb2a952.

**The answer.** `kalfa/ci/src/CI.test.ts` is one file of 22 laws and 2,531 lines. Vitest runs the tests of one file one
after another in one worker, so the file's time is the sum of its laws. It becomes eight files, one per law group, and
the helpers two or more groups use move to a new `CI.world.test-support.ts`. Every law body, name, input and option
moves byte for byte. The slowest group measured 23.3 s here with four groups running at once; no single law is over
30 s, so no law needs to change.

## What the numbers say

**This box is about as fast as CI, not 2 to 3x faster.** The whole file alone took 106.5 s of test time here (4 cores,
`vitest run src/CI.test.ts`, JSON report). CI's three runs took 78.8, 93.7 and 106.8 s. So I read this box's numbers
as CI's numbers, and the contended run below as the closer guess, since turbo runs other packages beside this one.

Per law, the file run alone, in seconds (sum 106.4):

| Law |    s | Law |    s | Law |    s |
| --- | ---: | --- | ---: | --- | ---: |
| C9  | 16.9 | W3  |  6.9 | C7  |  1.7 |
| C1  | 15.4 | S2  |  5.6 | C5  | 0.85 |
| W1  | 10.6 | N3  |  4.7 | C2  | 0.84 |
| N1  |  9.5 | W2  |  4.6 | V3  | 0.81 |
| V1  |  7.6 | S1  |  3.6 | C8  | 0.63 |
| C10 |  7.5 | C4  |  2.6 | C11 | 0.59 |
|     |      | C6  |  2.5 | V2  | 0.58 |
|     |      | N2  | 1.75 | C3  | 0.45 |

Then each proposed group ran as its own `vitest run src/CI.test.ts -t '<group regex>'`, four processes at a time on the
same 4 cores (two batches of four). That stands in for the eight files without writing them:

| Group file                 | Laws                     |  Count | s, 4 at once | s, alone (sum of the table above) |
| -------------------------- | ------------------------ | -----: | -----------: | --------------------------------: |
| `CI.ask.test.ts`           | C1, C2, C3, C8           |      4 |         22.2 |                              17.3 |
| `CI.ledger.test.ts`        | C4, C5, C6, C7, C10, C11 |      6 |         20.5 |                              15.8 |
| `CI.restart.test.ts`       | C9                       |      1 |         22.1 |                              16.9 |
| `CI.watch.test.ts`         | W1, W3                   |      2 |         23.3 |                              17.5 |
| `CI.stream-errors.test.ts` | W2, N3                   |      2 |         11.8 |                               9.3 |
| `CI.endings.test.ts`       | N1, N2                   |      2 |         16.3 |                              11.3 |
| `CI.verdict.test.ts`       | V1, V2, V3               |      3 |         13.1 |                               9.0 |
| `CI.spans.test.ts`         | S1, S2                   |      2 |         13.3 |                               9.3 |
| **total**                  |                          | **22** |              |                                   |

Before: 1 file, 22 laws. After: 8 files, 4 + 6 + 1 + 2 + 2 + 2 + 3 + 2 = 22 laws. All 22 passed in the grouped runs.

**No law alone is too slow.** The floor of any split is the slowest law: C9 at 16.9 s alone and 22.1 s under load. The
three heaviest groups sit at that floor, so more files would not help. If CI's median for `CI.restart.test.ts` or
`CI.ask.test.ts` still goes over 30 s after the merge, the next step is repeated work in C9 and C1, not fewer cases (see
Findings), and that is a new ticket, not this pull request.

## How others do it

- **Vitest splits work by file.** Tests in one file run in order in one worker; files run in parallel
  (`fileParallelism`, default true). Read in Vitest `5.1.2`'s CLI chunk for the 2462 plan
  (`.kalfa/quests/2462-quota-runner-split-PLAN.md`, "How others do it"); the lockfile still pins `5.1.2`. Jest's and
  Vitest's `--shard` also split by file. So the known way to cut one file's time is to split the file.
- **The repo did this once.** https://github.com/kamp-us/tea-fabrika/pull/2755 split `QuotaRunner.test.ts` (83 s) into
  four group files. There the laws were a suite shared by hosts, so a group record and a file-name check made sure each
  group ran once. Here the laws are plain top-level `it.effect.prop` calls in one file with no suite, so the plain way
  fits: each law moves, unchanged, into the file of its group. No group list in code, no file-name decoding, nothing
  that can map a file to the wrong group.
- **Where shared test helpers live.** A shared world builder for a law family lives in a `*.test-support.ts` beside its
  tests (`kalfa/ci/src/CI.test-support.ts`, `Slots.test-support.ts`, `next/packages/libfabrika/src/node/
  ProgramMail.test-support.ts`). Decision [0098](../decisions/0098-each-package-owns-its-own-parts.md): each module owns
  its own test support, and a test-support file shared by several modules is split once it grows past a few hundred
  lines.

## The shape

### Where the helpers go (my call, 80%)

The helpers that two or more groups use go to a new `kalfa/ci/src/CI.world.test-support.ts`, not into
`CI.test-support.ts`. Why: `CI.test-support.ts` is 770 lines and is already shared with three
`src/github/GitHubBuildHost*.test.ts` files, so by 0098 it should not grow by another 200 lines of CI-only helpers. The
new file holds only what the CI laws use to drive CI: the world, the calls and the play loop. Cost: one more file name.
The other way (append to `CI.test-support.ts`) also passes every lint; the lead can pick it, and then the plan below is
the same with that file name.

`CI.world.test-support.ts`, sketch. Each helper moves from `CI.test.ts` with its doc comment, unchanged except `export`
in front:

```ts
// The world the CI laws run in and the calls they make (the eight `CI.<group>.test.ts` files): CI over the memory host and a
// watched memory ledger, request and get as Effects, what an exit said, the play loop that checks CI against the model after
// each call, and the readers of watch and endings. Moved from `CI.test.ts` (ticket 2810) with no change.
export const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
export const REPOSITORY = toRepository("kamp-us/tea-fabrika");
export const STREAM = streamFor(REPOSITORY);
export const hostCalls = /* as today */;
export const world = /* as today */;
export const request = /* as today */;
export const get = /* as today */;
export const stored = /* as today */;
export const calls = /* as today */;
export const trouble = /* as today */;
export const ask = /* as today */;
export const failure = /* as today */;
export const said = /* as today */;
export const tagSaid = /* as today */;
export const play = /* as today */;
// Used by the watch, endings, verdict, stream-errors and spans groups:
export const watchOf = /* as today */;
export const endingsOf = /* as today */;
export const part = /* as today */;
export const waitHeads = /* as today */;
export const caughtUp = /* as today */;
export const allEqual = /* as today */;
export const heldOf = /* as today */;
```

Helpers one group uses stay in that group's file, not exported:

| Helper                                                 | Its group file             |
| ------------------------------------------------------ | -------------------------- |
| `seatsSeen`, `seed`                                    | `CI.ledger.test.ts`        |
| `dropRepeats`                                          | `CI.watch.test.ts`         |
| `endingBuilds`                                         | `CI.endings.test.ts`       |
| `troubles`, `troubled`, `endedWith`                    | `CI.stream-errors.test.ts` |
| `isScalar`, `SPAN_KEYS`, `errorOf`, `STREAM_SPAN_KEYS` | `CI.spans.test.ts`         |

This map came from a script that reads each law's text for each helper name, plus the helpers each helper calls. It is a
guide, not proof: `tsc` and `lint:dead` decide (laws T1 and T2). If a helper turns out shared, it moves to the support
file; if a support export is used by one group only, it moves back into that group's file.

### Each group file

Each file is a header comment naming its laws, the imports its laws use, its one-group helpers, then its laws in the
same order as in `CI.test.ts`, each with the plant comment above it. Sketch of the smallest:

```ts
// C9, the restart law of the CI service over the memory host and a memory ledger (the rest of CI's laws: CI.<group>.test.ts).
// It draws its whole class: every run plays one history of each class, then builds a new CI layer over the same ledger and host.
import { expect, it } from "@effect/vitest";
import { Context, Effect, Equal, Layer } from "effect";
import { buildText, toCommit } from "./BuildHost.test-support.ts";
import { plays, watchedLedger } from "./CI.test-support.ts";
import { get, hostCalls, play, REPOSITORY, RUNS, STREAM, tagSaid } from "./CI.world.test-support.ts";
import * as CI from "./CI.ts";
// ... the rest as C9 needs

// C9. Plant: keep a build's state in the layer, outside the stream, ... (unchanged)
it.effect.prop(
  "C9 restart: a new CI layer over the same ledger and host answers every get as the old one did, and its get(Read.slots) is Equal to the old one's",
  { drawn: historyTexture },
  ({ drawn }) => /* as today */,
  RUNS,
);
```

The import list is whatever `tsc` and oxlint ask for; the sketch is not the list. The file header of `CI.test.ts`
(lines 1 to 3) says how a law waits for the fiber ("reads again after `Effect.yieldNow`, at most 100 times"); that
sentence goes into the support file's header beside `play`, and each group file's header names its laws and points to it.

`CI.test-support.ts` line 1 says it is what the laws of `CI.test.ts` share. It becomes "the `CI.<group>.test.ts` files".

### File names

`CI.<group>.test.ts`, as `CI.types.test.ts` already is. The package's `test` script excludes only
`*.{integration,visual,repo}.test.*`, so all eight run. The groups are named for what their laws claim:

- `ask`: request and get, one id one build, refused asks, one repository per layer.
- `ledger`: how CI reads and writes its Ledger stream: the seat round, start after the append, the Ledger's failures,
  a broken stream, the fiber's writes, stamps.
- `restart`: a new layer answers as the old.
- `watch`: watch answers and `Read.slots` changes.
- `stream-errors`: how watch and endings end on a failure (W2 and N3 are written as twins: "each failure of read or
  wait, before the first ... or after some").
- `endings`, `verdict`, `spans`: their letter's laws.

I kept W2 with N3 rather than in `watch` because `watch` with W2 is 22.1 s alone, the highest group, and W2 and N3 claim
the same thing about two streams. Cost: the W laws sit in two files. 75% sure this beats keeping the letters whole.

### git

`git mv kalfa/ci/src/CI.test.ts kalfa/ci/src/CI.ask.test.ts` (AGENTS.md: move files with `git mv`; C1 to C3 are the
file's first laws), then cut the other seven groups and the support file out of it. Git will not see a rename, since
under 20% of the lines stay, so `git log --follow` stops there; `git log -- kalfa/ci/src/CI.test.ts` still finds the
history.

## One value traced through

C9, from the old file to the new:

1. Today `CI.test.ts` line 1087 registers C9 at the top level of the one file; Vitest runs it after C1 to C8 in the same
   worker, about 16.9 s into a 106 s file.
2. After the split, `CI.restart.test.ts` holds C9 alone. Its body, its name, `{ drawn: historyTexture }` and `RUNS`
   are the same bytes. `RUNS` now comes from `CI.world.test-support.ts`, and is still
   `{ arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 }` with `SEED` = 119120 from `BuildHost.test-support.ts`.
3. `turbo run test --filter=@kalfa/ci` runs `vitest run`, which finds eight `CI.*.test.ts` laws files and gives each a
   worker. C9 starts at once, beside C1, W1 and the rest.
4. C9 draws the same 100 cases from the same seed, builds `world` pieces through the same helpers (now imported), plays
   each history through `play`, and checks a fresh layer. Nothing about it is shared with another file: each law builds
   its own layers inside its own `Effect.scoped`, and `it.effect` gives each its own `TestClock`.
5. The file's time is C9's time: 16.9 s alone, 22.1 s with three other groups running.

## Laws

This change adds no product code and no new law about CI. Its laws are the checks that the move lost nothing and that
the time goal is met.

| Id  | Kind                            | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Generated inputs                     | Plant (what turns it red)                                                                                                                                                                                                                                                                |
| --- | ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | type                            | `pnpm exec turbo run typecheck --filter=@kalfa/ci` is green: every group file and the support file import what they use.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | No: a compile has no input.          | Leave `play` out of `CI.ask.test.ts`'s imports: red.                                                                                                                                                                                                                                     |
| T2  | lint                            | `pnpm lint` is green, `lint:dead`, `lint:layers` and `lint:boundaries` included. `lint:dead` (`code-graph --unreachable`) fails on an export no other file imports; a test file's import counts as a use, and `node-kinds.json` marks `*.test-support.ts` as test support. So every export of `CI.world.test-support.ts` must be imported by a group file. `lint:layers` puts every new file in the `kalfa-ci` row (`layer-rules.json`, `paths: ["kalfa/ci/src"]`), which allows `@kalfa/git`, `@kalfa/ledger` and `@kalfa/config`, the same imports `CI.test.ts` has today. `lint:boundaries` checks package to package, and nothing new crosses a package.                            | No: the input is the repo.           | Move `seatsSeen` into the support file as an export and keep a local copy in `CI.ledger.test.ts`, so no file imports the export: `lint:dead` red with `unused-export`. Put a group file in a folder outside `kalfa/ci/src`'s row that may not import `@kalfa/ledger`: `lint:layers` red. |
| T3  | test, build step, not committed | Exactly the 22 names, each once. Run the package's tests (`nice -n 15 pnpm exec turbo run test --filter=@kalfa/ci --force`), read `kalfa/ci/.turbo/test-report.json`, keep the tests whose name starts with one of the 22 ids followed by a space, and check: 22 names, each exactly once, all `passed`, the set equal to the 22 names on main bb2a952 listed below, all from the eight `CI.<group>.test.ts` files, and per file the counts 4, 6, 1, 2, 2, 2, 3, 2 of the table above. Once also: `src/CI.test.ts` does not exist.                                                                                                                                                      | No: a one-time comparison with main. | Leave V3 out of `CI.verdict.test.ts`: 21 names, red. Keep `src/CI.test.ts` beside the new files: each name twice, red.                                                                                                                                                                   |
| T4  | review, build step              | Nothing in a law changed but where it sits. `git diff -w --color-moved=dimmed-zebra bb2a952 -- kalfa/ci/src` shows every law body and every helper as moved, not changed, except an added `export`. And the option lines are the same set: the 22 lines that close each law (18 `RUNS,` and four explicit `{ arbitrary: { runs: N, seed: SEED }, timeout: 120_000 },` lines: N = 20 for W1, 40 for W3, 30 for V1, 50 for N1) match, line for line, sorted, between `CI.test.ts` on main and the eight new files. The textures (`historyTexture`, `ledgerTexture`, `repeatTexture`, `endingTexture`, `askTexture`, `placeTexture`, and the inline ones) are imported or moved unchanged. | No: a diff of two fixed trees.       | Change C1's `RUNS` to `{ arbitrary: { runs: 50, seed: SEED }, timeout: 60_000 }`: the sorted option lines differ, red.                                                                                                                                                                   |
| T5  | measure, after merge            | The ticket's done-when: each of the eight files under 30 s by median on the fast-times table, over at least 5 CI runs where `@kalfa/ci`'s `test` task ran (not replayed from cache). Before merge, the pull request's own `check.yaml` run gives one turbo Vitest output to read per file.                                                                                                                                                                                                                                                                                                                                                                                              | No: CI's own runs.                   | Put all 22 laws back in one file: one file near 80 to 107 s, red.                                                                                                                                                                                                                        |

T3's plant list and T4 together cover the two ways a move loses a law: it is left out, or it changes.

The 22 names T3 compares against, by id, as on main bb2a952 (the full names are the strings at `CI.test.ts` lines 212,
274, 408, 571, 680, 741, 850, 985, 1088, 1160, 1325, 1445, 1618, 1754, 1801, 1853, 1971, 2025, 2091, 2193, 2321, 2375):
C1, C2, C3, C4, C5, C6, C7, C8, C9, C10, C11, S1, W1, W2, W3, V1, V2, V3, N1, N2, N3, S2. The build copies the 22 full
strings from main into its comparison, rather than from the new files.

No `## Generators` section: no law in this plan draws inputs, and the 22 CI laws keep their own generators unchanged.

## Files

| File                                         | Change                                                              | Product lines expected |
| -------------------------------------------- | ------------------------------------------------------------------- | ---------------------- |
| `kalfa/ci/src/CI.test.ts` → `CI.ask.test.ts` | `git mv`, then keep C1, C2, C3, C8 and their imports                | 0; about 430 lines     |
| `kalfa/ci/src/CI.ledger.test.ts`             | new: C4, C5, C6, C7, C10, C11, `seatsSeen`, `seed`                  | 0; about 750           |
| `kalfa/ci/src/CI.restart.test.ts`            | new: C9                                                             | 0; about 90            |
| `kalfa/ci/src/CI.watch.test.ts`              | new: W1, W3, `dropRepeats`                                          | 0; about 150           |
| `kalfa/ci/src/CI.stream-errors.test.ts`      | new: W2, N3, `troubles`, `troubled`, `endedWith`                    | 0; about 160           |
| `kalfa/ci/src/CI.endings.test.ts`            | new: N1, N2, `endingBuilds`                                         | 0; about 260           |
| `kalfa/ci/src/CI.verdict.test.ts`            | new: V1, V2, V3                                                     | 0; about 260           |
| `kalfa/ci/src/CI.spans.test.ts`              | new: S1, S2, `isScalar`, `SPAN_KEYS`, `errorOf`, `STREAM_SPAN_KEYS` | 0; about 340           |
| `kalfa/ci/src/CI.world.test-support.ts`      | new: the shared helpers above, exported                             | 0; about 220           |
| `kalfa/ci/src/CI.test-support.ts`            | line 1: name the group files instead of `CI.test.ts`                | 0; 1 line              |

No product code changes. No change to `layer-rules.json`, `boundary-rules.json`, `node-kinds.json`,
`unreachable-ledger.json`, `vitest.config.ts` or `package.json`. The three whole-repo lint passes were green on this
branch (bb2a952 plus the empty start commit) before the split: `lint:layers`, `lint:boundaries` and `lint:dead` each exit 0.

## Checks

`pnpm format`, `pnpm lint` (all passes, the three whole-repo ones too, since CI's pull-request lint skips them), then
from `kalfa/ci`: `nice -n 15 pnpm exec vitest run src/CI.*.test.ts` while working, T3 and T4 once, each plant once seen
red and restored, then `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. Report each group
file's time from `kalfa/ci/.turbo/test-report.json`, alone and as part of the package run.

## Size

About 1 to 2 agent hours, one pull request.

1. The whole split as one slice: the `git mv`, the seven new group files, the support file and the one-line header fix.
   It lands whole, because a half split runs some laws twice or not at all.

## Words

No new domain words. "Law group" is a test word for the laws one file runs, as in the 2462 plan; no caller of
`@kalfa/ci` sees it. _Avoid_: "shard" (the old CI split, gone) and "part" (a ledger and database word).

## What this plan cannot tell us

- CI's real per-file times. The numbers here are one box, one run each; a CI runner shares its cores with other
  packages' tests, and the three CI runs already spread from 78.8 to 106.8 s for the same file. The pull request's own
  CI run and T5 are the real measure.
- Whether eight files cost more in total. Each file loads Effect, the ledger and the CI modules once (a few seconds per
  file, outside the ticket's measure, which starts at the first test). The package's whole `test` task may take longer
  in sum even as its slowest file drops from about 100 s to about 23 s.
- Whether 23 s is "well under" 30 s on a slow day. It is the floor C9 sets; see Findings for the next step.

## Findings

- **Repeated work in the played-history laws (C1, C9, W1, N1, V1).** CI folds `Slots` from the whole stream on every
  call (`kalfa/ci/src/CI.ts` line 7), and `play` (`CI.test.ts` line 154) calls `get` for every build after every step,
  so one play reads the stream O(n²) times. C9 also replays the history through `play` with its per-step checks, which
  re-proves C1 before it checks the restart. Dropping that per-step check from C9 would change its body, so it is not
  in this plan. If `CI.restart.test.ts` or `CI.ask.test.ts` stays over 30 s by median on CI, open a ticket to measure
  how much of C9 is the per-step check and whether C9 can play without it. Not measured here.
- **The file sets its own seed.** `CI.test.ts` passes `seed: SEED` in `RUNS` and the four explicit options, with `SEED`
  from `BuildHost.test-support.ts`. `kalfa/quality/src/vitest/Setup.ts` says "A law never sets the seed itself"; the
  setup already sets the global seed. Both values are 119120, so nothing runs differently today, but two sources can
  drift. Not changed here: the brief keeps every option byte for byte.

## Open questions

- Shared helpers in new `CI.world.test-support.ts` (my call, 80%), or appended to `CI.test-support.ts`?
- W2 with N3 in `stream-errors` (my call, 75%), or W letters kept whole in `watch` (22 s alone)?
