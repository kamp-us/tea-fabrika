# Pair stand-in down facts with their crash (#3013)

[Ticket and comments](https://github.com/kamp-us/tea-fabrika/issues/3013). One `next/` fixture-only PR for
`@kampus/libfabrika`. Base `4b84a3e41` (fetched main, after [#3100](https://github.com/kamp-us/tea-fabrika/pull/3100));
branch `umut/3013-stand-in-down`. No PR yet.

```ts
// Sketch: same name stream, same life, same writer; revisions increase.
const exit = ExitReason.cases.crashed.make({ phase: "saved_letter" });
// Observe the existing restarted(A) and exited(A, exit); write down at most once before a successor:
const down = {
  process: A,
  reason: exit.phase,
  crashes: 1,
  until: nextRev,
} satisfies DownBody;
// A crash alone is not a promise of a down. A monitor's DOWN is not this fact.
```

## Known way

[Elm's commands and subscriptions](https://guide.elm-lang.org/effects/) put the external answers at the edge. Fix
what the simulated brain feeds the window, not the window's update or its commands. [Erlang/OTP supervisor
principles](https://www.erlang.org/doc/system/sup_princ.html#max_intensity) count restarts within a period and treat
abnormal exits separately from normal exits. Use the existing words and per-name process identity
([1811](../decisions/1811-program-processes-follow-otp.md)); use this repo's brake and deadline, not OTP's escalation
behavior or the older Schedule design in [0007](../decisions/0007-otp-supervision-per-program.md). Old entries stay as
written ([0009](../decisions/0009-ledger-is-the-storage.md)). The distinction between new actions and saved work is
already built by [#3100](https://github.com/kamp-us/tea-fabrika/pull/3100) and explained in
[the reason-words plan](process-reason-words-PLAN.md). [The earlier stand-in plan](standin-restart-reasons-PLAN.md)
closed vocabulary, not pairing. No new product setting, schema, helper package, glossary word or protocol.

The lockfile pins tea 0.31.0, Effect and `@effect/vitest` 4.1.3, fast-check 4.10.2 and Vitest 5.1.2 for this package.
Use its existing `ExitReason` constructors and matcher, `DownBody`, `it.effect.prop`, and walk harness. Installed
Effect `src/Schema.ts` and both installed `AGENTS.md` files were checked; no change to tea, Effect or their API use is
needed. Branch on typed exit reasons with their matcher, as in S10 and
[the tagged-value pattern](../patterns/effect-tagged-value-is-matched.md).

## What the code guarantees

Paths below are relative to `next/packages/libfabrika/src/`; line numbers refer to the base.

- **Fresh runner work:** `runtime/internal/exitReason.ts:5–15` maps fresh/saved/interrupted failures to
  `step`/`saved_letter`/`interrupted`. `runtime/Runner.ts:1020–1042` writes `p.exit` from the captured reason first,
  then reads referee status and acknowledges `exit_written`. The same pid must match `writing_exit` in
  `runtime/internal/supervisor.ts:520–533`. Only the crash arm can make `NewDown`, using the same mapping from the
  captured failure (`:234–238`, `:538–568`). The real executor derives the written exit and the brake word from that
  failure: the supervisor message/journal schema itself is not a cross-row equality proof. A manual live restart
  writes `shutdown`; a manual restart of a stopped process reuses the existing exit. Neither makes a fresh `down`.
- **One direction only:** at exit time plus backoff, the referee restart times must fill the window for the brake to
  trip. In-budget crashes schedule `waiting_start` without a `down`. `writing_exit` can persist when the exit append
  has happened but its reply was lost; `writing_down` can point to an append still owed or one already made;
  `waiting_recovery` follows the down acknowledgment. A later manual restart can bypass the wait; automatic start
  waits until the deadline. Do not require every crashed exit to have a `down`, adjacent revisions, or a `down` for a
  scheduled retry. Do not fill in absent entries to make a partial timeline look complete.
- **Compatibility boundary:** `processes/ProcessManager.ts:517–533` writes supplied policy for an ended child of the
  caller and checks bounded text through the table. It does not ask whether the exit was a crash or compare its
  phase. `processes/internal/processTable.ts:57–73, :277–288` decodes bounded text for persisted down facts/state and
  keeps the earlier structured exit. `Journal.writing_down` and `Journal.waiting_recovery` use broad `DownRecord`,
  not `NewDown`; `due` forwards saved text with broad `Start.cases.again` (`supervisor.ts:53–58, :103–105, :583–602`).
  This is a guarantee for **new supervisor output**, not every manager call, historical row or injected resume.
- **The window:** `runtime/Client.ts:360–384` folds only start/restart/exit into the life, but a `down` still
  advances the read cursor. `client/WindowMachine.ts:629–668` handles the separate inbox `DOWN` signal. Do not change
  either reader, the forgeries, watch signals or pagination.

## Calls and fixture changes

1. **Follow brain (90%).** Keep the `k === 5` foreign `started` and `exited` cases as written. Split the trusted
   `down` case so it cannot use their `live ?? lastLife(...) ?? processAt(0)` fallback. Look at the newest real life
   of the selected name and its already emitted exit, using the existing walk's stream and exit bookkeeping. Only
   write for that life if it has the brain's own earlier `restarted` fact for the same name and pid, then a
   crashed exit, and no `down` yet. Copy the actual exit phase. A nonqualifying move is a no-op: do not invent
   a start, exit or inbox `DOWN`, or reach back behind a successor. Keep every existing crash and restart
   choice, including manual vs. crash-phase restart.

   A known first life has zero trusted restart rows, so a fresh brake there is impossible: `Policy.intensity`
   is at least one and `canRestart` allows one restart with no prior times. Requiring a trusted restart for the
   current life excludes that impossible case; it does not prove the restart was within the window. The walk
   models observed pairing, not the supervisor's restart budget. Keep a positive incidental `crashes`
   (one is enough); with `arrivedAt = rev`, use the down append's own next revision as `until`. The wait is
   already due at observation, so the fixture doesn't advertise an unexpired deadline that an existing successor
   would violate. No restart-window simulation or new timing law. Use one consistent `down` identity per life;
   no requirement to reproduce the runtime's serialized ID in a window fixture.

2. **Coordination status (99%).** In `runtime/internal/recovery.integration.test.ts:346–380`, keep the pinned
   `{ reason: "saved_letter", crashes: 2, until: 5001 }`, but give that fixture an actual `saved_letter` crashed
   exit for `A`. Change the one exit, not the timeline. Keep the generated manager policy lane as-is, including
   arbitrary reason text and the `step` exit;
   label it as testing opaque caller-supplied policy, not new supervisor output. The pinned case starts at the
   relevant life; it need not reconstruct the older brake history. Keep status, deadline, count, reopen, parent
   refusal, foreign write and retry checks. The status assertions do not read the reason; add a pinned-case check
   from the actual `events("counter:1")` rows including the exit and down, rather than from fixture arguments.
   Select that assertion by the fixture case, not by whether the generated text happens to equal `saved_letter`.

3. **Name the exceptions; don't repair them into full histories (98%).**
   - `runtime/RunnerSupervision.integration.test.ts:119–233` (T337) is first a direct manager ID/retry test with
     independently changed fields, then a seeded `writing_down` snapshot with a lost append reply. Its generated
     text and partial origin/restart history are compatibility input, not a new supervisor choice. R5 (`:237–340`)
     seeds manual/scheduled `waiting_start` and `waiting_recovery` with old text to test exact saved resumption. Add
     short source notes at the saved fixtures, preserve current rows, origin data, ID strings, due/early checks,
     lost-reply cut, reopen and retry. Do not add a missing `down` to a pending exit or scheduled start.
   - `runtime/Client.laws.test.ts:784–848`, F1 deliberately draws writer, pid, tag and exit independently. Its
     sometimes unpaired `down` is an arbitrary fold input, not a supervisor timeline. Note this at the generator;
     keep the generator, seeds, coverage and page law. The foreign `down` in the status test at `:311–320` remains
     an intentional untrusted row.
   - `ProcessWindow.integration.test.ts` (supplied policy, live/foreign refusal), `ProcessLifecycle.integration.test.ts`
     (arbitrary policy and exit, persisted replay, raw foreign rows), `ProcessTextCaps.integration.test.ts`
     (invalid input), `processes/internal/processTable.laws.test.ts` (model of supplied text),
     `ProcessManagerMemo.integration.test.ts` (arbitrary calls, including refusals, compared to a fresh fold), and
     `MonitorsTest.ts` M4 (put a child in either stopped state with arbitrary exit to test `noproc`) exercise the
     coordination boundary, not the supervisor. Leave their inputs alone. `ChildrenTest.ts`,
     `ProcessStreams.integration.test.ts` and `ProcessSpans.integration.test.ts` already use a `step` crash before
     their `step` policy; no edit.

## One value through the fixture

An existing placement restarts `checklist:1` as life `A`. It then exits with `saved_letter` at rev 20. A later
kind-2 move while `A` is still the newest ended life appends a `saved_letter` `down` for `A`; at rev 23 its
`until` is 23. An unrelated row between exit and down is allowed. A repeated kind-2 move appends nothing. The
existing placement choice can now put a successor there unchanged, and a later kind-2 move cannot refer back to
`A`. A name-page read still uses the same exit and advances through the down rev. The watch's inbox `DOWN` comes
from `crash`, not from the added fact.

## Generators

- (a) Keep `follows`, all seven S11 walk fields, length 1–240, seed 119120 and 300 runs. Count only _validated
  pairs_, separately for `step`, `saved_letter`, `interrupted`; retain the existing independent literal vocabulary
  assertion and all three positive floors. Record measured counts, not an estimated frequency.
- (b) Pin short tapes for cases random counts cannot distinguish: kind 2 on a live or never-started name; a
  first-life crash with no trusted restart; a normal exit; and a crashed predecessor with a newer live or
  non-crashed ended life. For the positive tape, end the first life, use the existing placement to restart,
  crash the restarted life, interpose a foreign exit/start, then attempt kind 2 twice. Follow with an unchanged
  placement. Use `k=0` with `aux=3/4/5` for crash phases or `aux=0` for normal; `k=2` on an ended life to place;
  `k=5, aux=2` for down and `aux=0/1` for foreign noise. Assert the exact number of appended downs in each tape.
  Use temporary plants, not successful histories, for impossible pairs.
- (c) Keep P34 p80's fixed policy plus generated policy text, positive count and nonnegative deadline, seed 119120,
  12 runs and the separate parent layers. Assert pairing only on the fixed case, reaching it after a real manager
  append; the generated branch still checks supplied-policy behavior. No extra generator for historical text:
  T337/R5 already cover it with the real runner and SQLite alarm stand-in.

## Laws and red evidence

| Law and source                                                                                    | Kind / inputs                                            | What it holds                                                                                                                                                                                                                                                                                                                                                                                                      | Plant in the fixture that turns it red                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------------------------------------------------------------------------- | -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L1 (strengthens S11), `client/WindowMachine.follow.laws.test.ts`                                  | Test, (a), (b)                                           | Fold emitted rows independently, in revision order within each name. Read the rows, not `world.live`/`world.exits` or the producer’s eligibility helper. Each trusted `down` is unique and refers to the current ended life: its own `restarted` and crashed `exited` rows precede the `down` in that name stream, and the phase matches exactly. Keep the independent allowed-word and all three positive counts. | Restore the original live fallback, or append before exit: the prior exit fails. Use another pid or let foreign rows establish a life/exit: identity/authority fails. Put a different allowed phase on an otherwise valid pair: exact equality fails. Emit a second down for the same pid: uniqueness/count fails. Drop qualified downs: the fixed case and phase counts fail. |
| S11 finite branch checks, same file                                                               | Test, (b), finite reachable states, not random discovery | No down for live, absent, non-crashed, stale or first-life cases. A restarted crash produces one even with interposed foreign rows and a repeated move. Placement preserves its selected restart kind.                                                                                                                                                                                                             | Skip the trusted restart check: the first-life case gains a down. Reuse a predecessor: the stale case gains a down. Rewrite the selected crash-phase successor to manual: its reason differs.                                                                                                                                                                                  |
| P34 p80 fixed status case, `runtime/internal/recovery.integration.test.ts`                        | Test, (c)                                                | The actual earlier exit and down for `A` carry `saved_letter` on the same stream, in order. Original status/authority checks remain and still run for both inputs.                                                                                                                                                                                                                                                 | Keep/restore the original `CRASHED` (`step`) in the fixed case: equality fails although status passes.                                                                                                                                                                                                                                                                         |
| Existing S1–S10, connection laws and F1; J8 and reason construction; T337, R5 and P34 runner cuts | Existing tests, same options                             | Preserve watch delivery, forgeries, stopped/started decisions, cursors, both S5 page counts, all S10 phase/asked counts, and compatibility guarantees.                                                                                                                                                                                                                                                             | No new product plant. J8 and the P34 real-runner brake test already cover no `down` inside budget, exact brake deadline and no early automatic successor. The runner fault matrix already covers `after_exit`, `after_down`, and resume.                                                                                                                                       |

Run the strengthened S11 and pinned p80 check against the original stand-ins first; require intended assertion
failures, not a skip, setup failure, type failure or missing count. Keep the exact failing root messages. After
fixing the fixtures, check the different-allowed-phase and missing-output plants separately, and remove every plant.
Run the unaffected laws as-is. Capture S11 phase totals and confirm the existing S5 `paged` and `decided` counts,
S9 `plain`/`forged`/`first` counts, and all five S10 counts are still above zero. Also check that paired downs are
still read on a name page in the follow walk (count in S5's existing accepted-page callback, not from the output
stream alone). If reach fails, report which class and counts; don't lower floors, relax a matcher, raise bounds or
change the seed. This ticket does not need a new runtime law, lint rule, schema or host integration test.

## Local acceptance commands for the build step

Use installed tools and activate the Node version pinned in `package.json` (26.13.0) with your local version manager. No download or remote cache. The follow/connection files
step in memory. `Process.test-support.ts` uses temporary SQLite, and `RunnerSupervision.test-support.ts` wires
local program, state, ledger, and stub alarm controls. The named `.integration.test.ts` files exercise those local
fixtures, not the host. Run the red selectors first (`-t 'S11'`, `-t 'status preserves down deadline'`), then the
full named files and static checks. Format only the touched files before final lint.

```sh
test "$(node --version)" = "v26.13.0" || exit 1
src=next/packages/libfabrika/src
nice -n 15 pnpm exec vitest run \
  "$src/client/WindowMachine.follow.laws.test.ts" \
  "$src/client/WindowMachine.connection.laws.test.ts" \
  "$src/runtime/Client.laws.test.ts" \
  "$src/runtime/internal/recovery.integration.test.ts" \
  "$src/runtime/internal/supervisor.laws.test.ts" \
  "$src/runtime/RunnerSupervision.integration.test.ts"
pnpm --filter @kampus/libfabrika typecheck
pnpm lint
git diff --check
git diff --cached --name-only
```

No package-wide tests, host fault tests, `launchctl`, real signals, Electron or network in these checks. No local
runner exercise outside the named fixtures. The lead owns `pnpm check` (48 baseline checks passed) and ordinary CI gates.

## Files and size

| File under `next/packages/libfabrika/src/`      | Change                                                                        | Product lines expected |
| ----------------------------------------------- | ----------------------------------------------------------------------------- | ---------------------: |
| `client/WindowMachineFollow.test-support.ts`    | Separate trusted down from foreign noise; pair against the known ended life   |                      0 |
| `client/WindowMachine.follow.laws.test.ts`      | Strengthen S11, finite tapes and paired-page coverage                         |                      0 |
| `runtime/internal/recovery.integration.test.ts` | Correct the pinned exit, assert recorded pairing, name generated manager lane |                      0 |
| `runtime/RunnerSupervision.integration.test.ts` | Explain T337/R5 seeded compatibility inputs; no fixture value change          |                      0 |
| `runtime/Client.laws.test.ts`                   | Explain F1 generated fold inputs; no generator change                         |                      0 |

1. Window stand-in and regression: two files, about 70–115 test lines, 1–2 agent hours. Keep original laws
   intact and prove the new assertion red before changing the producer.
2. Coordination fixture and provenance notes: three files, about 15–30 test lines, under one agent hour. Prove
   the pinned mismatch red; keep the compatibility coverage unchanged. Land both slices in one PR.

## Open questions and limits

No owner decision. This is a repair to evidence, not to the product's contract. The exact count of qualifying walks
and pairs appearing on a read page is unmeasured; the fixed seed is a check, not proof by inspection. The lead
reports the unchanged baseline passed 39 tests across follow, connection and recovery, and 72 across
RunnerSupervision and Client. Those green runs do not validate the proposed new fixture or show the intended red.
This plan writer did not run tests, the compiler, a build or host checks.

## Findings

- The existing runner matrix's `Restart down` label (`runtime/RunnerSupervision.integration.test.ts:633, :689–741`)
  takes a single crash under budget, then restarts while waiting for automatic recovery. It is not evidence of a
  restart from a persisted `down` fact. The actual `after_down` case loops to the brake; the supervisor also has
  a distinct `waiting_recovery` restart route. Leave the matrix as-is in this fixture-pairing ticket.
