# Plan: the ledger's law suites take a fast and a full count (ticket 3365)

Today's tooling: `kalfa/ledger` only, test code only. The ticket is https://github.com/kamp-us/tea-fabrika/issues/3365,
so the pull request says `Closes #3365`. Its map is https://github.com/kamp-us/tea-fabrika/issues/3373; the owner
settled Q1 (in-memory laws take a fast count too) and Q2 (every shared law against every ledger, no smoke set) there.
Every path is checked against `origin/main` at `0a21a8286`. Installed: effect 4.2.0, `@effect/vitest` 4.2.0,
fast-check 4.10.2.

**Two calls under 85%, taken as leans:**

- **The whole ledger package moves, not only the nine suites (75%).** The ticket's acceptance wants each of ten files
  under 30 s, and two of them (`cloudflare/Following.test.ts`, `cloudflare/Parked.test.ts`) call no suite: their time
  is their own laws. The other 25 files' 129 fixed counts sit in the same package, and
  https://github.com/kamp-us/tea-fabrika/issues/3372 names the per-package tickets as the ones that migrate the slow
  packages. The doubt: it grows the diff from about 40 call sites to 129, all mechanical.
- **Fast is a twentieth of full, at least 3 (70%).** Measured below: time scales with the count, with almost no fixed
  cost. A tenth would leave `cloudflare/Object.test.ts` at about 29 s by median against a 30 s goal. A twentieth
  puts it near 15 s. The doubt: fewer drawn values per pull request. Every law builds one value of every class it
  names in every run, so each class is still reached at 3; only the variety of textures drops, and Q1 accepted that.

```text
The whole idea.
  Today:  LedgerTest.suite("memory", memory, { runs: 200, timeout: 60_000 })   -> 200 cases, every run
  After:  LedgerTest.suite("memory", memory, { runs: { fast: 10, full: 200 }, timeout: 60_000 })
            pull request and queue (KALFA_QUALITY_VITEST_DEPTH unset = fast) -> 10 cases
            main's scheduled run (scheduled.yaml sets it to full)            -> 200 cases, as today
  One helper, `draw(runs, timeout)`, beside `SEED`, turns `Runs` into the options a drawn law takes, through `runsFor`.
  Every suite kit and every file-local law in the package reads it. No law leaves any ledger.
```

## Amendment (lead, before the build): L1 and L2 are cut

- **L1 and L2 are not written.** No `Draw.test.ts`, no `Ledger.types.test.ts` addition. The owner's rule is no tests
  that check wiring. The type checker already refuses a bare count once `SuiteOptions.runs` is `Runs`, and `runsFor`
  has its own laws in `kalfa/quality/src/vitest/Depth.test.ts`.
