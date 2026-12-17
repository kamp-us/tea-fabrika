# Plan: two libfabrika test files get under 30 s on CI (ticket 3368)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3368, part of the map
https://github.com/kamp-us/tea-fabrika/issues/3373. The pull request says `Closes #3368` only if the CI times in
slice 4 pass; otherwise `Refs #3368` and the ticket stays open (the rule
[the 2812 plan](./2812-PLAN.md) used). Version: `next/`, all in `next/packages/libfabrika`. Installed
(`pnpm-lock.yaml`, read from `node_modules`): vitest 5.1.2, effect 4.2.0, @effect/vitest 4.2.0, fast-check 4.10.2,
@demlik/tea 0.31.0, turbo 2.11.13. Paths and lines are main at `0d8b2fb64`.

**Doubt at the top (65%): split the two near-bar files now, not only if they fail.** `readers.laws.test.ts` sits at a
29.8 s median and `WindowMachine.follow.laws.test.ts` at 28.1 s. The ticket says they must stay under 30 s over the
same five runs. Nothing in this plan makes them slower, but at 29.8 s, normal CI noise decides pass or fail. If one comes
in at 30.1 s, the ticket fails and needs a second build round plus five more CI runs (about 1 to 1.5 runner hours).
Slice 3 splits both by law group now, using the same moves as the target files. The other way: skip slice 3 and run it
only if the measured medians miss. That keeps the diff to the two named files, but it bets on a coin flip. The lead picks
(open question 1).

## The answer

Where the time goes, from a CPU profile of each file run alone on the laptop (load average about 28, so the
times are rough. What matters is the split between laws):

| File                                           | Laptop s | CI median s | Where the time goes                                                                                                                                 | Move                                                           |
| ---------------------------------------------- | -------: | ----------: | --------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| `src/runtime/internal/watchers.test.ts`        |     17.6 |        37.2 | The 4 drain laws, 4.1 s each. 18.4 of 21.6 profiled s are in product `watchers.end`, building and checking a full 1,024-client state on every `end` | Split: the drain parts go to two files of two parts each       |
| `src/node/QuotaRunner.replay.test.ts`          |     12.9 |        35.4 | Q18 7.75 s, pinned Q18 4.6 s. The time is real SQL in the ledger and quota admission (`NodeSqlite.exec` 3.4 s self, `QuotasSql.charge` 3.7 s)       | Split: pinned Q18 becomes a fifth group, `edge`                |
| `src/cloudflare/readers.laws.test.ts`          |     13.0 |        29.8 | The 20 L3 corruption laws, 0.4 to 1.2 s each (12.6 s). The other 19 laws take 0.3 s together                                                        | Slice 3: L3 splits across two files by corruption kind         |
| `src/client/WindowMachine.follow.laws.test.ts` |     11.6 |        28.1 | S1 to S11, 0.7 to 1.5 s each                                                                                                                        | Slice 3: S9, S10, S11 and S11's scenarios go to their own file |

- **No repeated work to remove.** In watchers, the cost is in product code: `Model.cases.watching.make` runs the
  schema's checks on the whole list on every `end`, so draining 1,024 clients is quadratic. Those checks are what
  the drain law leans on, and they are product behavior, so the plan does not change them (see Findings). In
  QuotaRunner, the cost is the real ledger replaying real letters. The 2462 plan found that caching the fixture's layers
  saved about 10%, which is not enough to matter here. The test harness does not appear in the profile.
- **So the moves are splits.** Vitest runs one file in one worker, so a split is the known way to cut one file's
  time once no work repeats. The package task's total does not get shorter (see "What this cannot tell us").
- **Projected CI times.** These use each file's own CI-to-laptop ratio today (watchers 2.2, QuotaRunner 2.85,
  readers 2.3, follow 2.5):

