Plancheck-Version: 3

# Plan: @kalfa/git, the memory laws file fits the 20 s budget (ticket 2566)

This is the kalfa packages (`kalfa/git`), today's tooling. It is not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2566. The rule it meets is D3 of the monorepo plan (owner, 2026-11-28,
`docs/monorepo-plan.md` on branch `fabrikalfa/monorepo-plan`): a plain test file finishes in 20 s at `fast` depth on CI,
or it is split or becomes `.integration.`.

**Answer first.** The file is slow for two reasons, both in the test side's seeding, and neither in what a law checks.
Fix both and the whole file drops from 604 s to 156 s at the same 100 runs per law, with no law over 10 s. Then split the
file into one file per law group, about 18 files of 3 to 12 s each. No law runs fewer cases, and no depth setting is
used. Product lines: zero.

1. **WebCrypto's digest waits on a thread for every hash.** The memory subject provides `Digest.layerWebCrypto`, whose
   `digestHex` is an async `crypto.subtle.digest` call. Each hash costs about 38 us against 1 us for `node:crypto`'s
   `createHash`. In S40's CPU profile, 41 s of 99 s is idle and 20 s more is Node's `jobPromise` (the WebCrypto job
   hand-off). Swapping the test seed to `NodeCrypto.layerDigest` from `@effect/platform-node` (already a dev
   dependency) takes S40 from 99 s to 25 s and S45 from 132 s to 43 s.
2. **Each run rebuilds the same history up to ten times.** S40 seeds its one carrier history 8 times per run and S45
   about 10 times, once per limit setting, and each seed hashes every blob, tree and commit again. A memory `Store` is
   a value (copy on write, `ReadonlyMap` fields), so the memory subject can build a history once and hand each seed a
   fresh layer over it. With both fixes, S40 takes 6.7 s and S45 8.6 s at 100 runs.

Either fix alone is not enough (measured): the digest swap alone leaves S45 at 43 s, and the rebuild cache alone leaves
it at 32.5 s.

## Doubts

- **D1. The CI slowdown factor is 1.4 (70%).** The ticket's 858 s on CI against 604 s here gives 1.42. Groups are cut at
  about 12 s here so they fit 20 s on CI with some room. The PR measures every new file on CI, and a file over 20 s
  there gets its group cut again before merge. What settles it: the PR's CI run.
- **D2. About 18 small files is fine (80%).** It is the price of keeping 100 runs everywhere. The other way, fewer
  files at a `fast` count, is blocked today (see "Depth"). When the depth wiring works (ticket 2235 plus the turbo fix
  in Findings), a later ticket can merge groups back and go `runsFor({ fast, full: 100 })`. That later step loses no
  data, so waiting costs nothing.

## Searched first

- `rg -il "test depth|FABRIKA_TEST_DEPTH|KALFA_QUALITY_VITEST_DEPTH|runsFor"` and `"split.*test file|time budget|slow
  test"` and `"webcrypto|layerDigest|NodeCrypto|crypto/Digest"` over `.kalfa/decisions`, `.kalfa/patterns`,
  `.kalfa/runbooks` and `kalfa/git/GLOSSARY.md`. No decision on splitting a test file; D3 is the rule. Hit read:
  `.kalfa/patterns/effect-crypto-through-services.md`: "The program's edge provides the WebCrypto layer, and a test can
  provide another." The memory adapter already asks for `Digest.Digest` and never picks a layer
  (`kalfa/git/src/MemoryRepository.ts:789`), so the swap is the test edge choosing, as the pattern says.
- `kalfa/git/src/Package.test.ts`: K1 refuses any repo package in the manifest but `@kalfa/quality` (the owner's yes of
  2026-11-28, decisions 1712 and 2563). K4 pins `/test` to exactly `FetchTest`, `settings`, `suite`. Both shape this plan.
- `.kalfa/quests/kalfa-markdown-frontmatter-PLAN.md:201`: "Laws run in memory, so a literal `numRuns` passes
  `fabrika/runs-from-depth`." The depth rule is for real IO; an in-memory law may keep a literal count.