- **The laws are the existing shared laws, unchanged.** No law is loosened or dropped from any ledger. L3 (review) and
  L4 (today's laws pass at fast and at full) stay.
- **Everything else stays:** `SuiteOptions.runs` is `Runs`, `draw(runs, timeout)` beside `SEED`, full is today's
  count, fast is `max(3, round(full / 20))`, every fixed count in `kalfa/ledger/src` moves to `Runs`, and
  `Following.test.ts` keeps its live clock.

## The answer

- `SuiteOptions.runs` becomes `Runs` from `@kalfa/quality/vitest`. A bare number no longer type-checks, so no file
  can pass one to a suite.
- One helper, `draw`, in `Ledger.test-support.ts` beside `SEED`, gives `{ arbitrary: { runs: runsFor(runs), seed:
  SEED }, timeout }`. The nine suite kits, `pages` and `name-pages` use it in place of their own `run`/`runOf`, and
  each test file's local `run(n)` helper and inline `{ arbitrary: { runs: N, seed: SEED } }` become `draw({ fast,
  full })`. One place reads the depth, so one law covers it.
- Every call keeps today's number as `full`. `fast` is `max(3, round(full / 20))`.
- `Following.test.ts`'s 71 s is real waiting on the live clock. No law moves to the test clock (see "Following's live
  clock" below). The fast count cuts its waiting to about a fifteenth.
- The ledger's `boundary-rules.json` gains `kalfa-quality`, since its test kits now import `@kalfa/quality/vitest`.

## How others do it

- **Hypothesis** keeps the count in a settings profile picked by the environment: the `ci` profile is active when `CI`
  is set, and its docs show re-registering it with `max_examples=1000` to "run more examples in CI"; the default is
  100 ([settings reference](https://hypothesis.readthedocs.io/en/latest/reference/api.html), read this session).
- **proptest** reads `PROPTEST_CASES` from the environment as the new default count; its own default is 256
  ([config tutorial](https://proptest-rs.github.io/proptest/proptest/tutorial/config.html), read this session).
- **Our base:** `@kalfa/quality/vitest`'s `Depth.ts` already does this: one variable, `KALFA_QUALITY_VITEST_DEPTH`,
  read once, and `runsFor({ fast, full })` per law. Pull requests and the queue leave it unset (fast); `scheduled.yaml`
  sets it to `full` in its `tests` job. `turbo.json` lists it in `globalEnv`, so a fast run and a full run never share
  a cache entry. This plan only makes the ledger read it.
- **Contract tests** (one suite run against every implementation) stay as they are: Q2 kept every law on every ledger.

## What I measured

Scratch files named `t3365-*.test.ts` called the nine suites on one subject with the count from an environment
variable, at 10 and at 100, each file alone with `nice -n 15 pnpm exec vitest run <file>` from `kalfa/ledger`. They
run in Node: `vitest.config.ts` aliases `cloudflare:workers` to the package's own stand-in, so no workerd starts. The
laptop's load average was 6 to 10 on 12 cores. The files are deleted. Sum of test durations from Vitest's JSON report:

| Subject           | 10 cases | 100 cases | Ratio |
| ----------------- | -------: | --------: | ----: |
| memory            |    4.5 s |    39.4 s |   8.8 |
| node:sqlite       |    6.2 s |    55.3 s |   8.9 |
| the Ledger object |    9.6 s |    90.6 s |   9.4 |

- Every suite was within 0.1 to 0.4 s of a straight line through both counts. The fixed cost per suite (building the
  arbitraries, registering about 70 laws) is near zero. So the case count is the whole lever, and the ticket's
  unknown ("count or cost of one case") is answered: nearly all of it is count times the cost of one case.
- The heaviest suites per case are `stamps` (0.1 to 0.22 s per case) and `suite` and `admissions` (0.08 to 0.18 s).
- CI's latest uncached run (job 145850404617, 2026-12-05) agrees with the ticket's medians: `Object` 281 and 263 s,
  `MemoryLedger` 164 and 158 s, `@kalfa/ledger#test` 800 s, and `low-end:ledger` 798 s.
- Outside the table, the ledger's next slowest files in that run: `SqliteLedger.failures` 27 s, `StubWait` 26 s,
  `transport/Answers` 24 s, `transport/Wake` 18 s. All four hold fixed counts too, so the package move cuts them.

**Projection, not measured:** at a twentieth, the ten table files drop from about 1,430 s of summed medians to about
75 s, and the package's task from 832 s to well under 150 s (2 workers, plus collection). The effect low-end task for
the ledger runs the same files and drops the same way.

## Following's live clock

The ticket asks whether `cloudflare/Following.test.ts`'s 71 s is real waiting. It is:

- `settle` is `Effect.sleep("100 millis")` on the live clock. Per run: S17 sleeps twice, S18 twice, S21 three times,
  S24 once per append (1 to 4, mean 2.5), S23 once. At today's counts (50 each) that is 10 + 10 + 15 + 12.5 + 5 =
  **52.5 s of fixed sleep**. `soon` polls every 10 ms for the positive checks; it ends as soon as the check holds.