| File after                                          | Laws                                        | Laptop s | Projected CI median s |
| --------------------------------------------------- | ------------------------------------------- | -------: | --------------------: |
| `src/runtime/internal/watchers.test.ts`             | W1, W3 churn                                |      0.8 |               about 2 |
| `src/runtime/internal/watchers.drain-1-2.test.ts`   | W3 drain parts 1, 2                         |      8.2 |              about 18 |
| `src/runtime/internal/watchers.drain-3-4.test.ts`   | W3 drain parts 3, 4                         |      8.1 |              about 18 |
| `src/node/QuotaRunner.replay.test.ts`               | Q18                                         |     7.75 |              about 22 |
| `src/node/QuotaRunner.edge.test.ts` (new)           | pinned Q18                                  |      4.6 |              about 13 |
| `src/cloudflare/readers.laws.test.ts`               | L3 snapshot and flag, and the 19 other laws |      5.9 |              about 14 |
| `src/cloudflare/readers.origins.laws.test.ts` (new) | L3 env and file                             |      7.1 |              about 16 |
| `src/client/WindowMachine.follow.laws.test.ts`      | S1 to S8                                    |      7.3 |              about 18 |
| `src/client/WindowMachine.lives.laws.test.ts` (new) | S9, S10, S11, S11 scenarios                 |      3.8 |              about 10 |

- **Hard limits held.** Every law body, title, seed, `runs`, `numRuns`, `size` and arbitrary stays byte for byte the
  same. Only the file each `it` sits in changes. No law moves to `.integration.`: none of these touches a real
  resource (the SQL is in-memory `node:sqlite`, the Cloudflare handles are in-memory fakes).

## How others do it

- **Vitest spreads work by file.** Tests in one file run in order in one worker. `fileParallelism` and `--shard`
  work on files. The 2462 plan read this in vitest 5.1.2 ([2462](./2462-quota-runner-split-PLAN.md), "How others do
  it"), and the version has not changed. Jest's `--shard` is the same. So once no work repeats, a split is the
  known way to cut one file's time.
- **The repo's own splits are the model.** https://github.com/kamp-us/tea-fabrika/pull/2755 split QuotaRunner into
  four group files, each picked by its file name, with law G4 proving every group has exactly one file. The 2815
  plan ([libfabrika-slow-tests-2815](./libfabrika-slow-tests-2815-PLAN.md)) split WindowMachine and moved
  shared pieces into `*.test-support.ts` files, and checked the names once. `supervisor.walk.test-support.ts`
  beside `supervisor.*.laws.test.ts` in `src/runtime/internal/` is the same shape this plan uses for watchers.
- **A fixed seed draws the same cases in any file.** fast-check's runner takes `seed` and `numRuns` from each law's
  options, so a law moved whole draws the same inputs wherever it runs. Setup.ts in `@kalfa/quality` sets one seed for
  both engines when a law gives none. Every law here gives its own.
- **Turbo's cache is keyed by input hash.** `turbo run --help` (2.11.13): `--force` "Ignore the existing cache (to force
  execution)". A rerun of the same commit has the same hash, so the remote cache replays it. That is why slice 4
  needs a new hash for each sample.

## The shape

### Watchers (slice 1)

`watchers.test.ts` keeps W1 and W3 churn, and its shared pieces move to a support file. The drain law's body lives
once in the support file, behind a function that registers one part. That way no file can change a part's seed, runs
or title. Sketch:

```ts
// src/runtime/internal/watchers.test-support.ts (new). Moved from watchers.test.ts lines 11 to 31 and 81 to 98, plus the drain law (132 to 160).
export const Tag = Schema.TaggedUnion({ end: {}, open: {} });
export const Client = Schema.Struct({ /* as today */ });
export const Walk = Arbitrary.array(/* as today */, { minLength: 4, maxLength: 40 });
export const clients = (model: typeof Model.Type) => (model._tag === "empty" ? [] : model.clients);
export const opened = Array.from({ length: 1026 }, (_, i) => ({ client: `client-${i}`, at: i, position: i }));

let filled: typeof Model.Type | undefined;
/** 1,026 clients opened in turn: the state at the bound of 1,024, made once per test file. */
export const atTheBound = (): typeof Model.Type => { /* as today */ };

/** The four drain parts. A part is one law of 25 runs with its own seed, 119120 + part. */
export type Part = 0 | 1 | 2 | 3;

/** Registers W3's drain law for `part`: the same title, seed and runs as on main. Call it inside the describe. */
export const drain = (part: Part): void => {
  it.prop(
    `W3: a state walked at the bound drains through every size to empty, part ${part + 1}`,
    [Walk],
    ([walk]) => { /* main's body, lines 140 to 155, unchanged */ },
    { arbitrary: { seed: 119120 + part, runs: 25 } },
  );
};
```

