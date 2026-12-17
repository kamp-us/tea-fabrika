# Plan: the runner contract laws run as four files, and one law stops reading the view twice (ticket 2814)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2814, part of https://github.com/kamp-us/tea-fabrika/issues/2507.
Version: `next/`, inside `next/apps/fabrika/src/exam` only. No product code changes. Paths are checked against
`origin/main` at `3938f8f`. Installed: effect 4.1.3, `@effect/vitest` 4.1.3, vitest 5.1.2, Node 26.13.

**The answer.** The time is not in the test's own setup. A fresh world per case costs about 2.9 ms, and the laws build
about 3,600 of them (about 10 s of the two files' 43 s). That is fresh state, which keeps the cases apart, so it stays.
The rest is the runner itself: about 4 ms of CPU for each accepted fresh letter. Only one bit of work in the test
repeats for nothing: the bad-input law reads the view twice per input where once is enough. That fix saves about 1 s.
So the two files become four, one per law group, at 8 to 12 s each locally (about 11 to 17 s on CI). No law's title,
claim, draws, run count, size or time limit changes.

```text
Today, this box (4 cores, both files at once):  runner-contract.test.ts 24.3 s | runner-contract-replay.test.ts 22.1 s
After (sums of today's per-law times, alone; local)              CI median, at about 1.4x
  runner-contract.test.ts          fresh refusals, bad_msg   ~11.8 s    ~16.5 s
  runner-contract-replay.test.ts   replay of saved mail      ~11.2 s    ~15.7 s
  runner-contract-crash.test.ts    ProgramDown laws          ~11.1 s    ~15.5 s
  runner-contract-delivery.test.ts delivery limit, Gateway    ~8.0 s    ~11.2 s
```

No call here is under 80% sure.

## What I measured

All on this box with `nice -n 15`, from `next/apps/fabrika`. The timing scripts lived in my scratch folder and imported
`runner-contract.test-support.ts` by path. No repo file was written but this plan.

**Per law, today** (`vitest run src/exam/runner-contract.test.ts src/exam/runner-contract-replay.test.ts
--reporter=verbose`, both files at once). Letters A to O name the laws in this plan.

| Id  | File today | Law (title start)                                                            |   ms |
| --- | ---------- | ---------------------------------------------------------------------------- | ---: |
| A   | contract   | p22: program refusal keeps reason/now/most                                   | 2383 |
| B   | contract   | p22: malformed fresh shapes are bad_msg (pure, `it.prop`)                    |   69 |
| C   | contract   | p22: every malformed or disallowed fresh input through runner.msg is bad_msg | 5452 |
| D   | contract   | checker plants: a runner that appends, publishes or runs a Cmd               | 1476 |
| E   | contract   | p22/p25: saved mail with a bad shape is refused on replay                    | 2623 |
| F   | contract   | p25: an accepted saved letter whose shape no longer decodes crashes          | 3647 |
| G   | contract   | p22: a successful fresh step cannot install or run before append succeeds    | 3061 |
| H   | contract   | p25: a fresh throw is ProgramDown                                            | 2275 |
| I   | contract   | p25: a ProgramDown names its saved error class (pure)                        |   17 |
| J   | contract   | checker controls: append-first, patch, Cmd ... plants fail (pure)            |   67 |
| K   | replay     | p25: accepted replay never calls refuse                                      | 8624 |
| L   | replay     | p25: a saved fold failure crashes and retains every accepted input           | 1482 |
| M   | replay     | p25: default delivery limit counts three fresh failures                      | 6128 |
| N   | replay     | p25: the real Gateway answers dead (20 runs, its own options)                | 1865 |
| O   | replay     | p25: saved failure restarts with backoff                                     | 3630 |

Run again by group with `-t`, the times move 20 to 40% between runs (C: 5.5 to 6.8 s; K: 8.6 to 10.3 s). Read every
number here as plus or minus a fifth.

**Per case, where the time goes** (scratch loops of 200 to 1,000 cases under `it.effect`):

| Step                                                               |                      ms per call |
| ------------------------------------------------------------------ | -------------------------------: |
| `world(program)` alone                                             |                             0.30 |
| `world` + `w.boot` (the first ProcessManager start)                |                             1.08 |
| `world` + `w.runner()`                                             |                             1.56 |
| `world` + `w.runner()` + first `runner.open` (what every law pays) | 2.9 (4.3 under the CPU profiler) |
| a second `runner.open`                                             |                             0.50 |
| `runner.msg`, accepted fresh letter                                |                             4.18 |
| `runner.msg`, the same letter again (a resend)                     |                             0.76 |
| `runner.msg`, refused `bad_msg`                                    |                             0.54 |
| `runner.msg`, the program throws                                   |                       2.6 to 3.8 |
| `w.recover(runner)`                                                |                             1.71 |
| `w.rows()`                                                         |                             0.13 |
| `makeProgram`                                                      |                             0.16 |

- **The program costs nothing to rebuild.** The same loop with one `makeProgram` shared by all cases ran at 2.89 ms per
  case, the same as a new one per case. So "build the program once per file" saves nothing.
- **The world is fresh state.** In a CPU profile of 1,000 world-and-open cases, about 1.2 ms per case is `node:sqlite`:
  0.55 ms preparing statements again, since each new connection prepares its own, and 0.65 ms running them (tables,
  boot rows). The rest is building the layers and booting the ProcessManager. Every piece holds this case's database,
  ledger or mailbox. Sharing any of them would share state between cases, which the brief rules out, so it stays.
- **The cost is the runner's.** In 100 cases of 8 accepted fresh letters each, the runner ran 169 `BEGIN IMMEDIATE`
  transactions per case (about 21 per letter), read and decoded the recovery journal 6 times per letter, and asked
  `PRAGMA page_count` and `page_size` 6 times per letter. In the CPU profile, `NodeSqlite.ts` `exec` is 2.4 s of 12.1 s
  self time and Effect Schema decoding about 1 s more. That is product code in `next/packages/libfabrika`, outside this
  ticket (Findings 1).
- **Making the inputs costs nothing.** 300 draws of `ReplayCases`: 68 ms; of `Body` or `text(4096)`: under 10 ms.

So the world is about 2.9 ms × 300 per law that builds one: 0.9 s per law, about 10 s over both files (F builds two
per case). The other 33 s is the law's own runner calls, which are what each law claims.

## Repeated work, looked for first

| Where                  | What repeats                                                                                                                                                             | Kept or cut                                                                      |                                                      Saving |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------- | ----------------------------------------------------------: |
| C and D, `freshBadMsg` | reads the view with `runner.open("watcher-1")` before each bad input and again after. The "before" of input k+1 is the "after" of input k, read with nothing in between. | **Cut**: read once before the loop, then thread each "after" into the next call. | 0.8 to 1.4 s on C (scratch, before against after, same run) |
| every law              | `world()` per case                                                                                                                                                       | Kept: fresh state                                                                |                                                        none |
| every law              | `makeProgram` per case                                                                                                                                                   | Kept: measured, no saving                                                        |                                                           0 |
| M, N, O                | `yield* w.boot` and then `w.runner()`, which boots again (a status read on the second)                                                                                   | Kept: about 0.3 ms × 300 = 0.1 s, and the law text would change                  |                                                       0.1 s |
| K                      | one `runner.msg` resend per body                                                                                                                                         | Kept: the resend is K's claim                                                    |                                                        none |

The `freshBadMsg` change, as a sketch of the new shape (only these lines change):

```ts
// runner-contract.test.ts. Each bad input still checks the view is what it was just before that input.
const freshBadMsg = Effect.fnUntraced(function* (
  w: World,
  runner: Runner,
  send: (i: Incoming) => Effect.Effect<unknown, unknown>,
  i: Incoming,
  before: unknown, // the view just before this input, read by the caller
) {
  refusal(yield* send(i), { reason: "bad_msg" });
  expect(yield* w.rows()).toEqual([]);
  expect(patches(w)).toEqual([]);
  expect(w.calls).toEqual([]);
  expect(w.receipts()).toEqual([]);
  const after = (yield* runner.open("watcher-1")).view;
  unchanged(before, after);
  return after; // the next input's "before"
});

// In C:
let view: unknown = (yield * runner.open("watcher-1")).view;
w.updates.length = 0;
for (const [n, kind] of BAD.entries()) {
  view =
    yield * freshBadMsg(w, runner, (i) => runner.msg(i), fresh(n + 1, badInput(c, kind)), view);
}

// In D: read `view` once where `yield* runner.open("watcher-1")` stands today, and pass it as the last argument.
```

Why the claim is the same: each check still compares the view just before an input with the view just after it. The
old code read "just before" again; with nothing run between the two reads, it is the same value. In D the planted
effect runs inside `send`, after `before` was read in both versions. I ran both versions in scratch: both pass, and the
new one is faster. Call, 90% sure.

## How others do it

- **Vitest splits work by file.** Tests in one file run one after another in one worker. Files run in parallel
  (`fileParallelism`, on by default), and `--shard` splits by file. The work here is synchronous `node:sqlite` on one
  thread, so running cases at once inside a file (`concurrency` in `opts`, or `it.concurrent`) would not help either.
  This was read against the same Vitest for the QuotaRunner split
  (`.kalfa/quests/2462-quota-runner-split-PLAN.md`, "How others do it").
- **This repo did it three times, the same week.** https://github.com/kamp-us/tea-fabrika/pull/2755 (QuotaRunner, four
  files over one `QuotaRunner.test-support.ts`), https://github.com/kamp-us/tea-fabrika/pull/2784 (kalfa/git shared
  laws, one file a group) and https://github.com/kamp-us/tea-fabrika/pull/2821 (`SettingGroup.disk`, four files, plain
  files over one support file, every law moved word for word). This plan copies #2821's shape: plain test files over
  the one support file that already exists, no "group from the file name" machine. Each law here is a top-level
  `it.effect.prop` call, so a lost law shows up as a missing title, which law S1 catches.