- **No law moves to the test clock (80%).** The `settle` waits are the negative checks ("exactly one Line", "nothing
  runs", "nothing sent"). They wait for work outside the law's fiber: the gateway's frame handlers, forked by
  `MemoryGateway` (`kalfa/transport/src/cloudflare/MemoryGateway.ts:195`), and the object's deliveries, handed to
  `waitUntil` through `Effect.runPromiseWith` (`kalfa/ledger/src/cloudflare/internal/ledger.ts:81`). The test clock
  does not drive either. `backgroundDone(standIn)` (`Parked.test-support.ts:211`) waits for the `waitUntil` work
  exactly, but nothing counts the gateway's open frame handlers, and a fixed count of yields is the rule the wait laws
  refuse (`Wait.test-support.ts:3`). The positive waits gain nothing from a test clock: they already end when the
  check holds.
- With fast counts (30 to 3, 50 to 3), the sleeps fall to about 3.2 s on a pull request. Main's scheduled run keeps
  the 52.5 s. A drained signal for the gateway is a Finding, not this ticket.

## The shape

### `Ledger.test-support.ts` (sketch, about 10 lines)

```ts
import { type Runs, runsFor } from "@kalfa/quality/vitest";

/**
 * The options a drawn law runs under: this run's count of `runs` (fast on the merge line, full on main's
 * scheduled run), the one seed, and the law's timeout when it gives one.
 */
export const draw = (runs: Runs, timeout?: number) => ({
  arbitrary: { runs: runsFor(runs), seed: SEED },
  ...(timeout === undefined ? {} : { timeout }),
});
```

`runsFor` already throws on a `fast` above `full`, under `min(3, full)`, or not whole; that check is
`@kalfa/quality`'s and its own laws hold it (`kalfa/quality/src/vitest/Depth.test.ts`).

### `laws/common.test-support.ts` (sketch)

```ts
import type { Runs } from "@kalfa/quality/vitest";

export interface SuiteOptions {
  /** How many drawn textures each law checks: `fast` on the merge line, `full` on main's scheduled run. */
  readonly runs: Runs;
  /** The most one law may take, in milliseconds. */
  readonly timeout: number;
}
```

### The suite kits (before and after, `laws/suite.test-support.ts:98`)

```ts
// Before
const run = { arbitrary: { runs: options.runs, seed: SEED }, timeout: options.timeout };
// After
const run = draw(options.runs, options.timeout);
```

The same line in `transactions`, `spans`, `waits`, `follows`, `streams`, `stamps`, `admissions` and
`admissionSpans`. `pages.test-support.ts:108` and `name-pages.test-support.ts:156` drop their `runOf` for `draw`.
`admissions.test-support.ts:876` reads the count it was given: `Math.max(1, Math.round((run.arbitrary.runs * 2) / 3))`.

### The callers (before and after, `MemoryLedger.test.ts:29` and `cloudflare/Following.test.ts:235`)

```ts
// Before
LedgerTest.suite("memory", memory, { runs: 200, timeout: 60_000 });
const run = (runs: number) => ({ arbitrary: { runs, seed: SEED }, timeout: 120_000 });
  run(30),
// After
LedgerTest.suite("memory", memory, { runs: { fast: 10, full: 200 }, timeout: 60_000 });
  draw({ fast: 3, full: 30 }, 120_000),
```

Each file's own `run` helper goes; its timeout moves to the `draw` call, or into a file-level constant where a file
used one timeout for all (`const LIMIT = 120_000`). `Sqlite.test-support.ts`'s exported `run` (`:569`) goes too, and
`everySuite`'s `options` becomes `{ runs: { fast: 5, full: 100 }, timeout: 60_000 }`.

### The fast counts

`fast = max(3, round(full / 20))`, written out at each call, never computed (a reader sees both numbers):

| full | 300 | 200 | 100 |  60 |  50 |  40 |  30 |  25 |  20 |  10 |   5 |   3 |
| ---- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |
| fast |  15 |  10 |   5 |   3 |   3 |   3 |   3 |   3 |   3 |   3 |   3 |   3 |

`cloudflare/Laws.integration.test.ts`'s suites take `{ fast: 3, full: 3 }`: they run only on the scheduled
integration leg, at full, and keep 3.

### Is it a setting?

The depth is the setting (`KALFA_QUALITY_VITEST_DEPTH`, with its default), as `Depth.ts` and the quality glossary's
**Depth** entry say. A law's two counts live beside the law, as `runsFor` asks; no new setting.

## One value, traced

1. A pull request touches `kalfa/ledger`. `check.yaml`'s turbo job leaves `KALFA_QUALITY_VITEST_DEPTH` unset.
2. Vitest loads `MemoryLedger.test.ts`, which imports `LedgerTest`, which imports `@kalfa/quality/vitest`. `Depth.ts`
   reads the variable once: unset is `fast`.
3. `LedgerTest.suite("memory", memory, { runs: { fast: 10, full: 200 }, timeout: 60_000 })` runs
   `draw({ fast: 10, full: 200 }, 60_000)`: `runsFor` answers 10, so each law gets
   `{ arbitrary: { runs: 10, seed: 119120 }, timeout: 60_000 }`.
4. `it.effect.prop("A1 ...", ..., run)` draws 10 textures; each builds a fresh memory ledger and one value of every
   body class. A1 runs 10 times, not 200.
5. On main, `scheduled.yaml`'s `tests` job sets `KALFA_QUALITY_VITEST_DEPTH: full`; the same call gives 200, and
   `globalEnv` keeps that run's cache entry apart from the pull request's.

## Laws

| Id  | Law                                                                                                                                                    | Kind                                            | Inputs                        | Plant (wrong rule that turns it red)                                                                                                                                                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------- | ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1  | **Cut (see Amendment).** `SuiteOptions["runs"]` is exactly `Runs`, so a suite refuses a bare count                                                     | type (`expectTypeOf` in `Ledger.types.test.ts`) | none: a type                  | widen `runs` to `number \| Runs` in `common.test-support.ts`                                                                                                                                                                                               |
| L2  | **Cut (see Amendment).** `draw(runs, timeout)` gives `runsAt(depth, runs)` as its count, `SEED` as its seed, and the timeout exactly when one is given | test, property (`Draw.test.ts`)                 | generated: classes (a) to (d) | answer `runs.full` (red at fast, which is every pull request) (b); drop the seed or use another (a); drop the timeout, or put `timeout: undefined` in when none is given (d); compute the count with `Math.max(3, …)` of its own in place of `runsFor` (c) |
| L3  | Every shared law still runs against every ledger it runs against today                                                                                 | review, not a test                              | the diff                      | a suite call removed or its subject changed; the reviewer checks each changed caller line changes only its options                                                                                                                                         |
| L4  | Today's laws still pass at fast depth and at full                                                                                                      | the package's own tests                         | the laws as they are          | any law this change breaks; the builder runs the package once with `KALFA_QUALITY_VITEST_DEPTH=full` too (see Size)                                                                                                                                        |

- (Cut, see Amendment.) L1 and L2 are the only new laws. L2 is the one place the depth is read in the package, so it covers every call
  site that uses `draw`.
- No test checks imports, a list of files or cache inputs (the brief rules them out). A file that keeps a bare count
  outside the suites is caught by review now and by https://github.com/kamp-us/tea-fabrika/issues/3372's lint later.
- L2 holds at either depth: it compares against `runsAt(depth, runs)` for this run's depth, so it passes on the
  schedule too.

## Generators

For L2, in `Draw.test.ts` (cut, see Amendment; kept for the record):

- **(a)** `full` from 3 to 1,000 and `fast` from 3 to `full`, fast below full: the plain case.
- **(b)** `fast` equal to `full`: the count is the same at both depths. With (a), a draw that answers `full` is told
  apart at fast depth.
- **(c)** `full` from 1 to 2, `fast` equal to it: `runsFor` lets a fast under 3 through when full is smaller still;
  a `draw` that clamps to 3 on its own answers 3 and turns red.
- **(d)** the timeout drawn from present (1 to 600,000 ms) or absent: absent leaves the key out, present keeps it.

Each run builds one value of each class, as the package's laws do.

## Files

| File                                                                                                                                                                                                                                                                                    | Change                                          |     Product lines expected |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------- | -------------------------: |
| `kalfa/ledger/src/Ledger.test-support.ts`                                                                                                                                                                                                                                               | add `draw`                                      | 0 (test support, about 10) |
| `kalfa/ledger/src/laws/common.test-support.ts`                                                                                                                                                                                                                                          | `SuiteOptions.runs: Runs`                       |                0 (about 3) |
| `kalfa/ledger/src/laws/{suite,transactions,spans,waits,follows,streams,stamps,admissions,admission-spans}.test-support.ts`                                                                                                                                                              | `run = draw(...)`                               |      0 (about 1 to 3 each) |
| `kalfa/ledger/src/laws/{pages,name-pages}.test-support.ts`                                                                                                                                                                                                                              | drop `runOf` for `draw`                         |           0 (about 4 each) |
| `kalfa/ledger/src/MemoryLedger.test.ts`, `Sqlite.test-support.ts`, `cloudflare/{Object,Stub,Class,Connections}.test.ts`, `transport/Halves.test.ts`, `cloudflare/Laws.integration.test.ts`                                                                                              | suite options take `Runs`; own laws take `draw` |               0 (about 70) |
| `kalfa/ledger/src/cloudflare/{Following,Parked,StubWait,http-calls}.test.ts`, `transport/{Wake,Spans,Follow,Serve,Drops,Answers,Step}.test.ts`, `SqliteLedger.test.ts`, `SqliteLedger.failures.test.ts`, `Errors.test.ts`, `EntryId.test.ts`, `Entry.test.ts`, `internal/pages.test.ts` | own laws take `draw`                            |               0 (about 60) |
| `kalfa/ledger/src/Ledger.types.test.ts`                                                                                                                                                                                                                                                 | L1 (cut, see Amendment)                         |                   0 (none) |
| `kalfa/ledger/src/Draw.test.ts`                                                                                                                                                                                                                                                         | L2 (cut, see Amendment)                         |                   0 (none) |
| `kalfa/ledger/boundary-rules.json`                                                                                                                                                                                                                                                      | `imports` gains `kalfa-quality`                 |          0 (1 config line) |

No product file changes. Headers that name a count in words (for example "The first runs are 100 for every suite" in
`Sqlite.test-support.ts:99`) are reworded to name both counts.

## Size

One pull request, about 230 changed lines in about 32 files, about 2 agent hours. Two commits, each landing whole:

1. **The suites.** `draw`, `SuiteOptions`, the kits, every suite caller, `boundary-rules.json`, L1 and L2. The type
   change forces every suite caller in the same commit.
2. **The file-local laws.** Every other fixed count in `kalfa/ledger/src` to `draw({ fast, full })`.

Checks for the builder: `pnpm format`; `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/ledger`; once,
`KALFA_QUALITY_VITEST_DEPTH=full nice -n 15 pnpm exec vitest run src/Draw.test.ts src/MemoryLedger.test.ts` from
`kalfa/ledger`, to see L2 and the memory suites at full; `pnpm lint` (it runs `lint:boundaries`, which the pull
request's CI skips); then `nice -n 15 pnpm exec turbo run test typecheck --affected` and `pnpm check` at the end.
The `cloudflare/` files run in Node on the package's stand-in, never workerd; `*.integration.test.*` stays off the
laptop.

## After merge: the lead's steps

1. **Before and after, from real CI logs.** Before is the ticket's table (62 turbo jobs, 2026-12-04 17:43 to
   2026-12-05 09:20 UTC): `@kalfa/ledger#test` median 832 s, the ten files' medians. After: pick at least five
   `check.yaml` runs after the merge where the ledger's task ran uncached, and read each turbo job's
   "Fast-depth times" table:

   ```sh
   gh run list --repo kamp-us/tea-fabrika --workflow check.yaml --limit 100 --json databaseId,event,createdAt
   gh run view <run> --repo kamp-us/tea-fabrika --json jobs -q '.jobs[] | select(.name=="turbo") | [.databaseId, .startedAt, .completedAt]'
   gh api --allow-escape-sequences repos/kamp-us/tea-fabrika/actions/jobs/<job>/logs \
     | sed -n '/## Fast-depth times/,$p' | grep -E '@kalfa/ledger#test|low-end:ledger|kalfa/ledger/src/'
   ```

   Keep the runs whose `@kalfa/ledger#test` row says `miss`. Report the task's median, each table file's median, and
   the turbo job's own time (`startedAt` to `completedAt`) for a pull request that changed the ledger, before and
   after. Acceptance: each table file under 30 s and the task under 150 s, by median.

2. **The full count on main.** Read one `scheduled.yaml` run's `tests (test)` job log after the merge: its env shows
   `KALFA_QUALITY_VITEST_DEPTH: full`, and the ledger task's time is back near today's (about 800 s). Its
   `results-test` upload holds per-test times if a suite needs checking by name.
3. **Rechecks.** Comment on https://github.com/kamp-us/tea-fabrika/issues/3332 (Q5 in `SqliteLedger.failures`
   timing out under a full turbo run) and https://github.com/kamp-us/tea-fabrika/issues/3324 (Halves B4 timing out
   under laptop load) saying whether this fixed each, from the same runs. Both laws now run at fast on pull requests;
   on the schedule they still run full, so a timeout there is still possible and worth saying.

