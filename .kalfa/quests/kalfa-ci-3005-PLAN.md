# Plan: keep GitHub `list(since)` exact and prove the CI restart gap (#3005)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/3005. Base: `origin/main` at `53a4f4449b7c951cf603c49c27e95f3af7c09610`. Package: `kalfa/ci`.

```ts
// Use the same eligible wire updates at T - 1 s, T and T + 1 s on different clocks.
const atWholeSecond: ReadonlyArray<HostBuild> = yield * host.list(cutoff); // T and T + 1 s
const atHalfSecond: ReadonlyArray<HostBuild> =
  yield * host.list(DateTime.add(cutoff, { milliseconds: 500 })); // T + 1 s
// Separately, reproduce the restart miss through CI.layer in a scratch test, then remove it.
```

## Scope and calls

- Keep `BuildHost.list(since)` an inclusive, exact UTC cutoff without rounding to whole seconds. Prove that changing either the adapter's local time or GitHub's response `Date` cannot move it. This adds a test, not a product rule (high confidence).
- Reproduce the missed ending from independent Ledger and GitHub clocks through the real restart caller. Record the evidence for review; do not land a test that accepts the miss or leave a failing or skipped regression in the tree (high confidence in the source trace; execution is part of the proof slice).
- No production or API change is authorized. Leave the Ledger and CI protocols, `changes`, existing run counts, settings (including #3040 settings text), workflows, and real variables alone. Use only the in-memory GitHub stand-in for behavior. This slice does not fix or close the restart bug.

## What is on main

- [#2939's plan](kalfa-ci-2939-PLAN.md) found the mixed clocks. Its `changes` solution has a local monotonic tick at the reader's join. The first successful poll uses the reply's `Date` minus elapsed local time to estimate that join on GitHub's clock, then uses run keys. This plan changes neither that rule nor its polling tests.
- [#2159's plan](kalfa-ci-2159-PLAN.md), D1 and D5, anticipated the restart caller and the clock assumption. In `kalfa/ci/src/CI.ts`, `fold` passes `entry.arrivedAt` into `apply`; `runningSeats` picks seats CI still holds as running, and `since` floors the oldest seat to a whole second. `catchUp` calls `host.list(from.value)`, asks `start` for missing builds and keeps terminal results it saw. The caller is now live; it does not take the adapter's `DateTime.now` as the cutoff.
- `kalfa/ledger/src/Entry.ts` defines `arrivedAt` as the Ledger's own clock. `kalfa/ledger/src/internal/provider.ts` reads `Clock.currentTimeMillis` on append and saves `max(now, last.arrivedAt)`. `kalfa/ledger/src/cloudflare/Stub.ts` forwards calls to another object; the caller does not stamp them. Decisions [1802](../decisions/1802-ci-keeps-its-builds-on-the-ledger.md), [1889](../decisions/1889-ci-chooses-and-records-a-build-in-one-ledger-transaction.md) and [0090](../decisions/0090-a-program-on-cloudflare-reads-decides-and-appends-with-an-expected-revision.md) govern replay, seating and conditional append; none supplies a shared time reference.
- `kalfa/ci/src/BuildHost.ts` says `list` gives the latest state of each build changed at or after `since`, once. A running build's reported `at` may be earlier than `since` if its progress moved its last change. In `kalfa/ci/src/github/GitHubBuildHost.ts`, `list` collects pages with the `created >= since - lookback` query, keeps only CI runs with `updated_at >= since`, and reads one result per build. The `created` look-back is a fetch bound, not a correction to `updated_at`.
- `GitHubBuildHost.test.ts` G5 already covers pagination, `created`, the equality edge and exclusions. C12 in `CI.catchup.test.ts` already covers the restart path on a memory host, including whole-second times. The new law adds clock independence to G5, not another shared host suite or a second copy of C12.

## How others do it

- [Elm HTTP](https://guide.elm-lang.org/effects/http.html) returns the reply as a message. Keep evidence from a reply separate from the rule that reads it: a response timestamp is not a field of the original request or a fact stamped by another service.
- [Erlang/OTP time correction](https://www.erlang.org/doc/apps/erts/time_correction.html) separates system time from monotonic elapsed time. Effect 4.1.3 (`pnpm-lock.yaml`, `node_modules/effect/src/Clock.ts`) makes the same distinction; monotonic differences apply to readings of the same clock. That gives #2939 its elapsed time, but there is no monotonic reading tied to the remote seat.
- [RFC 9110 §5.6.7](https://www.rfc-editor.org/rfc/rfc9110.html#section-5.6.7) defines HTTP-date as UTC, with seconds in its generated IMF-fixdate format; recipients that parse it must also accept the two obsolete formats. [§6.6.1](https://www.rfc-editor.org/rfc/rfc9110.html#section-6.6.1) defines `Date` as an approximation of message origination, stamped at some point during origination. An origin with a clock must send it on 2xx, 3xx and 4xx; a forwarding or caching recipient can supply a missing date under the RFC's rules. It is not a timestamp of the seat, a synchronized reading at client receipt, or evidence of the historical offset between the Ledger and GitHub. Even a perfect, instantaneous GitHub sample at restart cannot translate the earlier Ledger timestamp without a shared reference for that earlier instant or an independently justified offset bound. A fixed margin, moving the header parser into `@kalfa/github`, or shifting only the `created` query cannot supply that reference.
- [Kubernetes' sample controller](https://github.com/kubernetes/sample-controller/blob/master/controller.go) checks current state by namespace and name before acting. GitHub's [workflow-run list endpoint](https://docs.github.com/en/rest/actions/workflow-runs#list-workflow-runs-for-a-workflow) supports filtering by branch. That makes the known build's identity a possible bounded alternative to a historical time cutoff, not a reason to change `list`.

## One value traced

In this example the adapter and GitHub agree. Only the Ledger wall clock is 3 s ahead. Times are seconds relative to a nonzero whole-second epoch in the test.

1. At adapter/GitHub `100.400`, real CI seats a requested build. The memory Ledger, run with its own synthetic wall clock, persists `Seated.arrivedAt = 103.400`. The stand-in creates the run at `100.400`, sent on the wire as `100`.
2. Close the old CI scope. At GitHub `101.200`, the run completes with a known report while CI is down. `updated_at` is sent as `101`. Keep the stand-in and Ledger alive across both scopes.
3. Restart well after the end, e.g. `130.000`, so the new `changes` reader treats it as a baseline even with #2939's one-second leeway. Do not inject any events into `changes`. CI folds the actual seat and calls `list(103)`.
4. The created-window query still fetches the run. The inclusive filter rejects it because `101 < 103`. The healing `start` can find the same run on its deterministic branch, but returns `void`. It does not recover the report. The first catch-up finishes without an `Ended` fact, so CI still holds the slot as running. The same scene with zero Ledger offset lists from `100` and keeps the ending once. This is a prediction to reproduce, not an observed run in this plan.

## Generators

Use a fixed, exhaustive matrix for the new law. The three wire update positions, two cutoffs and two independent clock axes are small enough to visit each on every run; no random draws or changes to existing property run counts are needed.

- **(cutoff)** Three completed CI push runs on distinct CI branches, all eligible for the same `created` window. Their wire `updated_at` values are exactly `T - 1 s`, `T`, `T + 1 s`, for a fixed whole-second `T`. List the same runs from `T` (keep `T` and `T + 1 s`) and from `T + 500 ms` (keep only `T + 1 s`). Supply timestamps to `StandIn.add` in GitHub's domain; this fixture does not drift with the stand-in's clock. Assert exact build IDs and terminal state, not only length.
- **(clocks)** Rebuild the same fixture for an aligned baseline and a two-by-two matrix: adapter local time at `T + 60 s` or `T + 180 s`, response origination at `T + 120 s` or `T + 240 s`, chosen independently. The baseline uses `T + 120 s` for both. Every reply follows the runs' updates, and the matrix includes GitHub both ahead of and behind the adapter. Use `TestClock.setTime` for the adapter and `StandInOptions.skew = responseTime - adapterTime` for GitHub. Check the local time and actual reply `Date` in each world, with default network delay zero. The stand-in already stamps replies in `GitHubBuildHost.test-support.ts`; a test-local read-only observation of `GitHub.send` can record the header without changing the list.
- **(restart, scratch only)** Two fixed restart scenes, Ledger offset 0 and +3 s, with adapter/GitHub time and run timestamps held fixed. Provide the offset only to the real memory Ledger's append effect by wrapping `RemoteLedger.append` with `Effect.provideService(Clock.Clock, ...)`, delegating monotonic time and sleeping to the installed test clock. Shift wall-time reads, not returned entries, so the provider really persists the shifted `arrivedAt`. Use `CI.layer` through the existing `copyOf` pattern in `CI.catchup.test-support.ts` or the CI-over-GitHub composition in `GitHubBuildHost.ci.test.ts`, with separately scoped CI copies. Do not reimplement `catchUp` in a test. If composition needs more than local wiring, first isolate the real Ledger append/read and real host list on the two timelines and report that this does not exercise the CI caller.

## Laws

| Law                                                                                        | Kind | Inputs             | Plant: the wrong rule that turns it red                                                                                                                                                                                                                                                                                                     | File                                          |
| ------------------------------------------------------------------------------------------ | ---- | ------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------- |
| `list` uses the exact inclusive cutoff, independent of local time and response origination | Test | (cutoff), (clocks) | Change `>=` to `>`: equality goes missing. Floor `since` to a whole second: the run at `T` leaks into the fractional cutoff. Widen or remove the `updated_at` filter: the before-cutoff run leaks in. Replace `since` with adapter now or reply `Date`, or shift it by `Date - now`: at least one independent clock row changes membership. | `kalfa/ci/src/github/GitHubBuildHost.test.ts` |

No lint or type law can show runtime clock behavior. G5 still owns page count, the fetch query and event/branch exclusions. No host-only law, so no real GitHub, credentials, actual variables, or integration test.

### Scratch restart proof, not a law to land

Use the desired assertion in both scenes: after the first restarted catch-up, CI keeps exactly one matching `Ended` with the host's report. It must pass aligned and fail with the Ledger ahead on main. Check the persisted seat and GitHub wire update times, list cutoff and `created` eligibility, and the observed finish of the first catch-up (e.g. the completed `ci.catchUp` span using `watching`), not an arbitrary wait for `Ended`. A read-only spy can record the incoming cutoff and list result. Capture the diagnosis in the review evidence, including the actual assertion failure and whether the real caller ran. Remove the scratch test and any scratch helpers before validating or committing build work. Do not turn it green by asserting `Running`, mocking an ending through `changes`, widening the list, or marking it skipped or expected to fail.

## Parked owner proposal, not approved

An identity-based lookup could reconcile only the distinct build IDs CI still holds as running, bounded by those seats. The public `BuildHost` has no read-by-build-id operation. The adapter's `start` already queries one page for workflow, `event: push` and `branchFor(build)`, checks the returned branch (the run keeps the name even if the ref is gone), and otherwise may create a ref. It is not a read-only lookup and returns no status. The proposal on the ticket is to add a read-only lookup, one branch-filtered list page per distinct running seat, with existing jobs/annotation reads only for matched completed runs, no unbounded scan or replacement time window. It would leave `list(since)` unchanged.

A matching run yields its current state; no matching run is not proof of a never-started seat. A matching live ref with no visible run stays pending without another push. With neither ref nor run, deleted history and a never-started seat can look identical. Only use the existing idempotent heal if there is evidence distinguishing never started; otherwise surface the ambiguity, do not fabricate an ending or silently rerun. Distinguishing absence, delayed visibility, deleted history and a failed lookup, choosing how to report/retry, and updating every host's contract and laws all require a separate approved design. Do not add an API sketch to production, loosen the contract, or switch the caller in this slice.

## Files

| File                                             | Build slice work                                                                                                                            | Product lines expected |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/ci/src/github/GitHubBuildHost.test.ts`    | Add one fixed clock-independence law beside G5; use the existing stand-in and fixture helpers.                                              | 0 (~45–70 test lines)  |
| `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts` | Possible scratch restart proof using existing CI and GitHub test wiring. Remove the proof and any scratch support after capturing evidence. | 0 (no landed diff)     |

No glossary addition: `Catch-up`, `Seating` and `Build id` are already defined in `kalfa/ci/GLOSSARY.md`. No new setting: an exact cutoff is the contract, not a tunable margin.

## Size

1. **Evidence and exact cutoff.** Capture the in-memory restart repro; remove scratch code. Add the green exact-cutoff law and check each plant with disposable edits. Land one test file, zero product lines, about 1–2 agent hours. Run `nice -n 15 pnpm exec vitest run kalfa/ci/src/github/GitHubBuildHost.test.ts kalfa/ci/src/github/GitHubBuildHost.ci.test.ts kalfa/ci/src/github/GitHubBuildHost.clock.test.ts kalfa/ci/src/CI.catchup.test.ts`, then the affected checks. Verify no scratch test or product change remains and all existing run counts are unchanged.

## What this cannot tell us

The proof shows a failure possible with independent clocks; it does not measure production skew, latency, or GitHub run retention and visibility. The green law does not cure the miss. No behavior was run in the plan step. No owner decision is required for the proof slice; the identity proposal stays parked without explicit approval.

## Findings

None outside #3005 verified in this read.