- **Fresh state per generated case is the property-testing norm.** QuickCheck's and fast-check's model-based tests set
  up the real system again for each run, so one run's leftovers cannot pass or fail the next. That is why the world stays
  per case. (From the libraries' docs as I know them, not read for this plan.)
- Elm and Erlang/OTP have no answer for how a test runner spreads files; this is tooling only.

## The shape

Four files, one per law group, named for what the group claims. Every law body moves byte for byte, except C and D's
`freshBadMsg` calls above.

| File                                     | Laws             | What they claim                                                                                                                                                             |                Local s (sum) |
| ---------------------------------------- | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------: |
| `runner-contract.test.ts` (stays)        | A, B, C, D, G, J | a fresh input the runner or program refuses changes nothing: program refusal, every `bad_msg` path, append before install, and the checker's own plants                     | ~11.8 (12.5 less C's saving) |
| `runner-contract-replay.test.ts` (stays) | K, E             | replay of saved mail: accepted history is never re-refused and its resends answer the first placing; saved mail with a bad shape is refused, kept, and replay goes on       |                        ~11.2 |
| `runner-contract-crash.test.ts` (new)    | F, H, I, L, O    | when the runner is down (`ProgramDown`): a saved letter that no longer decodes, a fresh throw, the error class it names, a saved fold failure, and the restart with backoff |                        ~11.1 |
| `runner-contract-delivery.test.ts` (new) | M, N             | the delivery limit: three fresh failures then `dead`, and the real Gateway's settled `dead` answer that no fourth delivery reaches                                          |                         ~8.0 |