```ts
// src/runtime/internal/watchers.drain-1-2.test.ts (new); watchers.drain-3-4.test.ts is the same with drain(2) and drain(3).
// next/, W3's drain, parts 1 and 2. The law is in watchers.test-support.ts; this file runs two of its four parts.
import { describe } from "@effect/vitest";

import { drain } from "./watchers.test-support.ts";

describe("saved view membership, next/", () => {
  drain(0);
  drain(1);
});
```

The describe title stays the same, so every full test name stays the same. `Part` is a literal union, so `drain(4)`
does not compile.

### QuotaRunner (slice 2)

`QuotaRunnerTest.ts` gets a fifth group. The `replay` helper moves up out of the `replay` group's function so both
groups can call it. Sketch:

```ts
// src/runtime/QuotaRunnerTest.ts
/** The law groups. Each runs in its own file, `QuotaRunner.<group>.test.ts`, so Vitest spreads them over workers. */
export const groups = ["charges", "edge", "full", "replay", "timers"] as const;

/** Q18's walk: main's `replay` (lines 467 to 534), unchanged but for taking `open` as its first argument. */
const replayHistory = (open: Open, tape: typeof History.Type) => Effect.scoped(/* as today */);

const laws = {
  // charges, full, timers: unchanged
  replay: (open) => {
    it.effect.prop(
      "Q18 accepted history brings replay room, independent of exhausted program and recovery windows",
      { tape: History },
      ({ tape }) => replayHistory(open, tape),
      options,
    );
  },
  // Q18 at the real limit: two histories of EDGE accepted messages. Its own file, so its 1,001-letter replays
  // run beside the drawn ones instead of after them.
  edge: (open) => {
    // Plant (run once, restored): Runner.ts's replay loop ... (main's comment, lines 543 to 544, moved with the law)
    it.effect(
      "pinned: Q18 replays two histories of EDGE accepted messages, one with a reopen, under the same windows",
      () =>
        replayHistory(open, [
          { pick: 0, amount: 255, reopen: false, length: EDGE },
          { pick: 1, amount: 3, reopen: true, length: EDGE },
        ]),
    );
  },
} satisfies Record<Group, (open: Open) => void>;
```

`src/node/QuotaRunner.edge.test.ts` is the four-line stub every group file is, naming `edge`. G1's type in
`QuotaRunnerGroups.test.ts` becomes `"charges" | "edge" | "full" | "replay" | "timers"`, and that file's header and
the header of `QuotaRunner.test-support.ts` say five group files. G4's body does not change: it already reads
`groups`. The pinned law's full name changes in its describe part only, `P34c runner quota laws: edge`. Its title
stays the same.

### Readers and follow (slice 3, if the lead takes open question 1)

**Readers.** The L3 loop (main's lines 96 to 287) moves into `src/cloudflare/readers.test-support.ts` behind a
function that takes the corruption kinds. The loop needs the file's shared fixtures (lines 28 to 95: `config`,
`freshPublicKey`, `malformed`, `fake`, `saved`, `withInstance`, and the helpers from line 289 on, including
`world`), so those move into the support file too, exported, and the rest of `readers.laws.test.ts` imports them.
Sketch:

```ts
// src/cloudflare/readers.test-support.ts
export const entryPaths = ["Project", "Process", "Connection", "HTTP", "RecordPart"] as const;
export type Corruption = "snapshot" | (typeof StartsTest.originKinds)[number];

/** T753 L3 for each kind given, over every entry path: main's loop body, unchanged. */
export const corruptions = (kinds: ReadonlyArray<Corruption>): void => {
  for (const corruption of kinds) {
    for (const path of entryPaths) {
      StartsTest.law(
        `T753 L3 ${path} rejects corrupt ${corruption} before consumer construction` /* as today */,
      );
    }
  }
};
```

