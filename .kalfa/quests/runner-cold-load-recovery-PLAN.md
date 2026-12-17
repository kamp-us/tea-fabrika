# Plan: prove what a cold Runner load saves (ticket 3049)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3049. The PR says `Closes #3049`. Scope:
`next/packages/libfabrika` tests only, against main at `5cda6a40b52652f4653b5115863e9f1f87ade17d`, which includes [PR
3048](https://github.com/kamp-us/tea-fabrika/pull/3048). The production path already has both rules. Add two laws and
prove each can fail on its own. No PR is open for this branch.

```ts
// Test fixture sketch, not a new product contract.
type ColdLoad = {
  readonly hash: string; // The loader's answer, not the requested build.
  readonly accounting: Accounting;
};

// Same process, same saved rows, a newly built Runner for each measured open:
// loader returns "test" -> journal saves: 0; saved build: "test"
// loader returns "next" -> journal saves: 1; saved build: "next"
```

## How others do it

- [Elm's lazy view](https://guide.elm-lang.org/optimization/lazy.html) uses JavaScript `===` to skip work for the same
  input. Here the unchanged input to persistence is the supervisor's returned model, not a comparison the loader makes.
- [Erlang/OTP
  `gen_statem`](https://www.erlang.org/doc/apps/stdlib/gen_statem.html#keep_state_and_data-keep_state_and_data-actions)
  lets the state handler answer `keep_state_and_data`. The sender does not decide whether the event changes state. [ADR
  1811](../decisions/1811-program-processes-follow-otp.md) and [the T2958 plan](runner-swapped-idle-PLAN.md) lead to the
  same split here.
- The repo's [Durable Object pattern](../patterns/durable-objects-sleep.md) separates a wake's in-memory runner from its
  saved rows. Use a new scoped runner over the same in-memory SQLite, not a second call on a live runner. Effect and
  `@effect/vitest` are pinned to `4.1.3`, Vitest to `5.1.2`, and tea to `0.31.0` in `pnpm-lock.yaml`. The installed
  Effect layer and Vitest APIs already support `Layer.build`, `Effect.scoped`, and `it.effect`, as used by nearby laws.
  No package or machine API changes.

## What main already does

- `Runner.ts` (`ensure`, `ready`, `load`): a new runner reads the saved supervision state. When `live` is null it loads
  the requested build from the checkpoint, or from the process if there is no checkpoint. A loader that returns a `hash`
  can answer with a different build. The runner sends checked `swapped` and `limited` messages before init; it does not
  decide which update changes the journal.
- `internal/supervisor.ts` (`swapped`, `limited`): `swapped` returns the same model for the build already held; a
  different build moves it only for the idle journal's own process. An unchanged limit is also a no-op. `Runner.ts`
  (`send`) calls `recovery.save(next)` only when `next !== s`.
- `RecoveryStore.ts` (`save`) can do a save transaction without writing a row when the text and receipts are unchanged.
  An upsert count, generation difference, or equality of journal bytes alone would **not** catch a redundant call to
  `save`.
- `internal/supervisor.guards.laws.test.ts` T2958 L1 already checks model identity and the changed build.
  `RunnerRecovery.laws.test.ts` covers saved mail recovery and the explicit `runner.swap` path.
  `RunnerSupervision.integration.test.ts` reopens runners for recovery, but does not count no-op cold-load saves or read
  the saved build after a loader answers a different hash. `RunnerCheckpointReads.laws.test.ts` counts checkpoint reads,
  which are not recovery saves. Leave those laws unchanged. Put the cold-open scenarios in a separate section of that
  registered test file so the proof needs no change to the root layer rules.

## Fixture and one value traced

1. Reuse `RunnerWorld.test-support.ts`: the real runner, process manager, mailbox, ProcessStore and SQLite, with quiet
   stand-ins for the host. Use `world()` and `open([])` in an inner scope to seed the clean checkpoint and create the
   idle recovery row. Close that runner's scope. The world and its databases stay in the enclosing `it.effect` scope.
   Use the fixture's existing build `test` as build A and `next` as build B. Check the persisted start state is idle on
   the same `PID`, on A, before measuring. The checkpoint is at cursor zero, with no pending turn, mail, commands or
   upgrades. Do not restart the managed process, call `swap`, or rewrite the saved build.
2. Split the current runner construction from `open(placed)` into a `cold` helper. The existing `open` still seeds and
   opens as before; `cold` builds a fresh Layer without seeding or calling `open`. For the measured load, use
   `ProgramRunner.withLoader` with the same stand-in execution/declaration plus the explicit returned `hash`. This
   follows the worker loader boundary without a Worker. Check the loader was asked for A on the measured call. Keep the
   declaration and delivery limit unchanged, and leave the test clock still so `ensure` cannot move `healthyAt`. Supply
   the accounting only on the measured runner, so the initial creation save is outside the count.
3. Count calls to `Accounting.change` with operation `journal`, **including calls with zero charged writes**. Follow the
   no-op account fixture in `ProcessStore.laws.test.ts`: let `protect` run the real transaction, keep the services and
   SQLite real, and record the `writes` argument once per `journal` call. `RecoveryStore.save` calls `change("journal",
   ...)` even for a byte-identical save, and `RepliesSql` charges `reply`, not `journal`. This is an existing test seam,
   not a new hook or a mock of `send`.
4. On the new runner, call `open` with a valid client. The open succeeds with the fixture's empty counter view. For B,
   the checkpoint still asks for A, the loader answers B, and `swapped` advances the idle journal for that PID; the
   counter records `[1]`. Close the measured runner and read the journal from SQLite with `recoveryStore(..., { schema:
   Supervision }).load` (expose that existing fixture read, not runner memory). The persisted top-level `build` is B and
   the journal is still idle for the same PID. For A, the counter records `[]` and the persisted build stays A.

## Laws

| Law                                                                                                                                                                                               | Kind and inputs                                               | Plant, applied on its own                                                                                                                                                                                                                                                                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| T3049 L1: a cold open whose loader returns the saved build records zero recovery saves. `open` succeeds, the `journal` charge list is `[]`, and the saved build stays A.                          | Test; (a). This is runtime behavior, not a lint or type rule. | **P1:** In `Runner.ts` `send`, replace `if (next !== s)` with `if (true)`. L1 fails at the charge list: it contains zero-write saves rather than being empty. Both `swapped` and `limited` are no-ops, as is `healthy` from `ensure`; do not assert the count under the plant. No SQL row need change. |
| T3049 L2: a cold open whose loader returns a different build saves it to the same idle journal exactly once. After a successful `open`, check the reloaded build first, then check charges `[1]`. | Test; (b).                                                    | **P2:** In `Runner.ts` `load`, remove only the creation and send of `swapped`; leave the loader, `process.build` assignment, and `limited` in place. L2 fails at the storage read (A instead of B), while L1 still passes.                                                                             |

## Generators

Both cases run every time. The relevant classes are equality and inequality of two valid nonempty build names;
generating more spellings would not exercise another guard. Use separate named `it.effect` cases in fresh worlds. Both
pass the earlier checks: saved recovery exists, the journal is idle on the runner's own PID, the checkpoint is valid and
clean, and the program initializes without throwing. The no-checkpoint branch shares the same send before init; missing
journals, busy journals and limits that change are not new test classes for this ticket.

- **(a)** Persist A and return A, so the own-process idle update reaches the equal-build check. P1 exposes an extra save
  even though the persisted journal is unchanged.
- **(b)** Persist A and return B while keeping the process and policy fixed, so the update passes the build inequality
  check. P2 leaves persisted A behind even though the runner opened on B.

## Independent red and final green

Run the new file with `nice -n 15 pnpm exec vitest run
next/packages/libfabrika/src/runtime/RunnerCheckpointReads.laws.test.ts`. First run it against untouched production and
record the scenarios green. Apply P1 temporarily and run the file with `-t 'T3049 L1'`; record the expected assertion
failure, not a compile or setup failure. Undo P1 and re-run L1 green. Apply P2 alone and run the whole file; record L1
green and L2 red at the persisted-build assertion. Undo P2 and run both green. Do not stage or commit either plant.
Check `git diff --exit-code -- layer-rules.json next/packages/libfabrika/src/runtime/Runner.ts
next/packages/libfabrika/src/runtime/RecoveryStore.ts next/packages/libfabrika/src/runtime/internal/supervisor.ts` and
verify only test paths (plus this plan) changed.

On restored code, format the changed paths, run `pnpm lint`, and run `RunnerCheckpointReads.laws.test.ts` plus the
neighboring `RunnerRecovery.laws.test.ts`, `RunnerResend.laws.test.ts`,
`RunnerFreshLetter.laws.test.ts`, and `internal/supervisor.guards.laws.test.ts` by path. Run `nice -n 15 pnpm exec turbo
run test typecheck --filter=@kampus/libfabrika` for the owning package; its `test` script excludes host integration and
visual tests. No law needs real signals, `launchctl`, Electron, a child process, or a cloud host. Do not run tests that
use those hosts for this proof.

## Files

| File                                                                      | Change                                                                                                                                                             | Product lines expected           |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------- |
| `next/packages/libfabrika/src/runtime/RunnerCheckpointReads.laws.test.ts` | Add two scenarios and the journal charge observer using `Accounting` in a separate section. Leave the checkpoint read law unchanged.                               | 0 (about 55 to 75 test lines)    |
| `next/packages/libfabrika/src/runtime/RunnerWorld.test-support.ts`        | Share fresh runner construction with `open`, accept the measured loader answer and account, expose a decoded recovery read. No change to existing fixture callers. | 0 (about 20 to 35 support lines) |

## Size

1. One proof-only slice: two test files, about 75 to 110 lines and one agent hour. It lands
   whole after the independent red runs and final green. If unmodified production fails a law after its setup checks
   pass, report the exact discrepancy before widening this slice.

## Calls and open questions

- Proof only, 98%: the current identity check, load send and reducer already implement the ticket. Counting at
  `Accounting.change` rather than counting row writes, 98%: the storage code shows why no-op saves are invisible at the
  row boundary. Reuse the Runner world, 95%: it already separates the test's SQLite lifetime from the runner and has a
  clean checkpoint fixture.
- No owner decision is needed. Nothing here is a setting, a protocol or schema change, or a new domain word. No glossary
  change.
- This plan cannot show actual eviction timing, or show either red until the laws are implemented. It proves the
  Runner-to-store path on stand-ins, not host loading policy.

## Findings

No out-of-scope defect found. The review gap from PR 3048 is the work of this ticket, not a reason to change the
supervisor or the recovery store.