- Ticket https://github.com/kamp-us/tea-fabrika/issues/2235 (open): moves tests outside `next/` to
  `@kalfa/quality/vitest` and makes CI set `KALFA_QUALITY_VITEST_DEPTH`.

Installed versions read (`pnpm-workspace.yaml` catalog): effect 4.1.3, @effect/platform-node 4.1.3, @effect/vitest
4.1.3, vitest 5.1.2, fast-check 4.10.2, turbo 2.11.13.

- `effect/dist/crypto/Digest.js:144`: `digestHex` under `layerWebCrypto` maps `webCryptoDigest`, a Promise.
- `@effect/platform-node-shared/dist/NodeCrypto.js:73-75`: `layerDigest` is `Effect.sync` over `createHash(...).digest("hex")`.
  `@effect/platform-node` re-exports it as `@effect/platform-node/NodeCrypto` (its `exports` has `"./*"`).
- vitest 5.1.2's `fileParallelism` doc: "Should all test files run in parallel. Doesn't affect tests running in the same
  file." So a file's laws run one after another, and only more files spread the work over workers.

## How others do it

- **Vitest:** parallelism is per file; tests in one file run in order unless `concurrent`. `concurrent` runs them on one
  worker thread, so it helps only with waiting, not CPU work. Splitting a slow file is Vitest's own answer (the config
  doc above). After fix 1 the laws are CPU work, so `concurrent` would not help; before it, it would only have hidden
  fix 1.
- **Property testing:** fast-check's `numRuns`, Hypothesis's settings profiles (a `ci` and a `dev` profile) and PropEr's
  `numtests` all keep the case count as a setting picked per run. That is our `runsFor`. It is the right tool once the
  depth reaches CI (D2), and the wrong one today.
- **Erlang/OTP Common Test:** a suite's cases run in order, and you split slow work into more suites or test case groups.
  That is the same move as one file per law group. (Read from memory; the network here cannot reach erlang.org or
  vitest.dev, so these two are not re-read today.)