`readers.laws.test.ts` calls `corruptions(["snapshot", "flag"])` where the loop was and keeps every other law.
`readers.origins.laws.test.ts` (new) calls `corruptions(["env", "file"])`. Together the two calls cover exactly
`["snapshot", ...StartsTest.originKinds]`, and law L9 below proves it. The order of laws changes (env and file move to
the other file). Each L3 law builds its own `world`, so order does not matter.

**Follow.** S9, S10, S11 and the S11 scenarios (main's lines 701 to 861), with the helpers only they use (lines 56
to 126: `crashWords`, `pairedDownPhases`, `isDownFact`, `choice` and the named choices), move whole to
`src/client/WindowMachine.lives.laws.test.ts`. That file uses the same `describe("P18 slice 2: a tile monitors its
process and follows the restart")` title, so every full name stays the same. `WindowMachineFollow.test-support.ts`
does not change. The grep of each helper's uses (lines 92, 812, 825 to 853) shows that no law in S1 to S8 uses them.

## One value traced through

W3 drain, part 3, seed 119122, 25 runs:

1. On main, Vitest loads `watchers.test.ts` into one worker and runs W1 (0.06 s), W3 churn (0.7 s), then the drain
   parts 1 to 4 in order, 4.1 s each. The file's span is 17.1 s here and 37.2 s by median on CI.
2. After, Vitest loads `watchers.drain-3-4.test.ts` into a worker of its own. `drain(2)` registers the law with the
   title "W3: a state walked at the bound drains through every size to empty, part 3", seed `119120 + 2 = 119122`,
   `runs: 25`: the same three values as main.
3. The law calls `atTheBound()`, which this file builds once (about 0.2 s) and part 4 reuses. Each run walks 4 to 40
   steps from that state, then ends every client. Product `end` runs its schema checks on each smaller state, down
   to `empty`, and the law expects `empty`.
4. The file's span is about 8.1 s here, projected at about 18 s on CI. It runs beside `watchers.drain-1-2.test.ts`
   on the other worker, instead of after it.

## Laws

Every law below already exists, except L8 and L10 (one-time checks, not kept). "Moved" means the body, title,
seed, runs and arbitrary are byte for byte main's. Each plant is a wrong rule in product code (or in the test harness
for laws about the harness). The build applies it on main's layout first, to show that the old version catches it, then
applies the same plant on the new layout, records both reds, and restores. A plant that main's version does not
turn red is replaced by one that it does, and the swap is named in the pull request.

