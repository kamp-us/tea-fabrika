# Plan: the six slow `@kalfa/ci` test files under 30 s (ticket 3367)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3367. Parent map: https://github.com/kamp-us/tea-fabrika/issues/3373.
Version: today's tooling, `kalfa/ci`. Branch `umut/t3367-ci-slow-files`, measured on main `0d8b2fb64`. Installed:
effect 4.2.0, `@effect/vitest` 4.2.0, vitest 5.1.2, fast-check 4.10.2 (`pnpm-workspace.yaml` catalog). Test files only:
no product line changes, no case count changed, no claim dropped. `kalfa/effect-peers` and `.github/ci/config.json`
are not touched; `@kalfa/effect-peers-4.2.0` does not run `@kalfa/ci`'s tests.

**Doubt at the top (under 80%):**

- **The package's `test` task will not reach 120 s from structure alone (75% sure it stays above).** Today's median is
  178 s. Splitting a file only moves its time to another worker, and most of the package's CPU is product code: CI
  decodes every Ledger entry again on every `get` (Findings 1). My projection after this plan is 160 to 178 s. The
  per-file bar (each of the six under 30 s by median) is reachable, and this plan aims at it. The package bar needs a
  fast count (the map's Q1) or the product finding, each a follow-up, not planned here.
- **The microtask change may help CI much less than the laptop (65% sure it saves under 15% on CI).** On the laptop it
  cut the polling-heavy files 1.6x to 2.3x. CI's numbers suggest its event-loop turns are cheap next to its CPU (see
  "What the numbers say"). The splits do not depend on it: they reach the per-file bar alone.

```text
The whole idea.
  Where the time goes (laptop CPU profiles):
    C12, S3, C10 and the other catch-up laws wait for CI's fiber by polling: `quiet` and `settled` call Effect.yieldNow
    up to 230 times per wait. Each yield is one setImmediate turn of Node's event loop: 16 to 27 us here, against 0.1 us
    for a microtask. C12 spent 44% of its time idle between those turns, S3 36%.
    C1, W1, W3 and the Slots laws are CPU-bound: idle 1-2%. C1 spends 44% in Schema decoding inside CI's own fold.
  Two levers, no law weakened:
    1. Split four files by law group, so Vitest runs the groups on two workers at once:
       CI.catchup -> CI.catchup (C12) + CI.catchup-failures (C14, C15, C16)
       CI.spans -> CI.spans (S1, S2) + CI.spans-catchup (S3)
       CI.ending-recovery -> CI.ending-recovery (C10 same-append) + CI.ending-failures (the other two C10 laws)
       Slots -> Slots (A1-A4) + Slots.answers (A5, A8, A9, A10)
    2. Run the polling laws' cases on Effect's own sync scheduler (`withMicrotasks`): every yield becomes a microtask.
       Same tasks, same first-in first-out order, same yield counts; only the cost of a turn changes.
  CI.ask and CI.watch keep their files: already under 30 s by median, and CPU-bound, so neither lever cuts them.
```

## The answer

- **Split four files by law group (90% sure this is right).** Vitest runs one file's tests in order in one worker and
  files in parallel; the repo did this for `CI.test.ts` in https://github.com/kamp-us/tea-fabrika/pull/2940. Each group
  moves byte for byte. Projected CI medians, from each law's share of its file: 23 s for C12 alone, 21 s for S3 alone,
  16 s for C10 same-append, and 14 s for each half of `Slots`. Every other new file is 9 to 13 s.
- **Wrap the polling laws in `withMicrotasks` (75% sure this is worth its cost).** It is Effect's
  `MixedScheduler("sync")`, the scheduler `Effect.runSync` uses, under a fresh `TestClock`. This package already runs
  the C16 startup scenes on it (`CI.startup.test-support.ts`, https://github.com/kamp-us/tea-fabrika/pull/3110).
  Measured on the laptop, interleaved A/B, two rounds: `CI.catchup` 25.4 s to 11.2 s, `CI.spans` 18.5 to 11.3,
  `CI.ending-recovery` 19.7 to 11.8, `CI.stream-errors` 15.0 to 9.7, `CI.copies` 3.5 to 1.4. The cost: sync mode never
  yields to the event loop, so a fiber that spins forever starves Vitest's 60 s timer, and a hang runs past the limit.
  Seen once: a planted retry with no wait ran 101 s and still went red.
- **Leave `CI.ask.test.ts` and `CI.watch.test.ts` as they are (85%).** Their CI medians are 24.8 s and 24.7 s, already
  under the bar. Their laws are CPU-bound in CI's own fold (wrapping changed nothing measurable: 10.0 to 8.7 s and 10.6
  to 10.0 s, within noise), and a split would only move time between workers.
