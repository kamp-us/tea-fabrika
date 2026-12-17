# Plan: literal reasons for new supervisor actions (#3012)

[Ticket and comments](https://github.com/kamp-us/tea-fabrika/issues/3012). `next/`, `@kampus/libfabrika`, base
`2a8b7c49d` on `umut/3012-process-reasons`. No PR yet. [#2957](https://github.com/kamp-us/tea-fabrika/issues/2957)
landed in [#2973](https://github.com/kamp-us/tea-fabrika/pull/2973). [#3014](https://github.com/kamp-us/tea-fabrika/pull/3014)
is related, merged, test-only work, not a duplicate. The gateway store belongs to #2969 and stays untouched.

```ts
// Sketch: choose a word when deciding new work, but copy text when replaying old work.
const CrashPhase = ExitReason.cases.crashed.fields.phase;
const RESTART = "restart";
const RestartReason = Schema.Literals([RESTART, ...CrashPhase.literals]);
const StartAgain = Start.cases.again.mapFields((fields) => ({ ...fields, reason: RestartReason }));
const NewDown = DownRecord.mapFields((fields) => ({ ...fields, reason: CrashPhase }));
// Journal, ProcessEvent, State, and the manager's existing input codecs still read Text.
```

## The answer

- Narrow the supervisor's **fresh decisions** in product schema: `restart`, `step`, `saved_letter`, or `interrupted`
  for `again`; just the crash phases for a new `down`. Export `RESTART` from `runtime/internal/supervisor.ts`.
- Keep **ledger reads, existing call behavior and pending work** lossless. Do not reject, trim, map to a default,
  or skip old bounded text. Do not add a new RPC or a migration. A saved action continuing after restart is not a
  fresh decision.
- This is the safe slice, not the full closure of #3012: the public `Start.cases.again` and manager `down` contract
  still accept bounded text, as their current callers and pending work use that contract. Do not use `Closes #3012`
  for the safe slice alone. The remaining choice is below.

## How others do it

- [Elm's JSON guide](https://guide.elm-lang.org/effects/json.html) puts a decoder at the boundary and models the
  values the program works with separately. Here the old decoder still describes the data on disk; the constructor
  for a fresh decision describes what the supervisor can choose. No second state machine or custom decoder.
- [Erlang/OTP supervisor principles](https://www.erlang.org/doc/system/sup_princ.html#restart-strategy) distinguish
  normal from abnormal exits and bound restart intensity. Follow the exit and the supervisor's decision, as in
  [1811](../decisions/1811-program-processes-follow-otp.md); do not borrow OTP's atoms as new words here.
- tea's [installed migration guide](../../node_modules/@demlik/tea/docs/how-to/migrate-a-saved-state.md) keeps old
  saves loadable when a model changes. We do not change the saved shape, so no version bump or `schemaMigrate`.
  Its slot for pending work stays the one the runner already resumes. [0009](../decisions/0009-ledger-is-the-storage.md)
  also rules out rewriting ledger events. Keep the tagged checks from #2957, per
  [the tagged-value pattern](../patterns/effect-tagged-value-is-matched.md).
- `pnpm-lock.yaml` and the installed package resolve Effect 4.1.3 and `@demlik/tea` 0.31.0 for libfabrika. Read both
  installed `AGENTS.md` files and Effect's `src/Schema.ts` (`Struct.mapFields`, `Literals` and `.literals`). A Node
  26.13.0 probe confirmed that mapping a tagged case's fields keeps its constructor tag, rejects a nonword in the
  strict constructor, and that JSON encoding and decoding the original bounded schema keeps spaced text unchanged.
  `Chaos.ts` already uses `mapFields`; `ExitReason.ts` already declares the three literals. No extra dependency,
  helper package, library change, or setting: vocabulary is part of the protocol, not a policy knob.

## Calls and shape

1. **One source for the words (95%).** In `processes/Process.ts`, next to the existing `Start` surface, define
   internal `RESTART`, `RestartReason` and `StartAgain` as in the sketch. `StartAgain` reuses every `Start` field
   and check except `reason`. Read the crash schema from `ExitReason`, not a new list. Re-export `RESTART` from
   `supervisor.ts` so the process layer never imports runtime. In `RestartReason.test-support.ts`, keep the
   existing helpers and exported types, but derive `RestartReason`, `RestartRequest` and `CrashWord` from the
   product schemas and use `RESTART` for the manual word. Keep the independent S10/S11 test oracles as written.
2. **Only fresh decisions use the strict constructors (95%).** In `supervisor.ts`, annotate `again`'s reason
   as `typeof RestartReason.Type` and construct with `StartAgain`; use `RESTART` at both manual paths. Annotate
   `crashReason` with the crash phase type, and construct the new `writing_down` payload with `NewDown` using the
   existing `DownRecord` fields and order. Export `NewDown` only from this internal module for its schema law.
   `due` is the continuation of a saved `waiting_recovery`, so construct
   its `again` with `Start.cases.again.make`, copying the saved `reason` exactly. Keep the same ID formula, build,
   sequence, deadline, origin and `from`. Add one comment there explaining why it cannot use the strict constructor.
   No separate legacy tag, cast, normalization or test-only bypass. Genuine new delayed work gets its word from
   `NewDown`; the `due` transition copies that word, not a new choice.
3. **Keep old calls and their identity (100% for the safe slice).** `ProcessTable.start` checks the name and broad
   `Start` before `saved(id)`. Keep that order and `Equal.equals(saved.request, request)`, `from.for`, `from.parent`
   and owner checks. An exact old input retry still answers with its saved process and rev and adds nothing; a
   different bounded reason under that ID, even a canonical replacement, still gets `id_reused` before any new
   placement. A malformed request still fails at the original check, not at lookup. A previously accepted bounded
   input with a fresh ID stays accepted at the compatibility contract, including a pending action that never wrote.
   `down` still uses the existing Text check, owner/ended rules and append identity `id("down", process, policy)`.
   This preserves behavior; it does not decide how or when to retire it.

## Readers and writers at the base

Paths below are relative to `next/packages/libfabrika/src/`.

| Surface                                                                                              | How the reason passes through                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Plan                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `processes/ExitReason.ts`; `runtime/internal/exitReason.ts`; `runtime/internal/supervisor.ts`        | Exit phase is already a literal. `crashWord` maps fresh/saved to `step`/`saved_letter`; `crashReason` adds `interrupted`. `exit_written` chooses a manual restart, a scheduled crash restart, or `writing_down`; `restart_requested` also starts a stopped process directly. `down_written` transfers the record; `due` forwards its saved reason.                                                                                                                                                                                                                                                                       | Narrow words at fresh construction only. Structured exit reason and capital `DOWN` monitor letters are different fields and unchanged.                                             |
| `runtime/RecoveryStore.ts`, `runtime/internal/recovery.ts`, `runtime/Runner.ts`                      | `send` saves `Supervision` before installing it. `RecoveryStore` encodes the journal fields to `process_recovery.value`, and on load decodes them and checks the full `Supervision` with its receipts. Shape-only `JournalState` and `Work` readers classify the journal tag for accounting. `ensure` loads, may adopt a newer life where it already would, then calls `continueRecovery`; `writing_down` sends `recovery` to `p.down`, `waiting_start` sends `request` to `p.start`, `waiting_recovery` waits for its due alarm. The fault seams after append and before completion can send the exact operation again. | Keep `Supervision.v = 2`, `Journal.waiting_start` on broad `Start.cases.again` and both recovery cases on broad `DownRecord`. Keep executor, store and tag-only readers unchanged. |
| `processes/ProcessManager.ts` and `processes/Process.ts`                                             | Manager is the brain-side writer. `start` appends `started` and `restarted` in one turn and copies `request.reason`; `down` appends `policy.reason` as passed. Table decisions centralize runtime checks. `ProcessCalls` and `remoteProcessManager` transport the calls. `ChildrenLedger` produces `first` only and reads the saved identity.                                                                                                                                                                                                                                                                            | Same append payload/keys, same two checks during start, same validation and retries.                                                                                               |
| `cloudflare/control.ts`, `cloudflare/runtime.ts`, `cloudflare/bindings.ts`, `cloudflare/platform.ts` | Project control `start` decodes `Start`; Project `place` decodes it again for Project/Process RPC and sends it to the manager. `dev_starts` JSON is stored/read only on `first`; no historical restart reason in that table. `processDown` forwards to the manager. `processStatus` and `processResolve` carry `State`, not a new input reason.                                                                                                                                                                                                                                                                          | No edit. In-place narrowing would change the door or the resumed RPC as well as local calls.                                                                                       |
| `processes/internal/processTable.ts` and `processes/Process.ts`                                      | Trusted events decode `ProcessEvent`; `restarted` reconstructs broad `Life.request` from the started row and its restart fact, records `arrivedAt` once; `down` sets broad `State.down`, retains the prior structured exit. Read from zero and fold forward use the same reducer. `life`/`saved` carry exact request text; `status`/`whereis`/`resolve` expose exact down state. `info`/restart counts, quotas, mail and monitor lookup consume the fold but do not interpret the text.                                                                                                                                  | Keep broad decode (including `Text` bounds), model, writer checks and fold. Do not use `StartAgain` in replay.                                                                     |
| `processes/ProcessHistoryLedger.ts`, `runtime/Chaos.ts`, `runtime/Client.ts` and the follow client   | History validates `restarted` both on the page and in projection; returns restart facts with ref/rev/time/name/predecessor/successor, not `reason`. `Chaos.restarts` decodes the same event body and filters stream/name mismatches; it would silently lose valid entries if its schema narrowed. Client follow projects identity from `started`/`restarted`/`exited`, not reason, and ignores `down`. Raw ledger reads still carry the original text. `Process.ts` admission and `Runner.ts` lifecycle classification use event tags, not these reasons.                                                                | Keep all readers and public output shapes. Test projection survival rather than adding a reason to history.                                                                        |

**Journal provenance.** At this base, all product makers of these three journal states are the transitions above;
`RecoveryStore` saves the returned shape, not an external policy word. Git shows the same crash mapping in
`287891451` and earlier `058e8363b`/`e4177257c` (then `why`). `13dac26aa` (#926) introduced the v2 saved tea machine;
its `exit_written` and manual request paths already use exactly these words. The trace through base found no shipped
v2 supervisor transition that originates noncanonical text. This is stronger than the claim that the decoder accepts
only those words, which is false. For example the existing T337 test in `runtime/RunnerSupervision.integration.test.ts`
saves `writing_down` with generated text and resumes it through the real manager. Preserve the accepted shape and its
execution even if a fixture, older caller or external producer put that shape on disk. Do not infer new vocabulary
from such a row. Process event writers outside the supervisor can be called with bounded text today, so the production
journal history is not proof that all event rows are canonical.

## One value traced

A fresh letter fails, budget exhausted. `crashReason` returns `step`; `NewDown` makes the record with the old field
order; `send` saves `writing_down`; the runner appends `down` with `step`. If it stops after append, the saved
record supplies the same policy and append ID on reopen. `down_written` transfers it into `waiting_recovery`. A due
alarm makes `again` with the same `step`, then the manager copies it to `restarted`. Replay counts one restart and
reconstructs that exact request. If a previously accepted `waiting_recovery` instead contained `" Other / é "`, the
same resume path keeps every character, even if its `restarted` write has not happened yet. Once saved, a second
start under the same ID and exact reason answers the original rev; changing only the word does not.

## Generators

Use the local fast-check and `@effect/vitest` conventions, seed `119120`; keep existing tapes, seeds, runs and
examples. For law branches with small finite domains, enumerate them inside each generated case so all are reached.
Set up valid name, owner, pid, `from`, count, deadline, predecessor, journal origin and stream before varying reason.

- (a) All four restart words, all three crash phases for down; fresh/saved/interrupted failures run both within
  budget and at the brake through due. Manual restart covers live and already ended. Vary valid times/builds with
  existing supervisor fixtures; use explicit words in the oracle, not the schema under test.
- (b) Previously valid nonwords of length 1 through 256. Use generated bounded text filtered to exclude canonical
  words, with fixed examples at 1 and 256 UTF-16 units and with leading/trailing spaces and non-ASCII. Also use
  `restart` as an old down reason. (c) Invalid reason only: empty, 257 units, missing and non-string; otherwise
  valid payload, truthful writer and current-life setup. Use fixed examples for these distinct shapes plus generated
  over-cap values from `ProcessTextCaps`. Do not pass an invalid earlier field that masks the reason check.
- (d) A saved restart ID: exact request, changed reason only (nonword or canonical), changed `from.for` or `parent`
  only, different owner, and invalid reason with the same saved ID. Use (b) and a legal successor to reach lookup;
  include canonical retry as the existing control. (e) Valid journal before append and after lost answer, for
  `waiting_start` and `writing_down`; also `waiting_recovery` right before and at `until`. Include each applicable
  (a)/(b) class, exact and mismatched reason retry, scheduled and manual timing where legal. Use synthetic rows in
  the existing SQLite and alarm stand-in, not a real process.

## Laws

| Law and source                                                                            | Kind and inputs                                  | Holds                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Plant in product code that turns it red                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------- | ------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R1, `runtime/internal/supervisor.laws.test.ts` and `processes/RestartReason.laws.test.ts` | type and test, (a), (b), (c)                     | Fresh restart and brake constructors admit exactly the stated words; `restart` is refused for fresh down. `again` and the new down record cannot take arbitrary strings at construction; direct schema decode (unknown input) rejects the same wrong words. Assert exact pending word for both manual routes, three crash routes, and after brake/due.                                                                                                                                                                                                                                                                                                    | Widen either strict schema to `Text`; the nonword in (b) is now accepted and the refusal assertion fails. Plant a nonword at either fresh product call, `tsc` must fail at the call without `satisfies`. Map saved failure to `step`; exact oracle differs for (a). Remove `interrupted` or admit `RESTART` to new down; the corresponding member cases fail. |
| R2, `processes/ProcessLifecycle.integration.test.ts`                                      | test, (a), (b), (c)                              | Keep the existing full-state law's arbitrary bounded down text generator, reopen checks and missing/foreign refusals. Count canonical coverage already held by R1 and the runner laws; add fixed canonical examples to the existing lifecycle assertions only for gaps. Seed any additional legacy brain rows through the raw writer or the broad manager contract, not a strict constructor or cast. From zero and across a memoized fold, assert exact request/state (`life`, `saved`, manager `status`/`resolve`), retained exit and restart counts across reopen. Assert invalid trusted rows keep failing; keep P33's existing foreign writer tests. | Narrow saved `State.down`, `ProcessEvent` or recovered request; (b) can no longer reopen. Trim in reducer, skip unknown row, or count twice on incremental fold; equality/count diverges. Widen reason from bounded Text to String; (c) accepts empty/over-cap.                                                                                               |
| R3, `processes/ProcessLifecycle.integration.test.ts`                                      | test, (b), (c), (d)                              | Exact old request retry returns identical process and rev with no new row or pid; reason-only change fails `id_reused`, malformed before lookup takes existing `bad_text`, from/owner still held. Compare ledger entries before/after; do not just check successful exit. An old pending down retried with the same original policy also preserves its row and ID (R5).                                                                                                                                                                                                                                                                                   | Validate with `StartAgain` before lookup; exact (b) retry fails. Ignore reason or `from` in the comparison; changed (d) retry succeeds. Move schema validation after lookup; malformed (c)/(d) gets the wrong refusal.                                                                                                                                        |
| R4, new `runtime/ProcessHistoryLedger.integration.test.ts`                                | test, (a), (b), (c)                              | Use `storage`, `manager` and `events` from `processes/Process.test-support.ts` with the real history layer. Check one same-stream history containing canonical and legacy restart reasons: compare every projected ref/rev/time/name/after/pid to the ledger, check the exact raw text, and pass the same entries to `Chaos.restarts`. For malformed reasons, replace only the reason in the temp SQLite row's JSON body, following the fixture technique in `node/Nemesis.laws.integration.test.ts`; history still reports `BadRow` and Chaos excludes that row. Reuse existing wrong-stream and paging coverage; do not re-run those cases inside R4.   | Use strict decoded reason at either history decode site or in `Chaos.RestartBody`; (b) is rejected or disappears. Ignore invalid reason in history; (c) no longer returns `BadRow`.                                                                                                                                                                           |
| R5, `runtime/RunnerSupervision.integration.test.ts`                                       | test, (a), (b), (e); keep T337 and existing cuts | Keep T337's generated policies, identity-by-field assertions and lost-`down`-answer reopen checks. Reuse that path for `writing_down` and add exact body/ID and `RecoveryStore` round-trip assertions where missing. Add focused pending `waiting_start` and `waiting_recovery` cases for legacy text using the same world and cut seams: check exact saved journal after reopen, one fact after commit/lost answer, and no change before due with exact text copied at due. Reuse existing real-supervisor canonical cuts rather than rerunning a canonical matrix.                                                                                      | Narrow `Journal` or `DownRecord`; round-trip fails (b). Switch `due` to `StartAgain`, replace reason with the origin phase, or normalize in Runner; (e) cannot resume, gets a different ID/body, or repeats the write. Change ordering of down policy keys in construction; compare exact append ID against its pre-change shape.                             |

R2 through R5 pin compatibility first and must pass on base; R1 adds the strict schema contract that base does not
hold. Record the baseline and each mutation's failure, separately, in the build evidence, then remove each mutation
before the next. Mutate product code, never the oracle; leave no mutation staged. Check type plants with
`pnpm exec turbo run typecheck --filter=@kampus/libfabrika`; run the named source tests by path with
`nice -n 15 pnpm exec vitest run <paths>`. For the baseline/upgrade comparison,
use the same generated inputs and a temp SQLite store; the expected IDs/body come from raw entries and the existing
key formula, not a second call to the new constructor. No new lint rule: the schema/type owns the vocabulary, tests own
behavior. No host-only law: the SQLite store, fault seams, and test clock/alarm cover all code touched. Never run a
check that sends live signals, calls `launchctl`, or starts Electron. Leave such suites to CI if needed. Use Node
26.13.0; format and lint, run the named safe checks, and report any host-only or whole-repo check not run.

## Files

| File under `next/packages/libfabrika/src/`                                         | Change                                                                                                                   | Product lines expected |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------: |
| `processes/Process.ts`                                                             | `RESTART`, shared restart literal schema, strict `StartAgain` constructor beside the existing broad schema               |                   8–14 |
| `runtime/internal/supervisor.ts`                                                   | type and use the fresh constructors, export `RESTART`, explicitly copy the continued due request                         |                  15–25 |
| `processes/RestartReason.test-support.ts`                                          | derive existing stand-in types and manual word from product                                                              |                      0 |
| `processes/RestartReason.laws.test.ts`, `runtime/internal/supervisor.laws.test.ts` | R1, strict schema and producer choices; keep existing supervisor walks                                                   |                      0 |
| `processes/ProcessLifecycle.integration.test.ts`                                   | R2 and R3 add cases/assertions; keep generated arbitrary down text and existing refusal/identity assertions              |                      0 |
| `runtime/ProcessHistoryLedger.integration.test.ts` (new)                           | R4 using the existing process ledger harness and same-layer Chaos; no upward import from `processes/`                    |                      0 |
| `runtime/RunnerSupervision.integration.test.ts`                                    | R5 extends existing world/cut seams; keep T337 and add only missing round-trip, exact body/ID or pending-case assertions |                      0 |

No new glossary word (`reason`, `restart`, `down`, `phase` are already used). No glossary or new `_Avoid_` entry.

## Size

1. **Compatibility laws:** 3 files, timebox to 1–2 agent hours. Base and build agree on raw rows, replay, answer
   identity and journal resume. Start with current assertions and fixtures; add only missing reason cases and
   assertions, not new scaffolding or a cross-product of runner paths. Keep the arbitrary-text tests in
   `ProcessLifecycle`, `ProcessWindow`, `ProcessTextCaps`, `processTable.laws`, `runtime/internal/recovery` and T337;
   they pin the compatibility lane.
2. **Fresh action schemas and laws:** about 25–40 product lines and 60–100 test lines, 5 files, 1–2 agent hours.
   R1 and mutation checks prove strict creation, and all compatibility and existing follow/supervisor laws stay green.
   Review both slices together; neither changes the public contract or the log format.

## Open questions

None for the safe slice. To finish the full public narrowing in #3012, the owner must choose what happens at the
existing public `Start.again` / `ProcessManager.down` / Project-control boundaries for noncanonical input, not just
what the saved event decoder accepts. Keep accepting it through a named compatibility path (which needs a separate
contract for exact committed retries and still-pending operations across the Project boundary), or authorize a
breaking refusal and specify how outstanding operations finish. Rejecting every old input before saved-ID lookup,
allowing only exact committed retries, and continuing pending writes are three different behaviors. Do not decide
among them in this PR, and do not change that boundary to make the ticket look closed.

## What this plan cannot tell

History proves what traced producers wrote, not what every database contains. The plan includes synthetic old rows
and pending cases to prove behavior without access to any real store. The Effect shape probe ran; the new laws and
mutations are build work, not claimed as run.

## Findings

- A follow stand-in can put `down` on a live pid (`client/WindowMachineFollow.test-support.ts`, `brainStep`'s
  `live ?? lastLife(...)`); it was already recorded in the [#3014 plan](./standin-restart-reasons-PLAN.md). The real
  supervisor writes `down` after exit; the follow reader ignores it. Do not change the test model in this slice.