| Id         | Law                                                 | Kind                 | Generated?                                                                                                         | Plant                                                                                                                                                                                                                                                                                          |
| ---------- | --------------------------------------------------- | -------------------- | ------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| L1         | W1, moved import only (stays in `watchers.test.ts`) | test                 | yes: `Walk`, seed 119120, 200 runs                                                                                 | `watchers.ts` `open`: drop the filter, `const held = model._tag === "empty" ? [] : model.clients`. A reopened client is held twice, and the expected list and the uniqueness check both go red.                                                                                                |
| L2         | W3 churn, moved import only                         | test                 | yes: `Walk`, 100 runs                                                                                              | `watchers.ts` `open`: `held.slice(-1024)` for `slice(-1023)`. At the bound the state holds 1,025 clients, and `make` throws on `isMaxLength(1024)`.                                                                                                                                            |
| L3a to L3d | W3 drain parts 1 to 4, each in its new file         | test                 | yes: `Walk`, seeds 119120 to 119123, 25 runs each                                                                  | `watchers.ts` `end`: return `[model, []]` when `clients.length <= 1`, so the last client is never removed. Each part's drain stops at one client and fails `toEqual(empty)`. The build shows all four parts red, two per file.                                                                 |
| L4         | Q18, `replay` group                                 | test                 | yes: `History`, seed 119120, 40 runs, size 100                                                                     | `QuotasSql.ts` `asRuntime`: for a settled step, `return propose(recovery, entry)`, which drops the `{ message, recovery }` replay room. A restart that replays more than the 28 process recovery writes then runs out, and `fault` is not null.                                                |
| L5         | pinned Q18, `edge` group                            | test                 | no: one pinned history of EDGE = 1,001 letters, the real limit, which generated histories (60 at most) never reach | `Runner.ts` replay loop: `if (index >= 1000) continue` before the `step:` record, the plant the law's own comment names.                                                                                                                                                                       |
| L6         | G1: the group union                                 | type                 | no: one type                                                                                                       | Leave `"edge"` out of `groups`. `expectTypeOf` no longer matches, and `tsc` is red.                                                                                                                                                                                                            |
| L7         | G4: each group has exactly one file                 | test                 | no: reads the folder                                                                                               | Delete `QuotaRunner.edge.test.ts`: the sorted lists differ. A second file named `edge` is red too.                                                                                                                                                                                             |
| L8         | Names, measured once                                | one-time check       | no                                                                                                                 | `vitest list --json` on main and on the branch, over the package: the same titles, each once, and the same count per law family (watchers 6, QuotaRunner replay and edge 2, readers 39, follow 18). Plant: drop `drain(3)` from `watchers.drain-3-4.test.ts`, and the count is 5.              |
| L9         | Slice 3: T753 L3, 20 laws over two files            | test                 | yes: `StartsTest.recipe`, choices, origin faults, seed 119120                                                      | `cloudflare/SettingsInput.ts` `check`: skip `Snapshot.read` and return `input.settings` as is. Corrupt snapshots and origins reach consumer construction, so `consumers` is not 0. The build records which L3 laws go red on main and checks that the same titles go red after, in both files. |
| L10        | Slice 3: L3 kinds covered once, measured once       | one-time check       | no                                                                                                                 | L8's list covers it: 20 L3 titles, 4 kinds by 5 paths, each once. Plant: `corruptions(["env"])` in the origins file gives 15.                                                                                                                                                                  |
| L11        | Slice 3: S9 to S11 and the S11 scenarios, moved     | test                 | S9 to S11 yes (the follow walk, their seeds as on main), scenarios no (each pins a named life)                     | In `WindowMachineFollow.test-support.ts`: S9, write `restarted` for a name's first life too (drop `if (after !== null)`). S10, write `reason: "crashed"`, a word the supervisor never writes. S11, write the down's `reason: "step"` whatever the crash's phase.                               |
| L12        | CI times                                            | measured, not a test | n/a                                                                                                                | Slice 4 below. Every file in the "after" table, plus the two near-bar files, must have a median under 30 s over at least 5 uncached runs. A file at 30 s or more sends the build back to split it again.                                                                                       |

## Generators

No new generators. Every law keeps its arbitrary and seed. No law here guards a new data check, so there is no new
input class to reach.

## Files

| File                                                                       | Change                                                              | Product lines expected |
| -------------------------------------------------------------------------- | ------------------------------------------------------------------- | ---------------------: |
| `next/packages/libfabrika/src/runtime/internal/watchers.test-support.ts`   | new: shared pieces and `drain(part)`, moved from `watchers.test.ts` |                      0 |
| `next/packages/libfabrika/src/runtime/internal/watchers.test.ts`           | keeps W1 and W3 churn and imports the rest                          |                      0 |
| `next/packages/libfabrika/src/runtime/internal/watchers.drain-1-2.test.ts` | new: `drain(0)`, `drain(1)`                                         |                      0 |
| `next/packages/libfabrika/src/runtime/internal/watchers.drain-3-4.test.ts` | new: `drain(2)`, `drain(3)`                                         |                      0 |
| `next/packages/libfabrika/src/runtime/QuotaRunnerTest.ts`                  | `edge` group and `replayHistory`                                    |                      0 |
| `next/packages/libfabrika/src/node/QuotaRunner.edge.test.ts`               | new four-line group stub                                            |                      0 |
| `next/packages/libfabrika/src/node/QuotaRunnerGroups.test.ts`              | G1's union and the header say five                                  |                      0 |
| `next/packages/libfabrika/src/node/QuotaRunner.test-support.ts`            | header says five files                                              |                      0 |
| `next/packages/libfabrika/src/cloudflare/readers.test-support.ts`          | slice 3, new: fixtures and `corruptions(kinds)`                     |                      0 |
| `next/packages/libfabrika/src/cloudflare/readers.laws.test.ts`             | slice 3: imports, `corruptions(["snapshot", "flag"])`               |                      0 |
| `next/packages/libfabrika/src/cloudflare/readers.origins.laws.test.ts`     | slice 3, new: `corruptions(["env", "file"])`                        |                      0 |
| `next/packages/libfabrika/src/client/WindowMachine.follow.laws.test.ts`    | slice 3: S9 to S11, the scenarios and their helpers leave           |                      0 |
| `next/packages/libfabrika/src/client/WindowMachine.lives.laws.test.ts`     | slice 3, new: S9 to S11, scenarios, helpers                         |                      0 |