- **No law changes.** No `RUNS`, timeout, arbitrary, claim or assertion changes. A wrapped law gains one call around
  its body; a moved law moves unchanged. Every plant below was seen red on the new version (marked) or comes from the
  law's own plant comment.

## What the numbers say

All laptop numbers are from `nice -n 15 pnpm exec vitest run <file>` inside `kalfa/ci`, by path. The laptop was loaded
by other lanes (load average 7 to 35; another worktree's `tsgo` at about 690% CPU), so single runs swing up to 2x. I
used them only to find hot spots and to compare A against B in back-to-back pairs. CI numbers are the ticket's.

**Per law, baseline, one run each (seconds):**

| File                         | Laws (s)                                                                                            | Laptop file s | CI median s |
| ---------------------------- | --------------------------------------------------------------------------------------------------- | ------------: | ----------: |
| `CI.catchup.test.ts`         | C12 16.6, C14 2.6, C15 changes 3.2, C16 stuck 0.5, C15 list-origin 0.5, three C16 scenes under 0.01 |          23.4 |        32.7 |
| `CI.spans.test.ts`           | S1 2.2, S2 3.4, S3 12.4                                                                             |          18.0 |        30.0 |
| `CI.ending-recovery.test.ts` | C10 same-append 9.3, C10 failed resend 4.1, C10 nonretryable 3.4                                    |          16.7 |        28.9 |
| `Slots.test.ts`              | A1 1.4, A2 0.8, A3 2.1, A4 1.6, A5 0.3, A8 4.2, A9 0.8, A10 0.5                                     |          11.6 |        28.0 |
| `CI.ask.test.ts`             | C1 10.2, C2 0.6, C3 0.3, C8 0.4                                                                     |          11.6 |        24.8 |
| `CI.watch.test.ts`           | W1 6.1, W3 3.5                                                                                      |           9.6 |        24.7 |

**Where the time goes** (`--execArgv=--cpu-prof`, my analysis of each `.cpuprofile`):

- C12: 44% idle, 13% Schema (decoding in `CI.ts` `step` and `fromEntry`), the rest Effect's runtime. The idle is the
  event loop between `setImmediate` turns: Effect's `MixedScheduler` in async mode schedules each task with
  `setImmediate` (`effect/dist/Scheduler.js`, `setTimer`), and `quiet` in `CI.catchup.test-support.ts` yields up to
  200 times and then 30 more on every wait. S3 (same scenes): 36% idle.
- C1: 2% idle, 44% Schema: `step` in `CI.ts` is 29%, `fromEntry` 21%. CI folds the whole stream on every `get`
  (`CI.ts` line 7), and `play` calls `get` for every build after every step.
- Slots: 1% idle; 19% building `Build.ts` classes with validation (`Failed`, `Passed`, `Waiting` in `Slots.ts`
  `answer`), 12% `Equal`, 10% GC. Pure CPU in the laws' own checks.
- Per-scene setup (`startedValues`, `sharedWorld`, the layer builds) is under 1%: no scene is rebuilt where one could be
  shared. Every scene in C12, C14 and C15 builds a fresh world on purpose, so one scene's facts never leak into another.
- One turn, measured with a bare Node script: `setImmediate` 16.5 to 27 us, `queueMicrotask` 0.1 us.

**A/B with `withMicrotasks`, whole file, two interleaved rounds (test time, s):**

| File                                                                       | Base       | With       | Kept?                          |
| -------------------------------------------------------------------------- | ---------- | ---------- | ------------------------------ |
| `CI.catchup.test.ts`                                                       | 25.8, 25.0 | 11.1, 11.4 | yes                            |
| `CI.spans.test.ts`                                                         | 18.7, 18.4 | 11.2, 11.3 | yes                            |
| `CI.ending-recovery.test.ts`                                               | 20.6, 18.7 | 11.2, 12.4 | yes                            |
| `CI.stream-errors.test.ts`                                                 | 21.9, 8.0  | 14.6, 4.7  | yes                            |
| `CI.copies.test.ts`                                                        | 3.7, 3.3   | 1.5, 1.3   | yes                            |
| `CI.ask.test.ts`                                                           | 10.2, 9.8  | 8.8, 8.5   | no: within noise, CPU-bound    |
| `CI.watch.test.ts`                                                         | 9.3, 11.8  | 10.6, 9.4  | no                             |
| `Slots.test.ts`                                                            | 10.0, 11.5 | 9.8, 11.8  | no: no Effect yields           |
| `CI.ledger`, `CI.restart`, `CI.verdict`, `CI.endings`, `CI.start-recovery` |            |            | no: no clear change under load |

C12 alone, three interleaved rounds: 17.2, 19.3, 18.4 s against 6.9, 8.3, 6.9 s.

**Why the CI gain is uncertain.** CI runs the CPU-bound files 2.3x to 2.6x slower than this laptop (Slots 28.0 against
10.7, ask 24.8 against 10.0, watch 24.7 against 10.6), but the polling files only 1.3x to 1.6x (catchup 32.7 against
25.4, spans 30.0 against 18.5). If CI's CPU is about 2.4x slower across the board, CI's idle turns must cost close to
nothing: a Linux `epoll_wait` with a zero timeout is cheap next to macOS `kevent` on a busy box. So on CI the wrap
probably saves the bookkeeping around each turn, not the 40% idle seen here. A guess from those ratios, not measured.

**The package task.** In the sample run https://github.com/kamp-us/tea-fabrika/actions/runs/47486859392 (job
145570415656), `@kalfa/ci`'s 30 files summed 518 s on 2 workers for a 278 s `Duration`. The CI-world files (every
`CI.*` file and `Slots`) are 412 s of it, about 80%. The splits change no sum. The wrap, at the laptop's ratios, would
cut about 75 s of 518 (14%); at the CI ratios above, much less. So 178 s by median becomes about 160 to 178 s. Reaching
120 s needs about a third less CPU, and that CPU is in the laws' case counts and in CI's own fold.