Why four, and why these: three files would leave one at 16 to 20 s local (about 23 to 28 s on CI), too close to the
30 s bar. Five would cut C, D and B (the `bad_msg` group) away from A, G and J, for about 3 s less on the largest file.
Four keeps every file near 11 s and each group whole. I moved H and I from the contract file to the crash file: they
claim what a `ProgramDown` is, like F, L and O, and it evens the two files out. Call, 85% sure.

The name "crash": the law titles say "crashes" (F, L) and "a crash re-refuses no saved letter" (L's comment). `down` is
taken: it is the ledger entry O checks (`w.down()`). The name is a test file name only; no caller sees it.

Each file keeps `opts` from the support file, so every law keeps its explicit seed 119120, 300 runs, size 4096 and the
60 s limit. N keeps its own `{ seed: 119120, runs: 20, size: 4096, concurrency: 1 }`. K keeps `{ ...opts, timeout:
60_000 }`. A law draws the same inputs in its new file as in its old one, because the seed is the law's own, not the
file's.

### What moves into `runner-contract.test-support.ts`

Read by two or more of the four files, so it moves (each line unchanged except `export`):

```ts
// From runner-contract.test.ts. Merged with the support file's own `Tag` (save only today) and
// runner-contract-replay.test.ts's `Tag` (save only): one exported Tag with all three keys.
export const Tag = Schema.TaggedUnion({ guard: {}, peek: {}, save: {} });

const keyed = (name: string) => Schema.TaggedStruct(name, {}).make({}); // only badInput reads it: not exported

// Today written twice, once in each file; now once.
export const replayRefuse = (spy: { calls: number }): never => { /* as today */ };
export const failedAs = (exit: Exit.Exit<unknown, unknown>, reason: string) => { /* as today */ };

// The bad-input classes, with their comment ("Every runner bad_msg path ..."), as today.
export const BAD = ["untyped", "unknown", "read", "person_only", "parent", "admit_wrong", "admit_missing"] as const;
type Bad = (typeof BAD)[number];
const Wrong = Schema.Union([/* as today */]);
export const BadMsgCases = Arbitrary.schema(Schema.Struct({ /* as today */ }));
type BadMsgCase = typeof BadMsgCases extends Arbitrary.Arbitrary<infer C> ? C : never;
const wrongFor = (field: BadMsgCase["field"], wrong: BadMsgCase["wrong"]) => /* as today */;
export const badInput = (c: BadMsgCase, kind: Bad): BadMsgCase["wrong"] | object => { /* as today */ };
export const fresh = (n: number, input: unknown, by: Incoming["envelope"]["by"] = writer): Incoming => /* as today */;
```

Who reads what:

| Export                                    | contract | replay |                 crash                  | delivery |
| ----------------------------------------- | :------: | :----: | :------------------------------------: | :------: |
| `Tag`                                     |    B     |        |                                        |    N     |
| `replayRefuse`                            |          |   K    |                F, L, O                 |          |
| `failedAs`                                |    J     |        |               F, H, L, O               |   M, N   |
| `BAD`, `BadMsgCases`, `badInput`, `fresh` |   C, D   |   E    | F (`BadMsgCases`, `badInput`, `fresh`) |          |

What stays in one file, because only its own laws read it: `refusal`, `freshBadMsg`, `patches`, the `World` and
`Runner` types (contract); `openDoor`, `WebCryptoError`, `terminalAnswer` and the delivery file's own `World` type
(delivery). The `Tag` doc comment ("The key of each Msg, Cmd and answer ...") moves with `Tag` once.

The support file's head says it was split "so each file stays under about 60 s on a CI leg". It changes to name the four
files and the 30 s bar of https://github.com/kamp-us/tea-fabrika/issues/2507. Each test file opens with a short head in
today's style, sketch:

```ts
// P8, next/. Real P11/P12 regressions: p25's ProgramDown laws, when the runner is down. The runner contract laws run
// in four files by law group (ticket 2814): refusals (runner-contract.test.ts), replay, crash and delivery. All four
// share runner-contract.test-support.ts.
// Source: next/packages/libfabrika/src/app/runner.test.ts at 9b48d622b5d4.
```

The delivery file keeps M's own line "Source: next/packages/libfabrika/src/workers/supervision.laws.test.ts at
9b48d622b5d4." above M.

No file is renamed, so no `git mv`: both old files keep their names and part of their laws, and the two new files are
cut from both.

## One value traced through

Law C, one case, after the change:

1. Vitest picks `src/exam/runner-contract.test.ts` (the `test` script excludes only `integration`, `visual` and `repo`
   names) and gives it a worker. The other three files go to other workers.
2. The file imports `BAD`, `BadMsgCases`, `badInput`, `fresh`, `world`, `makeProgram`, `opts` and the rest from
   `./runner-contract.test-support.ts`.
3. `it.effect.prop` draws case 1 of 300 from `BadMsgCases` with seed 119120: the same draw as on main.
4. `world(makeProgram(() => null))` builds a new in-memory database, ledger, mailbox and ProcessManager. `w.runner()`
   boots the process and builds the runner. The law reads `view` once: `{ body: "", version: 0 }`.
5. For kind `untyped`, `freshBadMsg` sends `c.wrong` as the input, sees `refused` `bad_msg`, finds no row, patch, Cmd
   or receipt, reads the view (`{ body: "", version: 0 }`), finds it equal to `view`, and returns it.
6. Kinds `unknown` to `admit_missing` do the same, each with the view the step before returned: 7 view reads, not 14.
7. The person's own guard input is accepted, appended and run: `calls` is `["append", "cmd"]`, as today.
8. The case's scope closes the database. 300 cases end in about 4.5 s, not 5.5 s.

## Laws

No product code changes, so these laws hold the move and the one change, as in #2821's plan.

| Id  | Kind                                                   | Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | Generated inputs                       | Plant (what turns it red)                                                                                                                                                                                                                                                                                      |
| --- | ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| S1  | test, one-time, not committed                          | The 15 titles across today's two files on main equal the titles across the four new files, each once, all passing. Compare `--reporter=json` on main with the same on the branch: sorted `assertionResults[].fullName` lists equal, 15 entries, every `status` `passed`.                                                                                                                                                                                                                                                                                                                                            | No: two fixed lists.                   | Leave H out of the crash file: 14 titles, red. Put E in both replay and contract: 16, red.                                                                                                                                                                                                                     |
| S2  | review, by eye                                         | Every law body, plant comment and helper moves unchanged, and so do `opts`, N's options and K's options. `git diff -w --color-moved=dimmed-zebra origin/main` shows each as moved. The only changed lines are imports, `export` keywords, the merged `Tag`, the file heads, the support file's head, and C and D's `freshBadMsg` lines.                                                                                                                                                                                                                                                                             | No: a diff check.                      | Change `runs: 20` in N to `runs: 10` while moving it: the line shows as changed, red.                                                                                                                                                                                                                          |
| S3  | lint, `max-lines` (oxlint default 1,000)               | Every file stays under 1,000 lines (expected: support about 395, contract about 200, replay about 110, crash about 150, delivery about 255).                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | No: lint reads the files.              | Move every law into the support file instead (about 1,100 lines): `pnpm lint` red.                                                                                                                                                                                                                             |
| S4  | lint, `pnpm lint` (oxlint, `lint:dead`, `lint:layers`) | No unused import, and no export left without a reader, after the move.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | No.                                    | Keep `Body` in the contract file's import list after `BadMsgCases`, its last reader there, moved: oxlint's `no-unused-vars` red.                                                                                                                                                                               |
| S5  | test, the changed law                                  | C and D still compare each input's view with the view just before it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | C's and D's own generators, unchanged. | In C, pass the view read before the loop to every call instead of the threaded one, and plant a runner that folds the `person_only` input (below): C still goes red, at `person_only`. Then make `freshBadMsg` compare against `{ body: "", version: -1 }`: red at the first input, so the comparison is live. |
| S6  | test, plants rerun once                                | Each new file still reaches the code. One temporary edit in `next/packages/libfabrika/src/runtime/Runner.ts` per file, run once, seen red, undone. Contract: in `accept` (near line 3071), drop `(port.personOnly && input.envelope.by._tag !== "person")`: C red at `person_only`. Replay: in the saved-mail check (near line 1814), drop `\|\| port.personOnly`: E red (the saved guard mail folds). Crash: in the saved-letter step (near line 1705), name the reason `"step"`, not `"saved_letter"`: F and L red. Delivery: in `deliveries` (near line 786), add 1 to `s.policy.maxDeliveries`: M red at try 3. | The laws' own generators.              | Each edit named is the plant.                                                                                                                                                                                                                                                                                  |
| S7  | measure, for the PR body                               | Each of the four files takes under 15 s locally when all four run together (method below).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          | No: a time.                            | Put C and K in one file: over 15 s, red.                                                                                                                                                                                                                                                                       |

S1 is one-time, not committed: the loss it guards is a law that was in an old file and is in no new file. After the
merge there is nothing left to compare against, so the PR body keeps the two lists.

No `## Generators` section: no law draws new inputs. `RefusalCases`, `BadMsgCases`, `ReplayCases`, `Body` and
`text(4096)` keep their classes, unchanged.

## Measuring, before and after, for the PR body

From `next/apps/fabrika`, on the same box, nothing else running, three times each, median reported:

```sh
# Before: on origin/main (git stash or a second worktree).
nice -n 15 pnpm exec vitest run src/exam/runner-contract*.test.ts \
  --reporter=verbose --reporter=json --outputFile.json=<scratch>/before.json
# After: the same command on the branch, writing after.json.

# Per file, the way CI's fast-times table counts it (first test's start to last test's end, .github/ci/fast-times.ts):
jq -r '.testResults[] | "\(.name | split("/") | last)  \(((.endTime - .startTime)/100|round)/10) s  \(.assertionResults|length) laws"' <scratch>/before.json
# Per law: the verbose lines, or
jq -r '.testResults[].assertionResults[] | "\(.duration|round) ms  \(.fullName)"' <scratch>/after.json
```

Today's numbers from that command on this box: `runner-contract.test.ts` 24.3 s (10 laws), `runner-contract-replay.test.ts`
22.1 s (5 laws). The PR body shows a table: file, laws, before s, after s, and the ticket's CI medians (30.2 s and 30.7 s)
beside them. The `jq` per-law list doubles as S1's title list.

## Files

| File                                                          | Change                                                                                                                   | Product lines expected      |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | --------------------------- |
| `next/apps/fabrika/src/exam/runner-contract.test-support.ts`  | add the moved helpers (table above), merge `Tag`, new head                                                               | 0; +about 100, to about 395 |
| `next/apps/fabrika/src/exam/runner-contract.test.ts`          | keep A, B, C, D, G, J; move out E, F, H, I and the shared helpers; `freshBadMsg` reads the view once per input; new head | 0; to about 200             |
| `next/apps/fabrika/src/exam/runner-contract-replay.test.ts`   | keep K; take E; move out L, M, N, O, `openDoor`, `WebCryptoError`, the duplicate `replayRefuse` and `failedAs`; new head | 0; to about 110             |
| `next/apps/fabrika/src/exam/runner-contract-crash.test.ts`    | new: F, H, I, L, O                                                                                                       | 0; about 150                |
| `next/apps/fabrika/src/exam/runner-contract-delivery.test.ts` | new: M, N, `openDoor`, `WebCryptoError`, `terminalAnswer`                                                                | 0; about 255                |
| `.kalfa/quests/runner-contract-speed-PLAN.md`                 | this plan                                                                                                                | 0                           |

No `layer-rules.json`, `.oxlintrc.json` or vitest config change: all files stay in `next/apps/fabrika/src/exam`, and
no rule names these files (`rg runner-contract` finds them only in old plans, which are records and stay).

## Checks

From `next/apps/fabrika`: `pnpm format` (root), then the four files with the measuring command (S7, S1), the four
plants of S6 and the plant of S5 one at a time, then from the root `nice -n 15 pnpm exec turbo run test typecheck
--affected`, `pnpm lint` (it runs `lint:dead` and `lint:layers`, which a pull request's CI skips) and `pnpm check`.

## Size

About 1 agent hour, one pull request.

1. **`freshBadMsg` reads the view once per input** (C and D, about 10 lines). It lands alone and is measured alone, so
   the PR body can show what the repeated-work fix bought before the split.
2. **The split** (the helpers into the support file, E into the replay file, the two new files, the heads). It lands
   whole: half a split leaves a law in two files or in none.

## Words

No new domain words. "Law group" is a test word already used by #2755 and #2821. "Crash" names a test file only.

## What this plan cannot tell us

- The CI times. The after numbers are sums of per-law times from one local run, and runs here differ by up to 40%.
  CI's median was about 1.4 times this box's for both files, and its max about 1.5 times its median; those ratios came
  from 2 files and may not hold for 4. The ticket's done-when (a median under 30 s over 5 CI runs where the package's
  tests ran) is only known after landing.
- Whether CI runs the four files at once. CI gives each package test task 2 Vitest workers (`.github/ci/config.mjs`,
  `turbo_test_max_workers: 2`). With 2 workers the four files queue two by two: each file still meets the per-file bar,
  but `@kampus/fabrika`'s whole test task does not get faster, and it pays two more file imports (about 0.5 s each).
- How much of the world's 2.9 ms is layer building against ProcessManager boot. I did not split those two, since
  neither can be shared without sharing state.

## Findings

1. **The runner costs about 4 ms of CPU per accepted fresh letter, and about 21 transactions** (product,
   `next/packages/libfabrika`). In 100 scratch cases of 8 accepted fresh letters: 169 `BEGIN IMMEDIATE` per case, the
   recovery journal read and decoded (`SELECT r.value, g.generation FROM process_recovery r ...`) 6 times per letter,
   and `PRAGMA page_count` plus `PRAGMA page_size` 6 times per letter. https://github.com/kamp-us/tea-fabrika/pull/2796
   cut the resend path (ticket https://github.com/kamp-us/tea-fabrika/issues/2753); its plan's Findings 1 to 4 left the
   replay writes as a design call. This is the fresh path, which that plan did not count. It is the real cost under
   all 15 laws here. A follow-up ticket could profile `runner.msg`'s fresh path the way 2753 did the resend.
2. **The same helpers were written twice.** `replayRefuse` and `failedAs` are in both test files today, and `Tag` in
   three. This plan merges them into the support file, so it is fixed here, not a follow-up.
3. **The support file's head is out of date.** It says the split keeps "each file under about 60 s on a CI leg"; the
   bar is 30 s since https://github.com/kamp-us/tea-fabrika/pull/2801. Fixed here.

The PARTS same-seed issue (https://github.com/kamp-us/tea-fabrika/issues/2820) does not reach these files: none of their
laws uses `PARTS`, and each sets its own seed. Not touched.

## Open questions

None for the owner. Calls I made, each in the plan above: four files (85%), H and I go with the crash laws (85%),
`freshBadMsg` threads the view (90%), the name `crash` (80%).

Unresolved, for the lead:

- Finding 1: ticket the runner's fresh-path cost?