`layer-rules.json` does not change: its rows for `src/runtime`, `src/node`, `src/cloudflare` and `src/client`
cover folders, and no file imports anything new. `.oxlintrc.json` does not change: every file stays under 1,000
lines, and none has an override row. No product code changes.

## Size

1. **Watchers.** Support file, three law files, L1 to L3d and L8's watchers part. About 120 lines moved, 30 new.
   About 30 agent minutes.
2. **QuotaRunner.** The `edge` group, the stub, G1, the headers, L4 to L7 and L8's part. About 25 lines changed. About
   20 agent minutes.
3. **Readers and follow** (only if the lead takes open question 1). About 370 lines moved for readers and 230 for
   follow, plus L9 to L11. About 45 agent minutes.
4. **CI times.** After review is green, take five uncached samples as below and put the table in the pull request
   body. About 1 to 1.5 hours of waiting, and 5 to 6 runs at about 10 to 15 runner minutes each.

Each slice lands whole. The checks before slice 4 are `pnpm format`, the moved files by path with
`nice -n 15 pnpm exec vitest run <file>` from the package folder, `nice -n 15 pnpm exec turbo run test typecheck
--affected`, `pnpm lint` (layers included), and `pnpm check`.

### Slice 4: how to get uncached CI times

What I checked in `.github/workflows/check.yaml` on main:

- **No dispatch.** The workflow runs on `push` to main, `pull_request` and `merge_group` only. There is no
  `workflow_dispatch`, no input and no `TURBO_FORCE`.
- **A rerun replays.** "Re-run jobs" runs the same commit, so libfabrika's test task has the same hash, and turbo's
  remote cache replays it (`hit` in the run table). No file is measured.
- **The `fast-times` label is too costly.** It adds a whole-repo step: `turbo run test --force` over every non-frozen
  package, with a 60-minute limit (`turbo_times_timeout_minutes`). That is about ten times the runner cost of one
  sample, and it may hit the limit before libfabrika runs.
- **A new hash per sample is cheap.** `turbo.json`'s `test` task hashes the package's files, so changing any byte in
  the package makes `@kampus/libfabrika#test` a cache miss. Its dependents rerun too (`@kampus/fabrika`, `tuval` and
  the six `next/programs/*`). That matches the baseline, where turbo runs two tasks at a time.

**The call (75%): sample commits.** Each sample is one commit that changes only a trailing comment line in
`watchers.test-support.ts`, a file this pull request adds, for example `// CI time sample 3 of 5.` Then:

1. Push one sample commit. Wait until that run's `turbo` job ends. A new push cancels the pull request's run in
   progress (the `concurrency` block), so never push the next sample early. Do not add or remove labels in between:
   a label change starts a run too.
2. Read the times from the turbo job's log, `fast times` step:

   ```sh
   run=<run id>; job=$(gh run view "$run" --repo kamp-us/tea-fabrika --json jobs --jq '.jobs[] | select(.name=="turbo") | .databaseId')
   gh run view "$run" --repo kamp-us/tea-fabrika --log --job "$job" \
     | grep -E '\| @kampus/libfabrika#test \||\| next/packages/libfabrika/src/(runtime/internal/watchers|node/QuotaRunner\.(replay|edge)|cloudflare/readers|client/WindowMachine\.(follow|lives))'
   ```

   The `@kampus/libfabrika#test` row must say `miss`. Read only the "Plain test files" table. Turbo replays a cached
   task's console output into the log, so Vitest's own per-file lines can come from an older run (see Findings). The
   same tables are in the run's `fast-times-<attempt>` artifact, `fast-times.md`.