- **Fixture reuse:** building an immutable fixture once and sharing it is standard (pytest's session-scoped fixtures,
  JUnit's `@BeforeAll`). It is safe only when nothing writes to the fixture. M7 below holds that.

## Depth: why no `runsFor` in this PR

The lead asked to weigh the two `runsFor`s. Lean: neither; keep the literal 100. 90% sure.

- `@kalfa/quality`'s `runsFor` (`kalfa/quality/src/vitest/Depth.ts`) reads `KALFA_QUALITY_VITEST_DEPTH`. No workflow
  sets it. Worse, turbo 2 runs tasks in strict env mode, and `turbo.json` lists only `FABRIKA_TEST_DEPTH` in `globalEnv`.
  So even a workflow that set the new name would have it stripped before vitest ran. A law moved to this `runsFor`
  would run `fast` everywhere, the scheduled full run included. That is a loosening.
- `@kampus/vitest`'s `runsFor` reads `FABRIKA_TEST_DEPTH`, which `scheduled.yaml` sets to `full` and turbo hashes. It
  would work, but K1 refuses it: `@kalfa/git` may name no repo package but `@kalfa/quality`, by the owner's ruling. And
  ticket 2235 moves the other kalfa packages off it.
- With both fixes, no law needs fewer cases to fit: the slowest is 9.2 s at 100 runs. So the count question goes away
  for this file.

## The shape

The shared laws stay one suite for any adapter. The memory side runs them in parts. The pattern already exists:
`Rebase.laws(subject, run)` and `Squash.laws(subject, run)` (`RepositoryTest.ts:3455-3460`).

```ts
// kalfa/git/src/SharedLaws.test-support.ts, a sketch. Today's RepositoryTest.ts, git mv'd: its helpers and S1 to S36,
// cut into group functions in today's order. Not exported from /test, so K4 does not change.
import { describe } from "@effect/vitest";

import * as Rebase from "./Rebase.test-support.ts";
import type { Run } from "./Rebase.test-support.ts";
import type { Subject, SuiteOptions } from "./RepositoryTest.ts";
import * as Squash from "./Squash.test-support.ts";

type Laws = (subject: Subject, run: Run) => void;

const reads: Laws = (subject, run) => {
  /* S1, S2, S3, S4, moved as they are */
};
// ... history, spans, ... tree-edits: each a contiguous slice of today's suite body.

/** Every law group, in the order the suite registers them. A new law joins a group; a new group needs its memory file (K6). */
export const GROUPS = {
  reads, // S1 S2 S3 S4
  history, // S5 S6 S7 S8
  spans, // S9
  "no-working-copy": noWorkingCopy, // S10
  "patch-ids": patchIds, // S11 S11b S20 S21 S17
  ranges, // S18 S22
  diffs, // S23 S24 S19
  writes, // S12 S13 S14
  files, // S25 S26 S27 S28
  text, // S29 S30 S36
  "tree-edits": treeEdits, // S31 S32 S33
  rebase: Rebase.clean, // S37 S38
  "rebase-checks": Rebase.checks, // S39 S40
  "rebase-span": Rebase.span, // S41
  squash: Squash.clean, // S42
  "squash-empty": Squash.empty, // S43 S44
  "squash-checks": Squash.checks, // S45
  "squash-span": Squash.span, // S46
} as const satisfies Record<string, Laws>;

export type Group = keyof typeof GROUPS;

/** The describe every adapter's laws sit in: one string, so a law's full name is the same in a part as in the suite. */
export const title = (name: string): string => `${name}: the shared laws of Repository`;

export const runOf = (options: SuiteOptions): Run => ({
  arbitrary: { runs: options.runs, seed: 119120 },
  timeout: options.timeout,
});

/**
 * One group, in the file named for it: `MemoryRepository.<group>.test.ts` runs `<group>`. The group comes from the file's
 * own name, so a file cannot run a group other than the one it is named for; a name that is no group throws on load.
 */
export const part = (name: string, subject: Subject, options: SuiteOptions, file: string): void => {
  const group = groupOf(file); // matches /\.([a-z-]+)\.test\.ts$/ against GROUPS' keys, or throws
  describe(title(name), () => GROUPS[group](subject, runOf(options)));
};
```

```ts
// kalfa/git/src/RepositoryTest.ts after the move: the public /test entry, about 80 lines.
// Keeps Seeded, Subject, SuiteOptions, settings and FetchTest as they are.
export const suite = (name: string, subject: Subject, options: SuiteOptions): void =>
  describe(title(name), () => {
    for (const laws of Object.values(GROUPS)) {
      laws(subject, runOf(options));
    }
  });
```

`suite` walks `GROUPS` itself, so it cannot leave a group out. `ProcessRepository.integration.test.ts:92` keeps calling
`suite("process", processSubject, { runs: 6, ... })` and registers the same laws, by the same names, in the same order.

`Rebase.test-support.ts` and `Squash.test-support.ts` drop `laws` and export the groups above instead (`clean`, `checks`,
`span`; `clean`, `empty`, `checks`, `span`). Each law moves as it is.

```ts
// kalfa/git/src/MemorySeed.test-support.ts, the two seeding fixes, a sketch.
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";

/** The case count and limit every memory part runs at: the count the one file had. */
export const MEMORY: SuiteOptions = { runs: 100, timeout: 300_000 };

interface Built {
  readonly store: MemoryRepository.Store;
  readonly ids: ReadonlyArray<CommitId.CommitId>;
  readonly trees: ReadonlyArray<Tree.TreeId>;
}

// A history's store, built once. A Store is a value: every write makes a new one, so seeds share it safely (M7).
const builtOnce = new WeakMap<History, Built>();

export const memorySubject: Subject = {
  seed: (history, config) =>
    Effect.gen(function* () {
      const built = builtOnce.get(history) ?? (yield* build(history));
      builtOnce.set(history, built);
      const context = yield* Layer.build(MemoryRepository.layer(built.store, config)); // a fresh cell for every seed
      // ... as today
    }).pipe(Effect.provide(NodeCrypto.layerDigest)),
};
// memoryFetchSubject also takes NodeCrypto.layerDigest; it keeps building each seed (no cache there).
```

Each memory part file, 18 of them:

```ts
// The shared laws of Repository, group <group>, on the in-memory adapter at 100 runs (SharedLaws.test-support.ts).
import { memorySubject, MEMORY } from "./MemorySeed.test-support.ts";
import { part } from "./SharedLaws.test-support.ts";

part("memory", memorySubject, MEMORY, import.meta.filename);
```

`MemoryRepository.test.ts` keeps M1 to M6, gains M7, and loses its last line (the `suite` call). M2, M4, M5 and M6 keep
`Digest.layerWebCrypto`, so the browser's digest path is still run on generated input. M1 and M3 run each recorded
vector under both layers.

## One value traced: one run of S45

1. fast-check draws a `texture`; `squashCarrier(texture)` makes one carrier history object, `made.history`.
2. The first `seeding(subject, "unknown ids", made.history, base, ...)` misses `builtOnce`. `build` hashes every blob,
   tree and commit with `createHash`, in the same tick, and the result is kept under `made.history`.
3. The next eight seeds of `made.history` (shallow is a new object from `cutShallow`, so it builds its own) hit the cache.
   Each gets `MemoryRepository.layer(store, settings({ commits: limit }))` or `settings({ bytes: limit })`: a new `Cell`
   over the same store value.
4. A `squash` that writes replaces its own cell's store with a new one; the shared built store is untouched. The next
   seed starts from the history as built.
5. The law's checks run as today. Measured: 86 ms per run against 1,320 ms before.

## Generators

No new generator. M7 reuses `textureArb` and `shapes(texture)` from `History.test-support.ts`:

- **(a)** every shape class `shapes` makes, so the shared store is checked on a root, a merge and a shallow history.
- **(b)** a write of each kind on the first seed: `writeCommit`, `moveRef`, `editTree`, so a cache that shares the cell,
  or a write that changes a held Map in place, shows on the second seed.

## Laws

| Law                                                                                                                                                                   | Kind                    | Inputs                                                                                          | Plant (turns it red)                                                                                                                                                                                        | File                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| Every law the old file held runs, by its full name, in exactly one file: 6 M-laws and the 43 shared laws, `memory: the shared laws of Repository > <title>` unchanged | test, one-off in the PR | the JSON report of the old file (49 names) against the reports of the new files                 | drop a group from `GROUPS`; move a law out of its group into nowhere                                                                                                                                        | the PR body: the two name lists and their diff, which is empty |
| K6 each key of `GROUPS` has exactly one file `MemoryRepository.<key>.test.ts`, and no other `MemoryRepository.*.test.ts` but `MemoryRepository.test.ts`               | test                    | scenario: the package's files as git lists them (`filesUnder`, as K2 does)                      | delete `MemoryRepository.squash-checks.test.ts`; add `MemoryRepository.extra.test.ts`; add a group with no file                                                                                             | `Package.test.ts`                                              |
| A part file's group is its name: `part` with a file name that is no group throws                                                                                      | test                    | scenario: `part` called with `MemoryRepository.nope.test.ts` and with a name with no group part | take the group from an argument the caller writes; accept an unknown name and run nothing                                                                                                                   | `Package.test.ts` (K6, second case)                            |
| K4 unchanged: `/test` exports `FetchTest`, `settings`, `suite` only                                                                                                   | test                    | scenario                                                                                        | export `GROUPS` or `part` from `RepositoryTest.ts`                                                                                                                                                          | `Package.test.ts`                                              |
| M7 two seeds of one history are two stores: a write through the first is seen by the first and not by the second, and the second reads as the history built fresh     | test, generated         | `textureArb`, classes (a) and (b), 100 runs                                                     | cache the whole seeded context (the cell) per history, (b) red; make `add` set into the held `commits` Map in place, (b) red; key the cache by the shape's label, so two histories share one store, (a) red | `MemoryRepository.test.ts`                                     |
| M1 and M3 vectors hold under both digest layers                                                                                                                       | test                    | the recorded git 2.40.1 vectors, fixed (they are git's own answers)                             | a test-side layer that hashes `sha256`, or answers hex in capitals                                                                                                                                          | `MemoryRepository.test.ts`                                     |
| Each new file under 20 s on CI at 100 runs                                                                                                                            | measure, not a law      | the PR's CI run, per-file times from each package's JSON report                                 | (none: D3's own blocking check is M11's, ticket 2507)                                                                                                                                                       | the PR body: before and after table                            |
| Types: the moved laws, `part`, `GROUPS` and both subjects type-check; the integration file still compiles                                                             | type                    | `turbo run typecheck --filter=@kalfa/git`                                                       | give `GROUPS` a value that is not `Laws`                                                                                                                                                                    | `tsc`                                                          |

M7 compares plain snapshots of the store (as `held` in `MemoryRepository.test.ts` does), not the store object, because
of Finding 1.

## Files

| File                                                             | Change                                                                                                                         | Product lines expected |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/git/src/RepositoryTest.ts` → `SharedLaws.test-support.ts` | `git mv`; the suite body cut into 11 group functions, `GROUPS`, `title`, `runOf`, `part`; about 60 lines added, the rest moved | 0                      |
| `kalfa/git/src/RepositoryTest.ts`                                | written again: types, `settings`, `FetchTest`, `suite` over `GROUPS`; about 80 lines                                           | 0                      |
| `kalfa/git/src/Rebase.test-support.ts`                           | `laws` becomes `clean`, `checks`, `span`; about 15 lines changed                                                               | 0                      |
| `kalfa/git/src/Squash.test-support.ts`                           | `laws` becomes `clean`, `empty`, `checks`, `span`; about 20 lines changed                                                      | 0                      |
| `kalfa/git/src/MemorySeed.test-support.ts`                       | `NodeCrypto.layerDigest` in both subjects; `builtOnce`; `MEMORY`; about 20 lines                                               | 0                      |
| `kalfa/git/src/MemoryRepository.test.ts`                         | drop the `suite` line; M7 (about 50 lines); M1 and M3 over both layers (about 10 lines)                                        | 0                      |
| `kalfa/git/src/MemoryRepository.<group>.test.ts` × 18            | new, 5 lines each                                                                                                              | 0                      |
| `kalfa/git/src/Package.test.ts`                                  | K6, about 30 lines                                                                                                             | 0                      |
| `kalfa/git/README.md`                                            | the `/test` paragraph (lines 532-538) stays true; add one line that the memory laws run in one file per group                  | 0                      |
| `kalfa/git/src/CommitEdit.test-support.ts:3`                     | its comment names RepositoryTest.ts; reword if the move makes it wrong                                                         | 0                      |

No file outside `kalfa/git`. No new dependency (`@effect/platform-node` is already a dev dependency). No new script.

## Size

1. **The two seeding fixes, M7, and M1 and M3 over both layers.** The file stays one file and drops from 604 s to about
   156 s, every law under 10 s. Lands whole: nothing reads the cache but `memorySubject`. About 1 agent hour.
2. **The split.** `git mv`, the group functions, `part`, the 18 files, K6, then the CI measure and the name diff in the
   PR. About 2 to 3 agent hours, most of it in moving the suite body without changing a law.

Expected times here (4-core box, one file at a time, 100 runs), per group:

| Group                      | Laws                 | s here  |
| -------------------------- | -------------------- | ------- |
| reads                      | S1 S2 S3 S4          | 9.6     |
| history                    | S5 S6 S7 S8          | 6.1     |
| spans                      | S9                   | 9.2     |
| no-working-copy            | S10                  | 9.2     |
| patch-ids                  | S11 S11b S20 S21 S17 | 11.8    |
| ranges                     | S18 S22              | 7.0     |
| diffs                      | S23 S24 S19          | 7.3     |
| writes                     | S12 S13 S14          | 11.1    |
| files                      | S25 S26 S27 S28      | 11.6    |
| text                       | S29 S30 S36          | 5.1     |
| tree-edits                 | S31 S32 S33          | 8.4     |
| rebase                     | S37 S38              | 8.5     |
| rebase-checks              | S39 S40              | 10.3    |
| rebase-span                | S41                  | 3.4     |
| squash                     | S42                  | 7.6     |
| squash-empty               | S43 S44              | 9.3     |
| squash-checks              | S45                  | 8.6     |
| squash-span                | S46                  | 4.6     |
| (MemoryRepository.test.ts) | M1 to M7             | about 8 |

Before, the slowest laws were S45 132 s, S40 93 s, S42 22 s, S9 20 s, S10 20 s, S27 19 s.

## Is this a setting?

`MEMORY`'s 100 runs and 300 s are test settings in one place, as `SuiteOptions` already is. Not a `fabrika.toml` value:
no program reads them. The group cut is code, as each group is a set of laws, not a number.

## What fact is lost if it is not recorded now

None. The before and after per-law times go in the PR body. Each package's JSON report already keeps per-test times.

## New names

No new domain word for `kalfa/git/GLOSSARY.md`: groups and parts are test tooling. In code, `GROUPS`, `part`, `title`,
`MEMORY`, `builtOnce`. _Avoid_: `shard` (Vitest's word for splitting files across machines, not this), `chunk`.

## Calls taken

- **The digest swap is in the test seed, not the product (95%).** The adapter already takes `Digest` from its caller;
  the pattern says a test may provide another layer. The browser path keeps its laws in M1 to M6.
- **Cache the built store, not the seeded context (90%).** Sharing the cell would let one seed's write reach the next;
  M7 holds the line. Only `memorySubject` caches: a process seed is a git repository on disk that writes change.
- **Groups follow today's order, contiguous (85%).** So the process adapter's run order does not move. A group that
  is over budget on CI is cut again along that order.
- **The group name comes from the file name (75%).** It makes a file that runs the wrong group impossible, at the cost
  of `part` knowing the file naming. The other way, a typed `Group` argument plus a text scan in K6, is weaker.

## Validation

`pnpm format`, `pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/git`, then `--affected` and
`pnpm check` once at the end. The integration suite (`test:integration`, process adapter at 6 runs) runs in CI only.

## What this cannot tell us

- The 1.4 CI factor is one ratio from one run (D1); the PR's CI run is the real number.
- The profile was taken on S40, S45, S9 and S10. Other laws were measured for time after the fix, not profiled.
- After both fixes no single hot spot is left: S9 and S10's profiles spread over Effect's run loop, the History models
  and the expect library. Making the product faster (git's byte sort encodes both names on every compare in
  `internal/object.ts:26`; `tree` and `add` copy every Map of the store, so `build` grows with the square of the
  history) would help a little and is not needed here.

## Open questions

None for the owner. Everything here follows D3, K1, K4 and the crypto pattern.

## Findings

1. **A memory "nothing was written" check cannot see a write in place.** The memory subject's `fingerprint` is the
   store object itself (`MemorySeed.test-support.ts:102`). The laws do `expect(yield* seeded.fingerprint).toEqual(quiet)`.
   vitest's `eq` returns true on `Object.is(a, b)` before it looks inside (vitest 5.1.2, `dist/chunks/index.D5jWOaqm.js`,
   `function eq`, line 953). So a call that changed a held Map or blob bytes in place, without replacing the cell, passes
   S10 and every "nothing was written" check on memory. Types (`ReadonlyMap`) make it unlikely, but blob `Uint8Array`s
   are writable. A fix would make `fingerprint` a plain snapshot, as `held` in `MemoryRepository.test.ts` is. Not
   fixed here.
2. **Ticket 2235 alone will not make `KALFA_QUALITY_VITEST_DEPTH` reach a test.** turbo 2.11 runs tasks in strict env
   mode, and `turbo.json` has only `FABRIKA_TEST_DEPTH` in `globalEnv` (and `CI`, `VITEST_MAX_WORKERS`,
   `PNPM_CONFIG_CONCURRENCY_GROUPS` in `globalPassThroughEnv`). A workflow that sets the new name has it stripped
   before vitest runs, and the cache key does not hash it, so a full run could also replay a fast cached pass. Ticket
   2235's acceptance criteria name the workflows, not `turbo.json`. It should add the new name to `globalEnv`.
3. **`CommitEdit.test-support.ts:3`** says its laws "sit beside RepositoryTest.ts, which is `/test`". Still true after
   the move, but worth a reread in slice 2.
