# Plan: give Q12's charge tape a deterministic clock

[Issue #3111](https://github.com/kamp-us/tea-fabrika/issues/3111), `next/`, base `4ff802e56eb507c0b74263e7fe956297414f6ddd`.
Change only the clock in the charge-tape fixture. Keep the live Project and Process calls, saved alarms, inputs,
reopens, and exact account comparisons. Prove separately that the same fixture still observes the real one-write,
zero-byte journal update at the reset boundary. No runtime, charge policy, limit, setting, dependency, or
[#3026](https://github.com/kamp-us/tea-fabrika/issues/3026) change. No owner decision is needed.

```ts
// Sketch, test file only. The same scope holds this clock and then acquires the world.
type FixtureClock = {
  readonly advanceTo: (at: number) => Effect.Effect<void>;
};

const clock = yield * fixtureClock;
const w = yield * world(QuotaRunnerTest.defaults, clock);
// The charge tape uses w as before. Its stand-in platform advances only to saved alarms.
// The boundary example uses clock.advanceTo explicitly, then calls the same w.view.
```

## Known way

- [Elm](https://guide.elm-lang.org/architecture/) separates the view and the messages that update the model.
  Q12's `view` helper is not Elm's pure projection: it calls a live Process service. Keep that call and control its
  time input, not the supervisor transition. The installed `@demlik/tea` 0.31.0 `docs/how-to/make-durable.md`, section 5,
  gives the matching host pattern: keep absolute deadlines in saved state and let the host deliver the next due alarm.
- [Erlang/OTP](https://www.erlang.org/doc/system/sup_princ.html#max_intensity) confines restarts with a count in a
  period. [0007](../decisions/0007-otp-supervision-per-program.md) and [0065](../decisions/0065-program-processes-follow-otp.md)
  keep supervision and its policy separate. They do not prescribe this journal's reset; the source does. Keep fabrika's
  saved policy and alarm path as described in [Durable Objects sleep](../patterns/durable-objects-sleep.md).
- The [Effect test pattern](../patterns/effect-tests-run-in-it-effect.md) normally uses `TestClock`. The two object
  runtimes and their RPC calls here run outside the test's clock context. In the locked Effect 4.1.3,
  `src/internal/effect.ts`'s default `ClockImpl.currentTimeMillisUnsafe()` reads `Date.now()`, while `sleep` uses
  `setTimeout`; `TestClock.setTime` on the outer test cannot move that wall clock. Preserve `it.effect` and the existing
  RPC edge. Keep the reason for the Date stand-in beside its acquisition.
- Use the existing [Vitest clock](https://vitest.dev/api/vi#vi-setsystemtime), not a new clock library or a production
  injection seam. Checked against [the lockfile](../../pnpm-lock.yaml) and installed Vitest 5.1.2 declarations and
  implementation: `useFakeTimers({ toFake: ["Date"], now })`, `setSystemTime(ms)` and `useRealTimers()` are supported;
  faking only `Date` leaves timers and the monotonic clock alone. The neighboring
  [recovery law](../../next/apps/fabrika/src/runtime-recovery.laws.integration.test.ts#L2196-L2216) already freezes
  only Date inside an Effect scope. Do not copy that file's other law's `shouldAdvanceTime: true`: a fixed starting
  hour protects a 120-second test from hour turnover but cannot protect a 5-second supervisor window.

## What failed and why

The issue records one broad-suite failure: `53 → 54` local writes at exactly `1,929` bytes, with no fault or extra
recovery use. Twelve narrow stock-time attempts passed. The first suspects were an equal-length journal replacement,
an equal-length checkpoint replacement, and an activity marker. The operation and saved row distinguish them:

| Synthetic replay                                                                                                                                    | Observed result                                                                                                                                                                                                                       |
| --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Existing 10 cells, pinned Date; advance to the reset boundary just before the bystander's open at tape index 9 (`alpha:1 ask`, `alpha:2` bystander) | Twice: the same `53 → 54` writes at `1,929` bytes; fault and recovery unchanged. Both no-jump controls passed.                                                                                                                        |
| Minimized: boot, open `alpha:2`, snapshot, advance to supervisor init time + `4,999` ms, open it again                                              | Whole local account and saved journal unchanged.                                                                                                                                                                                      |
| Same minimized replay at init time + `5,000` ms                                                                                                     | One local `journal` charge, `+1` write and `+0` bytes, not recovery. Idle `healthyAt` changed `1794542400000 → 1794542405000`; only that field changed and the journal stayed `393` bytes. The old unchanged-account oracle went red. |

Public evidence: [full tape](https://github.com/kamp-us/tea-fabrika/issues/3111#issuecomment-7313711038) and
[threshold](https://github.com/kamp-us/tea-fabrika/issues/3111#issuecomment-7313729809). The synthetic probes are
removed; temporary logs are not build inputs. This establishes a cause for the reproduced signature, not a trace
from the original broad-suite failure. It is not Job1 evidence.

[`view`](../../next/apps/fabrika/src/runtime-quotas.laws.test.ts#L509-L513) calls `p.open("audit")` on the bystander.
The [Process service](../../next/packages/libfabrika/src/cloudflare/runtime.ts#L2651-L2667) calls the runner;
[`ensure`](../../next/packages/libfabrika/src/runtime/Runner.ts#L1168-L1288) sends `healthy` to an idle supervisor
using the status time. The [`healthy` cell](../../next/packages/libfabrika/src/runtime/internal/supervisor.ts#L678-L681)
changes the model at `at - healthyAt >= resetAfterMs` (default `5,000` ms). The runner saves changed state, and
[`RecoveryStore.save`](../../next/packages/libfabrika/src/runtime/RecoveryStore.ts#L292-L357) correctly charges changed
journal text as one write, with byte growth computed separately. An idle-to-idle equal-length replacement incurs no
recovery charge. The fixture accidentally counted that independent time-driven write as part of someone else's cell.

## Shape and one cell traced

1. Add a file-local `fixtureClock` using `Effect.acquireRelease`. Install the Date-only clock at `Date.parse(SENT)`
   before acquiring `world`, separately for every generated case and the pinned tape. Restore real timers on all exits,
   after world disposal, including assertion failure. Keep these tests non-concurrent: Date is shared in the worker.
   Do not re-pin on `reopen`, reset time between cells, or fake scheduler timers. `FixtureClock` is test wiring, not
   a setting; the real reset interval comes from the unchanged supervisor policy.
2. Let `world` take an optional `FixtureClock` so the charge tapes and the boundary example opt in. The two exact-cap
   property parts keep their existing clock path, not a second timer scheme. In `settle`, use the same live
   `Clock.currentTimeMillis` read that sees the fake Date. If there is a pending future alarm and none already due,
   move forward to the earliest saved alarm time and re-read now before the existing due-alarm loop. With nothing
   saved, do not move time. Deliver through the existing `p.alarm()`, not `due` called directly; leave alarm clearing,
   retry on handler failure, the `done` predicate, the quiet condition and the iteration bound intact. Keep the
   existing event-loop poll for async RPC completion; it must not advance Date. Add no sleeps or clock tolerance.
3. For the tape's `throw`, the real recovery store saves its next alarm. The fixture moves to that saved deadline,
   the Process handles it, and the law still requires a successor pid and the exact recovery account deltas. Reopen
   still disposes runtimes and retains both stores and alarms, on the same clock. At tape index 9 `alpha:1` sends `ask`,
   the task pointer and view checks run as before, and `alpha:2` is opened as a bystander. With only saved deadlines
   advancing time in this tape, the reset is not due there, regardless of wall-clock delays. Its full local account
   must equal the previous one. Check this on the pinned and generated tapes; do not cap, rewind, or subtract time
   if a tape reaches the interval.
4. Add one pinned boundary example using the same `fixtureClock`, `world`, and `w.view("alpha:2")`. Add only a
   read-only test helper over `storeFor(name)` to select the saved `process_recovery.value` for that name. Use
   `Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json))` to compare the whole journal object, and
   `TextEncoder` for its saved byte length. Start with an idle journal and its initial `healthyAt` at the pinned
   epoch. Snapshot the accounts and journal after the first open. Open again at +`4,999`: whole accounts and raw
   journal text are equal. Then open at +`5,000`: the saved journal equals the original with only `healthyAt` changed,
   byte length is equal, and the entire account snapshot equals the original with only `local["alpha:2"].program.writes`
   incremented by one. Do not pin the incidental `393` bytes or `53` writes as new expectations. This is positive
   evidence that the clock controls the real runtime and that a real charge remains visible, not a forced accounting
   failure or a fabricated receipt.

No new schema contract, protocol, or domain word. The test names use existing journal, alarm, account, and process
terms; `healthyAt` and `resetAfterMs` are existing source keys.

## Laws

| Law                                                     | Kind and inputs                                                                                                                                         | Break that turns it red                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Q12 charge of committed entries, bystanders, and reopen | Existing `it.effect.prop` parts with `Narrow` and existing pinned `WIDE_TAPE`                                                                           | Charge an inbox ack to the program (existing product plant), charge a bystander, or charge an unchanged reopen. For the fixture, omit deadline advancement with Date frozen: the real throw cannot settle to a successor. The captured index 9 replay shows the exact red when a legitimate time-driven write enters the tape.                                                  |
| Q12 idle open at the reset boundary                     | New `it.effect`, fixed adjacent milliseconds with an already initialized idle journal. Generation adds nothing to the two sides of this exact boundary. | Change `>=` to `>` and the exact-boundary write is missing; reset one millisecond too early and the +`4,999` open changes the journal. Skip the journal charge for zero growth and the journal changes without the expected write. If `advanceTo` does not reach the object's clock, the exact-boundary case also fails. These are predicted breaks, not edits to product code. |
| Q12 exact quota cap and refusal                         | Existing `it.effect.prop` parts with `Tape`                                                                                                             | Admit over the cap, or save a charged row on a refusal. Both parts stay unchanged and must still pass.                                                                                                                                                                                                                                                                          |

### Generators

- Keep `Cell`, `Narrow`, `Tape`, `WIDE_TAPE`, both part seeds and all sample counts. `Narrow` exercises charge behavior
  with idle bystanders, `inc`, `tell`, `ask`, throwing inputs and reopens; the pinned 10 cells reach index 9 with prior
  recovery and reopens. `Tape` still reaches the write and storage walls with the same generated inputs.
- No new generator: the minimized law boots a fresh world, takes both exact sides of one threshold, and needs no
  randomized clock or generated offsets.

## Build and review checks

```sh
nice -n 15 pnpm --filter @kampus/fabrika exec vitest run src/runtime-quotas.laws.test.ts -t 'idle open at the reset boundary' --reporter=verbose
nice -n 15 pnpm --filter @kampus/fabrika exec vitest run src/runtime-quotas.laws.test.ts -t 'pinned: Q12 charges a tape of 10 cells' --reporter=verbose
nice -n 15 pnpm --filter @kampus/fabrika exec vitest run src/runtime-quotas.laws.test.ts
FABRIKA_TEST_DEPTH=full nice -n 15 pnpm --filter @kampus/fabrika exec vitest run src/runtime-quotas.laws.test.ts
pnpm --filter @kampus/fabrika typecheck
pnpm lint
```

Use the boundary example as the positive proof, then rerun the original pinned test with the new clock and the
original assertions. Repeat the narrow pinned run and run the complete file at both depths. Review the diff against
base for unmodified assertions, inputs, seeds and reopen calls, scoped restoration after world disposal, and no debug
instrumentation. Run broader affected checks only on an environment or selection that excludes host operations.
The target file runs in memory on synthetic data and platform stand-ins: no network, real user data, real signals,
`launchctl`, or Electron. No new host-only law. These are build checks, not results from the plan step.

## Files

| File                                                                                     | Change                                                                                                                 | Product lines expected |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ---------------------: |
| [`runtime-quotas.laws.test.ts`](../../next/apps/fabrika/src/runtime-quotas.laws.test.ts) | Scoped clock, existing stand-in alarm progression, and one pinned threshold example with a read-only journal snapshot. |                      0 |
| `.kalfa/quests/3111-q12-write-receipts-PLAN.md`                                          | This plan.                                                                                                             |                      0 |

## Size

1. One slice, one test file and the plan. Roughly 50–75 changed test lines and 1 agent hour, plus check time. Land
   the clock, alarm step and positive boundary proof together; none is a separate change to runtime behavior.

## Findings

No out-of-scope bug was established. This plan does not prove production alarm timing, recreate the original host's
load, or decide whether checkpoint writes should carry a different charge. Leave #3026 and charge policy alone.