3. Repeat until there are five samples. The last commit removes the comment line. That run is a sixth uncached sample,
   on the exact bytes that merge, and it counts too.
4. The pull request body gets one table: each file's seconds per run, its median, and the run URLs. It also gets the
   `@kampus/libfabrika#test` task seconds per run.

**Load control.** The baseline came from long, loaded jobs. These samples may run on a quieter runner and read low.
The files this pull request does not touch are the control: the package's other files, and the near-bar pair if slice 3
is skipped. If their medians come in well under the ticket's table (for example, other libfabrika files more than 20%
faster), the pull request says so, and the lead decides whether the pass stands.

**Fallback, if sample commits are refused:** one temporary commit that sets `TURBO_FORCE: "true"` in the turbo step's
`env` in `check.yaml` (Turborepo's system variable for `--force`, from its docs, not checked in the binary), then
`gh run rerun <run> --job <turbo job>` five times, then revert. It needs no new hashes, but it edits the workflow on a
pull request, and forgetting the revert would force every task on every later run. `.github/ci/config.json` and
`kalfa/effect-peers` are not touched in either path.

## Glossary

No new domain words. "Group" (a QuotaRunner law group) and "part" (one seed's share of a law) already appear in
the code they come from.

## What this cannot tell us

- Laptop times come from a machine with a load average near 28, one run each. The CI projections multiply them by
  today's ratios, which differ by file (2.2 to 2.85). Only slice 4's samples count.
- The package's `test` task (median 462 s) does not get shorter. The same work runs in more files. The map's
  number is the task time, and this ticket moves only the per-file bar. The two product costs in Findings are where
  that time could actually drop.
- The samples run libfabrika beside its own dependents, not beside the ledger or identity as in the baseline window,
  so they may read low. The control above is how the lead can see it.

## Open questions for the lead

1. Split readers and follow now (slice 3)? Lean: yes, 65%. Coin flip at 29.8 s, cheap test-only move.
2. Uncached samples by comment-only commits, not a temporary `TURBO_FORCE`? Lean: yes, 75%.

Calls I made (each the lead can flip): file names `watchers.drain-1-2` and `-3-4`, group `edge`, files
`readers.origins` and `WindowMachine.lives` (70%). Two drain files of two parts each rather than one more law in
`watchers.test.ts` (75%). No before-samples: the untouched files are the control (75%).

## Findings

- **Product `watchers.end` checks the whole list on each end.** `Model.cases.watching.make` runs `isMaxLength`, the
  uniqueness `makeFilter` and every `Client` check over the whole remaining list, so ending n clients costs about
  n²/2 client checks. Profile: 18.4 of 21.6 s in `end`, with Effect's `SchemaAST` and `parseChecks` at the top. A
  filtered valid list is still valid, so the check finds nothing new there. Whether to skip it is a product call for its
  own ticket. It is not a bug.
- **`QuotasSql` reads the process table on every charge.** In the replay profile, `table` (`QuotasSql.ts` line 175)
  takes 2.8 s of 12.9 s, decoding the process history (`Process.ts` `read`, `ledgerStore.committedEntries`) for each
  admitted write, and `owner` and `byOwner` add 0.9 s. That cost grows with history. Worth a ticket under the map,
  measured first.
- **CI logs replay a cached task's Vitest output.** Run https://github.com/kamp-us/tea-fabrika/actions/runs/47491430708
  shows `watchers.test.ts ... 36081ms` in Vitest's console lines, while its fast-times table lists
  `@kampus/libfabrika#test | 0.0 | hit`. Anyone timing from console lines counts old runs. The fast-times table is the
  only safe source, and the map's method already uses it.
