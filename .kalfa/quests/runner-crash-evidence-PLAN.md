# Plan: measure what the Runner keeps when a crash save fails (#2994)

[Ticket and comment](https://github.com/kamp-us/tea-fabrika/issues/2994). Scope: `next/`, `@kampus/libfabrika`.
Read at `6bf477c35` (`origin/main`). This is evidence for a design question, not an incident or a fix. The evidence does
not close #2994. No change to Runner, recovery, retry or restart policy.

```ts
// Sketch: cross exactly these cases, with a fresh world for each row.
type Phase = "init" | "step";
type RetryOn = "same" | "rebuilt";
type Cut = "failed_write" | "after_observation";
type Case = readonly [Phase, RetryOn, Cut];
```

## How others do it

- [Elm Architecture](https://guide.elm-lang.org/architecture/) steps a model with a message. Its update does not
  decide what was persisted: here the tea supervisor computes the next model, then the host makes the save. Read
  the saved model rather than treating a proposed transition or a caller error as proof of a commit. Tea's installed
  `node_modules/@demlik/tea/docs/explanation/durability-model.md` makes that distinction: restoration starts from the
  last successful write, and a saved phase and request identity let a new host resume owed work. No new tea machine
  or persistence wrapper.
- [Erlang/OTP supervisor principles](https://www.erlang.org/doc/system/sup_princ.html#maximum-restart-intensity)
  separate exit from restart and bound restart intensity with restarts in a time window. They do not decide what
  this Runner should infer from an open journal attempt after a failed store write. Repo decisions
  [0007](../decisions/0007-otp-supervision-per-program.md) and [0065](../decisions/0065-program-processes-follow-otp.md)
  set the isolation and OTP model, not the failed-write classification. A rebuilt Runner object is not itself a
  successor process. Our [sleep pattern](../patterns/durable-objects-sleep.md) explains what is lost on rebuild.
- Use `it.effect` and `TestClock.setTime` as in the [Effect test pattern](../patterns/effect-tests-run-in-it-effect.md)
  and `runtime/RecoveryJournalTest.ts`. `pnpm-lock.yaml` and the package installs agree: Effect 4.1.3 (patched),
  `@effect/vitest` 4.1.3, tea 0.31.0. Checked the installed Effect and tea `AGENTS.md`, Effect `TestClock.ts` and
  `@effect/vitest/src/index.ts`. Use the existing schema decoders and union guards, with no new dependency or setting.

## What main says today

Paths below are relative to `next/packages/libfabrika/src/`.

- [#2952](https://github.com/kamp-us/tea-fabrika/issues/2952) reproduced a stuck init attempt. Merged
  [#2991](https://github.com/kamp-us/tea-fabrika/pull/2991) uses `abandon` before init, as before a step, and its
  final law distinguishes a recorded second throw from a cleared journal. The merged step law
  [#3024](https://github.com/kamp-us/tea-fabrika/pull/3024) covers a second delivery with a **different** identity.
  Neither result answers what happened to the **first** throw across an exact retry and a rebuild.
- In `runtime/Runner.ts`, `send` only installs the next `Supervision` after `recovery.save`. `observed` then calls
  the existing `after_observation` fault seam, before clearing activity and continuing recovery. `booted` opens
  `<pid>/init` only after init throws (`phase: "saved"`); the selected step is a fresh admitted update, not a fresh
  check or a saved fold. Both initial call failures may surface as `ProgramDown` whether the write failed or the
  observation is already durable. The caller error alone is not evidence of storage state.
- On the same Runner, `ensure` has already set `woke`; `booted` or `step` can clear open work via `abandon`.
  A rebuilt Runner loads the same storage and `ensure` resumes pending recovery before checking for an open attempt.
  An open saved attempt wins over the activity marker. `internal/supervisor.ts` reuses its sequence and time when
  it makes an `interrupted` observation; this does not charge the fresh letter's receipt as `threw` does.
- Keep distinct `Supervision.crashes` (the streak used for backoff, reset by health), ordered `observations`,
  receipt `tries`/`errors` (delivery accounting) and `restarts` (restart intensity history). In
  `processes/internal/processTable.ts`, the latter is projected from committed `restarted` entries, not `exited`
  entries or failed SQL statements. Read `ProcessManager.status` as well as the journal's own copy of `restarts`.

## The shape

**Call (95%):** use eight fixed rows, one fault per row, in an executable Vitest probe in a scratch copy of the
pinned checkout. Keep the probe and its output together for review, not in the draft branch or CI. Reuse the real
in-memory `memoryWorld()` from `runtime/RunnerSupervision.test-support.ts`, including its manager, ledger, Alarm
recorder, `crashAdd` and one-shot `cut`/`hits`. `RunnerStuck.test-support.ts` has the right SQL interception pattern,
but its `storage()` opens temp files. Borrow the interception pattern, not that world. Extend only the scratch
fixture: add a one-shot init throw as for `crashAdd`, and let the memory fixture wrap only the recovery `Sql`
(identity by default). No production seam, manual restart, real service, OS process, signal, Electron, launchctl,
network, file-backed DB or user data. The fixture policy stays the existing test policy, not a setting or proposed
threshold. No host-only law is needed.

1. Set a positive fixed time with `TestClock` before boot. Use one scoped `:memory:` world per row. Boot only the
   synthetic registered name with fixed pid/build. For init use `open(client)` with the same valid client string on
   retry. For step first `open` successfully, then construct one `Incoming` with `w.input(...)` and retain it for
   every `msg` in that row. Keep the envelope input ID/parent, delivery ID, writer, body, `arrivedAt`, `sentAt`,
   `seen` and span unchanged. `w.input` can mint a different parent if called again; the receipt digest alone cannot
   prove equality of the full delivery (`Runner.ts:465`). Make the program throw just once at the selected callback;
   subsequent init/updates return normally. Record callback entries and when the fixture actually threw.
2. Both cuts reach a saved `stepping` attempt, then a candidate `writing_exit` with crash origin. For
   `failed_write`, intercept the `INSERT INTO process_recovery` in the existing transaction: decode with
   `Schema.fromJsonString(Schema.Struct(Supervision.fields))`, as `RecoveryStore` does for the row, and match
   `Journal` and crash origin via schema guards. Fail only the first candidate for the armed process/letter/build
   and the saved attempt's seq; use the typed candidate to record the one rejected write. Forward every other SQL
   operation, including the transaction wrapper. Do not decode a raw row with the whole `Supervision` check: the
   current store keeps receipts in separate rows. A fresh update's initial admitted receipt must already be saved;
   the failed observation transaction must roll back its changed receipt as well as the journal. For
   `after_observation`, allow the write and trip the existing typed `LedgerError` fault once, before exit work.
3. Capture a baseline before the throw, the post-cut state before any more Runner calls, the immediate retry at the
   same clock time, and the settled state. Reuse the first Runner context in `same`; in `rebuilt`, close its scope
   and build a fresh `w.layer()` in another scope over the same three databases and fixed ID allocator. Neither boot
   again nor carry the old Runner's `woke`, `live` or supervision cache. The first call on the chosen Runner is the
   same `open` or exact `msg`, not a read that itself calls `ensure`. If it must wait, read the scheduled alarm,
   advance `TestClock` to it and invoke `due(at)` explicitly, then retry the same call. Capture each call and its
   answer. No sleep or unbounded recovery loop; allow the one scheduled backoff in this fixture, and report rather
   than hide an unexpected wait. In step rows, after acceptance send the identical `Incoming` once more to check
   that it answers the original placement, not merely an equal model.
4. Read durable state through `recoveryStore(..., { schema: Supervision, ... }).load` over the unwrapped `stateSql`,
   not from the attempted write recorder. Use `events(NAME)` and the `read` helper for the name's inbox from
   `processes/Process.test-support.ts`, and `ProcessManager.status(NAME)`. Decode `valueFor(entry)` with the existing
   `ProcessEvent` cases before projecting fields; read the step's `placedByAny` and final view too. Collect ledger evidence without
   touching Runner until the designated retry. Render the typed per-case values as Vitest output in matrix order.
   Check that the projection repeats on a second invocation. Record the stable rows, base SHA, command and any
   mismatch in the draft alongside the probe's review input. Keep original journal/ledger order within each row.
   No golden files, permanent output format or snapshots of unresolved behavior.

Typed record sketch (derive the rows from the schemas; don't duplicate their shapes):

```ts
// A projection sampled at each boundary, not the Runner's mutable state.
type Sample = Pick<Supervision, "journal" | "seq" | "build" | "observations" | "receipts" | "crashes" | "restarts">;
type CutRow = Pick<Sample, "journal" | "observations" | "crashes">;
```

Label attempted and committed data separately. Record the cutoff and typed error tag/reason (not cause or stack),
callback counts/order, attempt or failure identity (`process`, `letter`, `build`, `seq`, `at` from attempt or
observation), ordered observations (`phase`, safe error class or absent), receipt identity/`tries`/`errors`/result,
journal tag and pending restart ID/deadline, both restart time arrays, and the lifecycle entries in ledger order
(`exited` pid/reason, `restarted` predecessor/successor/build/reason/`arrivedAt`, plus any `down`). Record the exact
step placement (`id`, parent, rev, pos), view and retry answers. Do not dump raw exceptions, raw SQL or unrelated
stream contents. Report deltas against baseline as well as ordering, not a single “counted” bit.

## Generators

Enumerate all eight cells, not random generation. There are three binary differences and both controls must reach
both retry paths. The same synthetic identity/clock/model and cut placement apply within each pair.

| Phase | Failed write, same | Failed write, rebuilt | Durable observation, same | Durable observation, rebuilt |
| --- | --- | --- | --- | --- |
| Init throw, `<pid>/init` | (a) | (b) | (e) | (f) |
| Fresh admitted update throws, delivery ID | (c) | (d) | (g) | (h) |

No restored-init variant, fresh-check throw, saved-fold throw, competing process, repeated throw or exhausted
budget. Those change more than the dimension under study and don't separate the two commit boundaries.

## One value traced

Take (d), a fresh admitted `add(1)` on pid `P`, synthetic delivery `m` with parent `I`. `begin` and `admitted`
leave `stepping(P, m, n)` and an admitted receipt. Its update throws. SQL sees a `writing_exit` candidate for
that attempt, but a fresh load must still see `stepping(P, m, n)` and the unmodified receipt with no committed
observation of `n`. Rebuild over the same rows and resend the very same `m`/`I`; source predicts `ensure` will
capture `interrupted` on `P/m/n` before the retry can step. The pending successor waits on the controlled alarm.
After `due`, send `m` again if needed, record its placing, then resend it once more. Contrast (c), where the source
predicts that the stale attempt is cleared before a new attempt of the **same** letter on `P`. For (g)/(h), source
predicts the saved `fresh` observation is resumed rather than replaced by `interrupted`; the init controls save a
`saved` observation instead. These are hypotheses to compare to the trace, not assertion values for the failed-write
retry paths. If the trace disagrees, report it and where the observed history first differs.

## Laws and evidence checks

| Check | Kind and inputs | What must hold | What turns it red |
| --- | --- | --- | --- |
| E1: prove the cut | Test, (a)–(d) | One matching rejected SQL write; independently loaded journal still names the same open attempt, with no new durable observation or receipt charge at this boundary. No exit/restart work yet. | Fixture plant: let the intercepted INSERT through, or trip `after_observation` instead. Product break: install the failed next state and resume it before returning. |
| E2: prove the control | Test, (e)–(h) | Exactly one `after_observation` hit, zero rejected saves. Reload `writing_exit` and the original observation, with the same identity, phase and error class, and no exit yet. Pending recorded work resumes without recapturing that identity or duplicating a lifecycle fact on retry. | Fixture plant: cut before save. Product break: append a new observation when resuming an already recorded failure. |
| E3: exact retry | Type and test, (a)–(h); placement for (c), (d), (g), (h) | Same typed call argument throughout each row. Verify the two Runner contexts are distinct only in rebuilt cases. Once accepted, exact step retry returns the original rev/pos with no new inbox entry, callback or model increment. The fresh admission and accepted fold are distinct callbacks; count them in the tape, not as two effects. | Fixture plant: call `w.input` again for the resend, even with the same letter ID, or reuse the first Runner in the rebuilt arm. Product break: skip the indexed placement check on an already accepted exact retry. |
| Evidence, not a law | Typed ordered record, (a)–(h) | Report the observed post-retry/settled `crashes`, observations, receipt histories, exits and restart histories for each cell. | No plant or expected count. In particular, don't assert same vs rebuilt diverge, match, or reach a specific restart intensity. |

Novel product break examples above are review aids, not permission to edit product code. If checking plants in the
evidence pass, use only fixture perturbations in a scratch copy. In particular, never introduce or test a replacement
counting policy in this slice. An incomplete row is not a zero; don't treat a missed seam, a failed decode, an
unexpected retry refusal or exhausted clock drive as evidence that the throw was dropped.

## Files

| File | Change in the proposed evidence pass | Product lines expected |
| --- | --- | ---: |
| `next/packages/libfabrika/src/runtime/RunnerSupervision.test-support.ts` | Scratch only: add recovery SQL wrapping and a controlled init throw to `memoryWorld` (about 15 test lines). | 0 |
| `next/packages/libfabrika/src/runtime/RunnerCrashEvidence.probe.test.ts` | Scratch only, never in CI or the draft branch: typed matrix, output projection and boundary/exact retry checks (about 150–200 test lines). | 0 |
| `.kalfa/quests/runner-crash-evidence-PLAN.md` | Draft only: record the eight measured rows and any gaps, not the probe or a new CI law. | 0 |

## Size

1. One evidence slice, two scratch test paths and one draft, about 1.5 agent hours. No owner policy choice needed to
   collect evidence. In the scratch workspace at the named base, run `nice -n 15 pnpm --filter @kampus/libfabrika
   exec vitest run src/runtime/RunnerCrashEvidence.probe.test.ts` twice, plus targeted format/lint and package typecheck.
   No wider suite, service or host integration commands. The plan step writes only this file. At this point the
   stable evidence is the merged #2952/#2991 and #2993/#3024 checks and the code boundaries above; the eight rows
   are not yet measured.

## Words

No new Program vocabulary or glossary edits. Use the existing attempt, observation, receipt, exit and restart words;
“rebuilt” qualifies the Runner object, not the process.

## Open owner decision

After reviewing the evidence: should a Runner that lost the `threw` save clear its open attempt as today, or
record a restart-relevant fact when the same Runner retries? If the owner wants a fact, its classification and
accounting need an explicit decision before any policy law or production change. This plan does not choose for them.

## Findings

No separate defect established by this plan. #2952 and #2991 prove a stuck-attempt fix, not a policy for a lost
observation. The proposed experiment can show which facts survive this rollback and this post-commit cut on a
controlled in-memory store. It cannot show how a real disk, platform eviction, lost commit acknowledgement,
concurrent replacement or exhausted restart window behaves, or decide what should count.

## Measured evidence for the proposal (draft, not a decision)

On `cd790c373eb8c879ddb9d0b9fcc23b5f6de81abd`, a same-Runner retry after a rolled-back crash save cleared the open
attempt without recording a crash. A rebuilt Runner recorded an **interruption** under the original attempt identity,
not the lost throw. Both resumed an already committed observation as written. The first caller saw the same typed
`ProgramDown` across the two cuts for each phase: `load` / `TypeError` for init, `step` / `RangeError` for the update.
That answer does not tell whether the crash observation committed.

**Identity and cut.** Each row booted only `counter:1`, build `build-a`, at `10000` ms. `P` is
`process_0000000000e008000000000000`; successor `Q` is `process_0000000000e008000000000001`. Every first candidate named
`(P, letter, build-a, seq=1, at=10000)`. The init letter was `<P>/init`, with the same `open("crash-evidence-client")`;
the step reused one `Incoming` for `add(1)`, ID `crash-evidence-add`, parent `input_0000000000e008000000000001`.
Before the call, init had no saved journal and step had `idle(P)`, seq `0`, with no receipts or observations. Neither
baseline had exits, restarts or inbox placements. The candidate was `writing_exit` in every row.

- **(a–d), rolled back:** One direct `RecoveryStoreError` / `Storage` at the journal INSERT inside the real transaction.
  For the step, the wrapper read the admitted receipt before the transaction (`0`, `[]`) and then its changed row
  inside it (`1`, `[RangeError]`). An independent load after rollback still read `stepping` with the same attempt,
  zero observations, `crashes=0` and the original `0` / `[]` receipt for step. No `after_observation` hit.
- **(e–h), committed:** No rejected write. One `after_observation` hit (`LedgerError` / `unreachable`), before exit.
  Independent reload read `writing_exit`, one original observation and `crashes=1`. The fresh step's receipt had
  `1` / `[RangeError]`, committed with the observation. Init had no receipt on either cut. In all eight rows the
  first call added no exit, restart or inbox entry; both restart arrays were empty.

`wait` below means the first exact retry at `10000` returned `ProgramDown(saved_letter)`, with `waiting_start`,
request `recover:<P>:1`, and deadline/alarm `10100`. One explicit `due(10100)` succeeded. No other wait was needed.
`full` and `digest` describe whether the step receipt still held the input or only its digest. `result` was `null`
throughout, and the receipt always named `P` even when the eventual fold ran on `Q`.

| Row | Cut, retry | First retry | Settled observations (ordered), crash streak | Step receipt from post-cut to settled (`tries`, `errors`, input) | Settled process; step placement (`rev`, `pos`) |
| --- | --- | --- | --- | --- | --- |
| a | Init, rollback, same | Opened | `[]`, 0 | none | `P`; none |
| b | Init, rollback, rebuilt | Wait | `[interrupted]`, 1 | none | `Q`; none |
| c | Step, rollback, same | Accepted | `[]`, 0 | `0, [], full` to `0, [], digest` | `P`; `3, 1` |
| d | Step, rollback, rebuilt | Wait | `[interrupted]`, 1 | `0, [], full` to `0, [], digest` | `Q`; `6, 1` |
| e | Init, committed, same | Wait | `[saved / TypeError]`, 1 | none | `Q`; none |
| f | Init, committed, rebuilt | Wait | `[saved / TypeError]`, 1 | none | `Q`; none |
| g | Step, committed, same | Wait | `[fresh / RangeError]`, 1 | `1, [RangeError], full` unchanged | `Q`; `6, 1` |
| h | Step, committed, rebuilt | Wait | `[fresh / RangeError]`, 1 | `1, [RangeError], full` unchanged | `Q`; `6, 1` |

**Order and restart window.** All rows settled `idle` (seq `1` for init, `3` for step). In (a)/(c) no lifecycle entry
was added and both restart arrays stayed `[]`. In the six waiting rows, the first retry appended `exited(P)` at
`10000` with both restart arrays still `[]`. Reasons were `crashed(interrupted)` without a class in (b)/(d),
`crashed(saved_letter, TypeError)` in (e)/(f), and `crashed(step, RangeError)` in (g)/(h). The observation in each
waiting row still named the original `seq=1` and `at=10000`. Only after `due` did `started(Q)` then
`restarted(P → Q, build-a)` appear at `10100`, with restart reasons `interrupted`, `saved_letter` and `step`,
respectively. `Supervision.restarts` and `ProcessManager.status().restarts` then both read `[10100]`. No `down`
entry or duplicate observation, exit or restart was seen. In particular, (d) has a restart and crash streak of `1`
without a delivery charge; (g)/(h) retain the prior charge after acceptance.

**Callbacks and exact retry.** Init rows entered init twice, with only the first entry throwing; the second was on
`P` for (a), and on `Q` during `due` otherwise. Each step row first opened successfully, then ran one fresh check
and the throwing update. The successful retry ran a fresh check, update, one inbox append, then the accepted fold.
(c) ran that on `P`; (d)/(g)/(h) initialized `Q` during `due` before the successful retry. Every step row's additional
exact resend returned the original placement with the same input ID/parent, no new inbox entry or callback and
final view `{count: 1, replies: 0}` at view rev `1`. Init opened at rev `0` with `{count: 0, replies: 0}`.

**Review input.** Two final runs on Node `26.13.0` and pnpm `12.16.1` passed all eight rows and emitted byte-identical
projections in matrix order. Package typecheck, narrow format and narrow oxlint passed with the probe in place.
From the repo root, with the scratch patch applied:

```sh
nice -n 15 pnpm --filter @kampus/libfabrika run typecheck
nice -n 15 pnpm --filter @kampus/libfabrika exec vitest run src/runtime/RunnerCrashEvidence.probe.test.ts
```

Review artifacts (SHA-256):

- `probe.patch`: `732e962670d36072f64676c4b274f3b0a633055c9badfab8caebb4d1b4ec2e29`
- `run-1.jsonl`, `run-2.jsonl`: `a00c42662cfadfa2cf9fd194722c61d1300f503dd616b1e94dcf18df89e06b8b` (both)

The scratch TS and fixture changes were removed after recording, and the full patch passes `git apply --check`.

**Owner options after a rolled-back observation save (undecided):**

1. **Keep the split.** Let the same Runner clear the open attempt and retry on the current process, while a rebuilt
   Runner records an interruption. This avoids an exit, restart and backoff on the same-Runner path, but crash and
   restart history will still depend on whether the Runner was rebuilt.
2. **Record an interruption on the same Runner too.** Use the saved attempt identity to record `interrupted`, not the
   uncommitted throw or its error class. This gives both retry paths the same restart-relevant fact, but would put an
   otherwise immediately retryable call through exit, backoff and restart.

Whether an interruption should charge the delivery receipt is a separate decision. The rebuilt rollback probe recorded
an interruption and restarted without changing `tries` or `errors`; neither option here decides receipt accounting.

The result is limited to these two cut points on SQLite `:memory:` with the fixture policy and one fixed backoff.
It says nothing about real storage loss, unknown commit outcomes, repeated crashes, or what the policy should count.

## Law candidate: keep a committed init crash through restart

[Draft #3136](https://github.com/kamp-us/tea-fabrika/pull/3136) at `4b1b1529f55fc14ca17ba2c9940bd378bdda3a0a`.
This is one test-only follow-up to rows **(e)** and **(f)**, not a change to the evidence pass above. The existing
`RunnerInitTest.ts` law covers a throwing init without cutting after its save. The fresh-update cut already has
coverage in `RunnerSupervision.integration.test.ts`; do not add it here. The Elm/tea save boundary and OTP
exit/restart distinction above still apply: `Runner.observed` commits before `after_observation`, and `ensure`
resumes the journal before looking for an interruption.

```text
open(client) → init throws on A → save observation → cut before exit
             → same or rebuilt Runner: open(client) → exit A → alarm → start B
             → open(client) succeeds; the originally saved observation is still there
```

| Law | Kind and inputs | What must hold | What turns it red |
| --- | --- | --- | --- |
| Committed init crash survives restart | One law registered as two fixed `it.effect` cases: same and rebuilt Runner. No random data is needed. | The one cut leaves the original saved init observation and no exit yet. Recovery yields exactly one crash exit for A and one successor B. An independent settled load contains exactly the original observation, not a replacement or duplicate. | In scratch only, drop that observation in `internal/supervisor.ts`'s `checkpointed` transition for the saved init crash, leaving the origin and exit/start/checkpoint flow intact. Both cases must reach and pass the lifecycle checks, then fail the settled observation equality. |

Reuse the `RunnerInitTest.ts` world and its existing scoped SQLite driver, allocator, init `throws` flag and alarm
recorder. Add a test-local one-shot `fault` callback wired to the existing `after_observation` option, and expose a
`recoveryStore(..., { schema: Supervision, ... }).load` over the same state SQL. Keep all fixture changes in that
file. No new setting, schema, package or host seam.

1. Give each case a fresh world with no program wake, set `TestClock` to `10000`, and boot A once. With `throws`
   set, call `open` with a fixed valid client and verify one `after_observation` hit. Reset `throws` for recovery.
   Before any further Runner call, independently load `writing_exit` and exactly one observation: `process: A`,
   `letter: <A>/init`, `seq: 1`, `at: 10000`, `phase: saved`, `error: RangeError` (the existing fixture throw).
   Match the crash origin's saved failure to that identity, including `build-a` on the failure, not on
   `Observation`. Keep the decoded observation for equality. Check the ledger has no exit or restart yet; a
   `ProgramDown` alone does not prove the cut.
2. Retry the exact same `open(client)` without advancing time. Keep the built layer in the same case; in the rebuilt
   case close its Runner scope, reopen the fixture's stores, and build a distinct Runner in a fresh scope without
   booting again. Require `ProgramDown(saved_letter)` and a scheduled alarm, advance `TestClock` to its recorded
   deadline, and call `due` once. Call `open(client)` again and require success.
3. Read the name's lifecycle stream: require one `exited(A)` with `crashed(saved_letter, RangeError)`, followed by
   one successor `started(B)` and one `restarted(A → B)` with `saved_letter` and `build-a`. Then independently
   reload: require `idle(B)` and exact equality of the entire observation array to the singleton saved at the cut.
   Check lifecycle before settled observation equality so the plant proves restart success is not enough.

| File | Planned change | Product lines expected |
| --- | --- | ---: |
| `next/packages/libfabrika/src/runtime/RunnerInitTest.ts` | One law covering both cases, with local fixture wiring. | 0 |

**Size and check:** One slice, one test file, about 60–90 test lines and one agent hour including the plant. In the
implementation pass, run `nice -n 15 pnpm --filter @kampus/libfabrika exec vitest run src/node/runtime/RunnerInit.integration.test.ts`
clean, run the candidate with the scratch mutation and record the two targeted assertion failures, then remove
the scratch mutation and verify green again. No tests ran in this plan pass; no mutation may be committed.

**Hold:** Keep #3136 draft and do not merge it as-is. The law may land on its own only after independent review and
scope determination. The eight traces need not land with it. Keep [#2994](https://github.com/kamp-us/tea-fabrika/issues/2994)
open: the law says nothing about the rollback policy, receipt charging, or real storage failures.