**Fast-count route, for the follow-up only (not planned here).** If the owner answers Q1 yes, the CI-world laws
read their count from `runsFor`. At 25 of 100 cases on a pull request, and assuming time scales with cases, the task
would land near 178 x (0.2 + 0.8 / 4), about 71 s. A projection only.

## How others do it

- **Vitest splits work by file.** Files run in parallel (`fileParallelism`, default true); one file's tests run in
  order in one worker. Read in Vitest 5.1.2 for the 2810 plan (`.kalfa/quests/2810-ci-test-split-PLAN.md`), and the
  lockfile still pins 5.1.2. The repo split `CI.test.ts` this way (https://github.com/kamp-us/tea-fabrika/pull/2940) and
  `QuotaRunner.test.ts` before it (https://github.com/kamp-us/tea-fabrika/pull/2755).
- **Effect lets a test swap the scheduler.** `Scheduler.Scheduler` is a context reference whose docs say "Use when you
  need to replace scheduling behavior globally in tests" (`effect/dist/Scheduler.d.ts`). `MixedScheduler("sync")` runs
  tasks on microtasks; Effect's own `runSyncExitWith` uses it (`effect/dist/internal/effect.js`). Both modes keep one
  queue per dispatcher, run by priority and first in, first out within a priority. A fiber reads the scheduler from its
  context and drops its old dispatcher when the scheduler changes (`effect.js`, `setContext`).
- **`TestClock` wraps whatever scheduler is in context when it is built.** `TestClock.layer()` builds a
  `TrackingScheduler` around the context's scheduler (`effect/dist/testing/TestClock.js`, `makeWithScheduler`), so
  `adjust` can wait for every task a woken sleeper schedules. So the sync scheduler has to be in place before the clock
  is built: a fresh `TestClock.layer()` inside `provideService(Scheduler.Scheduler, ...)`.
- **`@effect/vitest` builds a fresh test clock for every case.** `it.effect.prop` runs each case through
  `flow(Effect.scoped, Effect.provide(TestEnv))` (`@effect/vitest/dist/internal/internal.js`, `makeTester`). So a clock
  built per case inside the wrapper matches today: every case already starts on its own clock at 0. `it.layer` would
  not work: it builds `TestEnv` first (`Layer.provideMerge(layer_, TestEnv)`), so its clock would wrap the default
  scheduler.
- **Our base.** `startupScene` in `kalfa/ci/src/CI.startup.test-support.ts` already runs the C16 scenes on
  `MixedScheduler("sync")` with one shared dispatcher, from https://github.com/kamp-us/tea-fabrika/pull/3110; its plan
  (`.kalfa/quests/kalfa-ci-3036-PLAN.md`) chose it for deterministic checkpoints. Effect's own docs name the cost this
  plan accepts: "Sync mode does not yield to the event loop" (`MixedScheduler` gotchas).
- Elm and Erlang/OTP have no answer here: this is how a JavaScript test runner spends its time, not a design of ours.

**Settled notes searched** (`rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`,
`.kalfa/runbooks`, `.kalfa/quests`, with "slow file", "fast depth", "runsFor", "split", "yieldNow", "scheduler",
"setImmediate", "microtask"): [0098](../decisions/0098-each-package-owns-its-own-parts.md) (each module owns its test
support; split a shared support file once it grows past a few hundred lines), the 2810 split plan, the 3036 plan's
sync-scheduler checkpoints, and the 2708 slow-laws plan (profile with `--execArgv=--cpu-prof`, keep runs and timeouts).
No decision rules on test schedulers. The map's Q1 (fast count for in-memory laws) is open, so counts stay fixed.

## The shape

### `withMicrotasks` (a sketch), in `kalfa/ci/src/CI.world.test-support.ts`

```ts
import { Effect, Scheduler } from "effect";
import { TestClock } from "effect/testing";

/**
 * Runs one case of a law on microtasks: each `Effect.yieldNow` and each fiber hop is a microtask, not a turn of Node's
 * event loop. It is Effect's own `MixedScheduler("sync")` under a fresh TestClock, built inside it so the clock's
 * tracking scheduler wraps it and `TestClock.adjust` still waits for the fibers it wakes. Both modes run tasks by
 * priority, first in first out, so a law sees the same order of work; only a turn's cost changes. Sync mode never
 * yields to the event loop, so a fiber that spins forever also starves Vitest's time limit.
 */
export const withMicrotasks = <A, E, R>(law: Effect.Effect<A, E, R>) =>
  law.pipe(
    Effect.provide(TestClock.layer()),
    Effect.provideService(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
  );
```

The name follows Effect's `with*` combinators (`withSpan`, `withTracer`). It is test support, not a domain word.

### One call site, before and after (C12 in `CI.catchup.test.ts`)

```ts
// Before
it.effect.prop(
  "C12 catch-up at start: ...",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    Effect.gen(function* () {
      // body unchanged
    }),
  RUNS,
);

// After: one call around the body, nothing else.
it.effect.prop(
  "C12 catch-up at start: ...",
  { drawn: catchUpTexture },
  ({ drawn }) =>
    withMicrotasks(
      Effect.gen(function* () {
        // body unchanged
      }),
    ),
  RUNS,
);
```

**Which laws are wrapped (14):** C12; C14, C15 (changes), C16 (stuck catch-up), C15 (list-origin ending); S1, S2,
S3; the three C10 laws; W2, N3 (`CI.stream-errors.test.ts`); C13 (`CI.copies.test.ts`). **Not wrapped:** the three C16
scenes (`startupScene` already sets its own sync scheduler and shared dispatcher, and they take a few milliseconds),
and every law in a file the A/B showed no gain for.

### The splits

Each law moves with its plant comment, its options line and its body, byte for byte. Each file opens with a header
naming its laws, as the 2810 files do. A helper that both halves of a split use moves to a support file; one used by
one half stays in it, unexported. `tsc` and `lint:dead` decide in the end.

| Before                       | After                                      | Laws                                                                     | Helpers                                                                              |
| ---------------------------- | ------------------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------ |
| `CI.catchup.test.ts`         | `CI.catchup.test.ts`                       | C12                                                                      | none local                                                                           |
|                              | `CI.catchup-failures.test.ts` (new)        | C14, C15 (changes), C16 (stuck), the three C16 scenes, C15 (list-origin) | `startupSettings`, `startupCommit`, `waitingFact`, `seed` move here                  |
| `CI.spans.test.ts`           | `CI.spans.test.ts`                         | S1, S2                                                                   | `errorOf`, `STREAM_SPAN_KEYS` stay                                                   |
|                              | `CI.spans-catchup.test.ts` (new)           | S3                                                                       | `catchUpSaid`, `catchUpWants`, `distinct` move here                                  |
|                              | `CI.spans.test-support.ts` (new)           | none                                                                     | `isScalar`, `SPAN_KEYS` (S1 and S3 use both), exported                               |
| `CI.ending-recovery.test.ts` | `CI.ending-recovery.test.ts`               | C10 same-append resend                                                   | none                                                                                 |
|                              | `CI.ending-failures.test.ts` (new)         | C10 failed, refused or stalled resend; C10 nonretryable                  | none                                                                                 |
|                              | `CI.ending-recovery.test-support.ts` (new) | none                                                                     | `scene`, `ending`, `Drawn`, `Append`, `cause`, `disk`, `offline`, `broken`, exported |
| `Slots.test.ts`              | `Slots.test.ts`                            | A1, A2, A3, A4                                                           | `TAGS`, `refusedValue`, `isRequested`, `isSeated`, `replayed` stay                   |
|                              | `Slots.answers.test.ts` (new)              | A5, A8, A9, A10                                                          | `isEndingFact`, `modelSeat`, `seatText`, `afterOf` move here                         |
| `Slots.test-support.ts`      | same                                       |                                                                          | `isCanceled` (A4 and A9 use it) moves here, exported                                 |

Why these groups: each split puts the heavy law alone or with light ones. C12 is 71% of `CI.catchup`, S3 69% of
`CI.spans`, the same-append C10 55% of `CI.ending-recovery`, and `Slots` halves at 5.9 s against 5.8 s on the laptop.
The new names follow the package's `CI.<group>.test.ts` pattern with a hyphen, as `ending-recovery` and
`stream-errors` already do.

Why new support files rather than `CI.test-support.ts` (770 lines) or `CI.catchup.test-support.ts` (829 lines): 0098
says not to grow a shared support file past a few hundred lines. Cost: two more small files. 80% sure; appending to
`CI.test-support.ts` passes every lint too, and the lead can pick it.

`CI.ending-recovery.test.ts` today has no header comment and no plant comment on its three C10 laws, unlike every other
law file here. Each half gets a header, and each C10 law gets the plant comment this plan verified (Laws, P5 to P7).
Comments only.

### Nothing else moves

`CI.ask.test.ts`, `CI.watch.test.ts`, every `RUNS`, every explicit `{ arbitrary: { runs: N } }`, every texture and
every assertion stay as they are. No `vitest.config.ts`, `package.json` or lint config change. No `git mv`: every
original file keeps its name and its first group, and the new files are new.

## One value traced through

One case of C12 after the change, drawn by fast-check from `catchUpTexture` with seed 119120:

1. `@effect/vitest`'s `prop` takes the case and runs `withMicrotasks(Effect.gen(...))` inside its own `TestEnv`, as
   before.
2. `withMicrotasks` provides `Scheduler.Scheduler = new MixedScheduler("sync")`, then builds `TestClock.layer()` in
   that context. The new clock's `TrackingScheduler` wraps the sync scheduler and replaces the outer clock for this
   case. Like the outer one, it starts at 0.
3. The body walks the 9 scenes of `downScenes(drawn)`. In each, `downRun` calls `TestClock.setTime(scene.start)`,
   builds a fresh `sharedWorld` and an old CI layer, asks for builds, closes the layer, moves the host, and builds a new
   layer.
4. `quiet(check)` yields up to 200 times until the check holds, then 30 more. Each `Effect.yieldNow` now goes through
   the sync dispatcher: one microtask, about 0.1 us, where it was one `setImmediate` turn, 16 to 27 us here. The CI
   fiber and the law's fiber still alternate in the same first-in first-out order, so the law sees the same
   interleavings and makes the same number of checks.
5. The law's checks run as before. The case ends, the scope closes, the inner clock's finalizer runs, and the outer
   `TestEnv` closes.
6. 100 cases later C12 passes, about 7 s on the laptop where it took about 18.

## Generators

No new law, so no new generator. Every moved or wrapped law keeps its own (`catchUpTexture`, `historyTexture`,
`endingTexture`, `askTexture`, `placeTexture` and the rest) and its case counts.

## Laws

This change adds no product code and no new claim about CI. Its laws are the checks that nothing was lost, and the
plants that prove each changed law still catches what it caught.

| Id  | Kind                                                                                 | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                           | Generated inputs                        | Plant (what turns it red)                                                                                                                                                                                                                                                                                                                     |
| --- | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | type                                                                                 | `nice -n 15 pnpm exec turbo run typecheck --filter=@kalfa/ci` is green: every new file imports what it uses, and `withMicrotasks` keeps each law's `Effect` type.                                                                                                                                                                                                                                                                                             | No: a compile.                          | Leave `withMicrotasks` out of `CI.copies.test.ts`'s imports: red.                                                                                                                                                                                                                                                                             |
| T2  | lint                                                                                 | `pnpm lint` is green, the whole-repo passes included (`lint:dead`, `lint:layers`, `lint:boundaries`), since CI's pull-request lint skips them. `lint:dead` fails on an export nobody imports, so every export of the two new support files and of `isCanceled` must be used.                                                                                                                                                                                  | No: the repo is the input.              | Export `isCanceled` from `Slots.test-support.ts` and keep a local copy in both Slots files: `lint:dead` red.                                                                                                                                                                                                                                  |
| T3  | test, build step, not committed                                                      | The same tests, each once. Read the JSON report of a package run (`nice -n 15 pnpm exec turbo run test --filter=@kalfa/ci --force`, then `kalfa/ci/.turbo/test-report.json`) on main and on the branch. Same set of test names (109 today), each exactly once, all passed. Per file on the branch: `CI.catchup` 1, `CI.catchup-failures` 7, `CI.spans` 2, `CI.spans-catchup` 1, `CI.ending-recovery` 1, `CI.ending-failures` 2, `Slots` 4, `Slots.answers` 4. | No: one comparison with main.           | Leave A10 out of `Slots.answers.test.ts`: 108 names, red. Keep S3 in both spans files: S3 twice, red.                                                                                                                                                                                                                                         |
| T4  | review, build step                                                                   | Nothing in a law changed but where it sits and the one wrapper call. `git diff -w --color-moved=dimmed-zebra origin/main -- kalfa/ci/src` shows every law body and helper as moved, except an added `export`, a header comment, the C10 plant comments and `withMicrotasks(` with its closing `)`. The option lines that close each law are the same set, sorted, on main and on the branch.                                                                  | No: two fixed trees.                    | Change C12's `RUNS` to `{ arbitrary: { runs: 50 }, timeout: 60_000 }`: the sorted option lines differ, red.                                                                                                                                                                                                                                   |
| P1  | test, existing (C12, `CI.catchup.test.ts`)                                           | C12 as it stands, now wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                                | Yes: `catchUpTexture`, 100 runs.        | (a) In `CI.ts` `catchUp`, drop every listed change: `(yield* host.list(from.value)...).filter(() => false)`: red at "(au) end first: ... not kept" (seen on the new version). (b) `since` without the floor to the second, `DateTime.makeUnsafe(millis)`: red at "(ax) a seconds host" (seen on the new version; plant (3) of C12's comment). |
| P2  | test, existing (C14, C15, C16, `CI.catchup-failures.test.ts`)                        | Each law as it stands, the four props wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                | Yes: `catchUpTexture`, 100 runs.        | (a) C15's plant (3), retry with no wait: `Effect.retry(retrySchedule)` to `Effect.retry(Schedule.forever)`: red at "before the clock moved: 2265 warnings" (seen on the new version, 101 s with shrinking). (b) C14's plant (1), no heal: skip the `for (const seat of missing)` start loop: (bb) red (from C14's comment).                   |
| P3  | test, existing (S1, S2, `CI.spans.test.ts`)                                          | As they stand, wrapped, helpers imported.                                                                                                                                                                                                                                                                                                                                                                                                                     | Yes: `askTexture` and S2's own.         | S1's plant: name the request span `ci.ask` (from S1's comment).                                                                                                                                                                                                                                                                               |
| P4  | test, existing (S3, `CI.spans-catchup.test.ts`)                                      | As it stands, wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                                        | Yes: `catchUpTexture`.                  | S3 plant (2), count every listed change as a fact: add `else { facts += 1; }` after the keep in `catchUp`: red at "(au) end first: the passes say" (seen on the old and the new version).                                                                                                                                                     |
| P5  | test, existing (C10 same-append, `CI.ending-recovery.test.ts`)                       | As it stands, wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                                        | Yes: `endingTexture`.                   | Resend only on `Unreachable`, not on `StorageFailed`, in `keepLiveEnding`: red at "same stream, id, value and unconditional options" (seen on old and new).                                                                                                                                                                                   |
| P6  | test, existing (C10 failed, refused or stalled resend, `CI.ending-failures.test.ts`) | As it stands, wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                                        | Yes: `endingTexture`.                   | `endingResendDeadline` from `"1 second"` to `"3 seconds"`: red at "never" (seen on old and new).                                                                                                                                                                                                                                              |
| P7  | test, existing (C10 nonretryable, `CI.ending-failures.test.ts`)                      | As it stands, wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                                        | Yes: `endingTexture`.                   | Resend on `BadRow` too, `                                                                                                                                                                                                                                                                                                                     |     | error.reason._tag === "BadRow"`: red, `targetWrites` 2 for 1 (seen on old and new). |
| P8  | test, existing (W2, N3, `CI.stream-errors.test.ts`)                                  | As they stand, wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                                       | Yes: their own textures.                | W2 plant (ai), skip an undecodable `Canceled` in `CI.ts` `step`: red at "a foreign Canceled CI cannot decode: the watch ends" (seen on old and new).                                                                                                                                                                                          |
| P9  | test, existing (C13, `CI.copies.test.ts`)                                            | As it stands, wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                                        | Yes: its own texture.                   | C13 plant (1), append `Seated` with no expected revision (`append(toEntry(seated))` in `seat`): red at "(az) different choices" (seen on old and new).                                                                                                                                                                                        |
| P10 | test, existing (A1 to A4, `Slots.test.ts`; A5, A8, A9, A10, `Slots.answers.test.ts`) | As they stand, moved, not wrapped.                                                                                                                                                                                                                                                                                                                                                                                                                            | Yes: `historyTexture`, `endingTexture`. | A1: seat the lowest class first, (c) and (d) red. A8: leave canceled builds out of the endings, (ab) red. Both from the laws' own comments; not run by me.                                                                                                                                                                                    |
| M1  | measure, after merge                                                                 | The ticket's per-file done-when: each of the six files, and each new file split from them, under 30 s by median on the fast-times table over at least 5 CI runs where `@kalfa/ci`'s `test` task ran uncached. The pull request's own `check.yaml` runs give the first numbers.                                                                                                                                                                                | No: CI's runs.                          | Put the four files back whole and drop the wrap: `CI.catchup` back near 33 s by median, red.                                                                                                                                                                                                                                                  |
| M2  | measure, after merge                                                                 | The package's `test` task by median over those runs, reported against 178 s. This plan projects 160 to 178 s, not under 120 s (see the doubt at the top).                                                                                                                                                                                                                                                                                                     | No.                                     | none: a report, not a gate this pull request can pass.                                                                                                                                                                                                                                                                                        |

How the builder plants: change the line in `kalfa/ci/src/CI.ts`, run the one file by path from `kalfa/ci`
(`nice -n 15 pnpm exec vitest run src/<file> -t "<law id>"`), see red, restore with `git checkout -- src/CI.ts`. The
exact old and new text of each plant I ran is in "Plant texts" below.

### Plant texts (each matched once in `CI.ts` at `0d8b2fb64`)

- P1 (a): `? yield* host.list(from.value).pipe(Effect.mapError(unavailableHost))` becomes
  `? (yield* host.list(from.value).pipe(Effect.mapError(unavailableHost))).filter(() => false)`.
- P1 (b): `DateTime.startOf(DateTime.makeUnsafe(millis), "second"),` becomes `DateTime.makeUnsafe(millis),`.
- P2 (a): `Effect.retry(retrySchedule),` becomes `Effect.retry(Schedule.forever),`.
- P4: after `if (!Predicate.isTagged(change, "HostRunning") && (yield* keep(change, keepEnding))) { facts += 1; }` add
  `else { facts += 1; }`.
- P5: `(error.reason._tag === "Unreachable" || error.reason._tag === "StorageFailed")` becomes
  `(error.reason._tag === "Unreachable")`.
- P6: `const endingResendDeadline = "1 second";` becomes `const endingResendDeadline = "3 seconds";`.
- P7: the P5 line becomes `(error.reason._tag === "Unreachable" || error.reason._tag === "StorageFailed" ||
  error.reason._tag === "BadRow")`.
- P8: `Result.flatMap(fromEntry(entry), (fact) => apply(moved, fact, entry.arrivedAt)),` becomes
  `entry.type === "Canceled" && Result.isFailure(fromEntry(entry)) ? Result.succeed(moved) : Result.flatMap(...)`.
- P9: `return yield* tagged(append(toEntry(seated), folded.head));` becomes
  `return yield* tagged(append(toEntry(seated)));`.

## Files

| File                                              | Change                                                       | Product lines expected  |
| ------------------------------------------------- | ------------------------------------------------------------ | ----------------------- |
| `kalfa/ci/src/CI.world.test-support.ts`           | add `withMicrotasks` and two imports                         | 0; about 15 lines       |
| `kalfa/ci/src/CI.catchup.test.ts`                 | keep C12, wrap it, header names C12 and the new file         | 0; about 150 lines left |
| `kalfa/ci/src/CI.catchup-failures.test.ts`        | new: C14, C15 x2, C16 x4, their helpers; wrap the four props | 0; about 470            |
| `kalfa/ci/src/CI.spans.test.ts`                   | keep S1, S2; wrap both                                       | 0; about 330 left       |
| `kalfa/ci/src/CI.spans-catchup.test.ts`           | new: S3 and its helpers; wrapped                             | 0; about 170            |
| `kalfa/ci/src/CI.spans.test-support.ts`           | new: `isScalar`, `SPAN_KEYS`                                 | 0; about 40             |
| `kalfa/ci/src/CI.ending-recovery.test.ts`         | keep C10 same-append; header; plant comment; wrapped         | 0; about 150 left       |
| `kalfa/ci/src/CI.ending-failures.test.ts`         | new: the other two C10 laws; header; plant comments; wrapped | 0; about 230            |
| `kalfa/ci/src/CI.ending-recovery.test-support.ts` | new: `scene` and the fault values                            | 0; about 100            |
| `kalfa/ci/src/CI.stream-errors.test.ts`           | wrap W2, N3                                                  | 0; about 6              |
| `kalfa/ci/src/CI.copies.test.ts`                  | wrap C13                                                     | 0; about 3              |
| `kalfa/ci/src/Slots.test.ts`                      | keep A1 to A4                                                | 0; about 300 left       |
| `kalfa/ci/src/Slots.answers.test.ts`              | new: A5, A8, A9, A10 and their helpers                       | 0; about 310            |
| `kalfa/ci/src/Slots.test-support.ts`              | add exported `isCanceled`                                    | 0; about 3              |

No product file changes. Nothing in `kalfa/effect-peers` or `.github/ci/config.json`.

## Checks

`pnpm format`, then `pnpm lint` (all passes). From `kalfa/ci`, by path only:
`nice -n 15 pnpm exec vitest run src/<file>` for each touched file while working; each plant once, seen red and
restored; T3 and T4 once; then `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check`. Report each
touched file's time from `kalfa/ci/.turbo/test-report.json`, alone and in the package run, beside the "before" numbers
above. Never a bare `vitest run`, never an `.integration.` file.

## Size

Each slice lands whole, in this order; each leaves the package green.

1. Split `Slots.test.ts` into `Slots.test.ts` and `Slots.answers.test.ts`, `isCanceled` to `Slots.test-support.ts`.
   About 0.3 agent hours.
2. Split `CI.ending-recovery.test.ts` with its new support file, the headers and the three plant comments. About 0.5.
3. Split `CI.spans.test.ts` with `CI.spans.test-support.ts`. About 0.4.
4. Split `CI.catchup.test.ts`. About 0.4.
5. Add `withMicrotasks` and wrap the 14 laws. Run P1 to P9 against the result. About 1.
6. T3, T4 and the checks. About 0.5.

About 3 agent hours, 14 files, about 600 lines moved and about 40 written.

## Words

No new domain word. `withMicrotasks` is a test-support name; `GLOSSARY.md` holds only words a caller of CI sees.

## What this plan cannot tell us

- **The wrap's gain on CI.** Every number for it comes from one macOS laptop under heavy load from other lanes. CI's
  ratios suggest its turns are cheap, so the gain there may be small. The splits do not rely on it.
- **The split files' CI times.** Projected from each law's share of its file's laptop time, scaled to the file's CI
  median. Per-file import time on CI (about 0.4 s a file in the sample run) is not in them.
- **The package task.** 160 to 178 s is a projection from one sample run's sums and two models of the wrap's gain.
- **Plants not run by me:** P2 (b), P3 and P10 come from the laws' own comments.
- **The hang cost.** I saw one spinning plant run past the 60 s limit and still go red. I did not test a law that
  waits forever on a fiber while another spins; under the wrap that would hang until CI's job limit.
- Only two interleaved A/B rounds per file; `CI.stream-errors` swung 8 to 22 s between rounds.

## Findings

1. **CI decodes every Ledger entry again on every call.** `CI.ts` folds `Slots` from the whole stream on every `get`
   (line 7), and `step` runs `fromEntry`'s Schema decode on every entry each time. In C1 that is 44% of the CPU (`step`
   29%, `fromEntry` 21%); in C12 13%. Every CI-world law pays it, and so does a real CI layer over a long stream. A
   product ticket could keep decoded facts by entry id and revision, or fold on from the last fold, and keep the
   "fold on every call" rule. It is the main CPU lever left for the package bar besides a fast count. Not measured how
   much it saves.
2. **A `setImmediate` turn costs 16 to 27 us on the laptop, 170x a microtask.** Any law in any package that polls with
   `Effect.yieldNow` pays it. If `withMicrotasks` proves out here, `@kalfa/quality/vitest` could offer it to every
   package, after a measurement in the ledger's and identity's laws. Not measured there.
3. **`Effect.fn` spans take a stack trace on every call.** `addSpanStackTrace` was 1.4% to 2.6% of self time in C12
   and S3. Small; noted only.
4. **The laptop's numbers swing 2x with other lanes.** Another worktree's `tsgo` held about 690% CPU during these runs.
   A plan that times laws on the laptop needs interleaved A/B pairs, not single runs.

## Open questions

- **For the lead:** this pull request meets the per-file bar but not the package bar (120 s), which needs the map's
  Q1. Close #3367 with the per-file bar and move the package bar to the fast-count follow-up, or keep #3367 open?
  Lean: move it, 70%.
- **For the lead:** keep the microtask wrap (my call, 75%), or ship the splits alone and keep the event loop's time
  limit honest for a hang?
- New support files (my call, 80%), or append `isScalar`, `SPAN_KEYS` and `scene` to `CI.test-support.ts`?