## Words

No new domain word. `draw` is a test helper's name, a verb, with the meaning the package's comments already give
"draw" ("What the wait laws draw once"). The quality glossary's **Depth** entry stays as is here (Findings 1).

## What this plan cannot tell us

- The timing ran on a loaded laptop, not on CI's 4-core runner. The ratio holds; CI's absolute times will differ, so
  the after numbers come only from CI's tables.
- A bug that needs a rare texture now shows up on main's scheduled run, not on the pull request. That is the cost Q1
  accepted, not measured here.
- The package projection assumes the remaining non-table files scale like the suites. Their file-local laws were not
  timed one by one.
- Whether `lint:boundaries` needs the `kalfa-quality` line was read from how `kalfa/records` and `kalfa/ci` declare
  `next-vitest` for their tests' imports, not run; the builder's `pnpm lint` settles it.

## Findings

1. **The Depth rule in words is behind Q1.** `kalfa/quality/GLOSSARY.md` (**Depth**) and the doc block of
   `kalfa/quality/src/vitest/Depth.ts` say "a law over real input and output reads its number of cases from the
   depth". The owner's Q1 on https://github.com/kamp-us/tea-fabrika/issues/3373 widened it to in-memory property
   laws. Not fixed here: a change to any `kalfa/quality` file reruns every package that depends on it. It fits
   https://github.com/kamp-us/tea-fabrika/issues/3372, which changes `kalfa/quality` anyway for its lint rule.
2. **Following's negative checks wait a fixed 100 ms on the live clock** because nothing says when the gateway's frame
   handlers are done (`MemoryGateway.ts:195` forks them). A drained signal on `MemoryGateway`, like the stand-in's
   `background()` for `waitUntil`, would let `settle` wait exactly as long as needed. At full count that is 52.5 s of
   main's scheduled run. A ticket for `kalfa/transport`, not this one.

## Open questions

None for the owner. The two leans at the top (whole package, a twentieth) are calls a lead can undo in one line.
