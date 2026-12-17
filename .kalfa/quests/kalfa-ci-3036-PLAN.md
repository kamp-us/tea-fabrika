# Plan: Read CI while a startup seat waits for the host (3036)

Ticket: [#3036](https://github.com/kamp-us/tea-fabrika/issues/3036). Package: `kalfa/ci` (`@kalfa/ci`), core only.
Pull request: [#3110](https://github.com/kamp-us/tea-fabrika/pull/3110). [#3022](https://github.com/kamp-us/tea-fabrika/pull/3022)
merged as `3888baef3e337c937efafe0f55621e891baccd2e`.

```ts
// Whole idea, sketch. Keep the original request boundary. Add one earlier read boundary.
// Before list, after catch-up including its rounds, or on typed pass failure: open reads and requests.
// In catch-up's rounds: read, choose, conditionally keep Seated -> open reads -> start on the host.
// In request: wait for the original boundary before doing any request work.
```

## How others do it

- [Elm, Commands and Subscriptions](https://guide.elm-lang.org/effects/): the model decides what work to ask of the
  runtime, not how the work runs. Here `Slots` still chooses and the Ledger still records the choice before CI asks
  the host; readiness belongs in the Effect layer, not in the fold.
- [Erlang/OTP, `gen_server` `init/1` and `handle_continue/2`](https://www.erlang.org/doc/apps/stdlib/gen_server.html):
  a server can acknowledge startup and continue work before handling ordinary calls. A continuation that blocks the
  server also blocks its calls. CI already has independent Ledger reads, so those can answer while the scoped pass
  waits for the host, without letting new requests into that continuation earlier than before.
- Effect 4.1.3, pinned for `kalfa/ci` in `pnpm-lock.yaml`: installed `src/Deferred.ts` defines `make`, `await` and
  one-shot `succeed` (safe to repeat); `src/Effect.ts` defines `forkScoped` and `asVoid`. Use the same primitive and
  scope as the existing layer. No extra worker or timeout. The test uses the pinned `Scheduler` and `Fiber` APIs
  below, and the existing `@effect/vitest` 4.1.3 / Vitest 5.1.2 setup.

## What holds on main

- [#2159's plan](kalfa-ci-2159-PLAN.md) distinguished starting the layer from waiting for a host read. Its sketch
  would have released after the reader joined. [#3022's merged review](https://github.com/kamp-us/tea-fabrika/pull/3022#issuecomment-7290310921),
  `kalfa/ci/README.md` and `kalfa/ci/src/CI.ts` establish what landed: ready before `list`, when the first catch-up
  ends, or when the first pass fails. `CI.ts` explicitly promises that a request never races catch-up over an empty
  stream. With no `list`, the current code also prevents a same-layer request joining the Ledger until the initial
  seating rounds return or the pass fails. It does not impose that order on other copies, or on the pre-`list` path.
- Initial catch-up and sending a waiting build to the host are different jobs. The pass starts the `changes` reader,
  yields, folds the Ledger and, if something is running, lists from the whole second of the oldest running seat,
  finds or starts missing builds from that fold, then keeps missed endings and cancels. That is catch-up with the
  host. The seating rounds come after it. If nothing is running, there is no `list` or heal, but rounds still seat
  waiting builds. The old ready signal comes after those rounds. A host `start` that never answers there stalls
  layer acquisition, even though `get` only needs the Ledger. `Running` means the seat is kept, not that the host has
  answered or even confirmed the build runs.
- C16 in `kalfa/ci/src/CI.catchup.test.ts` checks `list` failure, a `list` that does not answer, and a failed initial
  Ledger read. It checks layer acquisition and a later `request` and `get` once the Ledger reads again. None of those
  scenes is a no-list startup with a waiting build. Preserve those checks, including `request` on the old paths.
- [1802](../decisions/1802-ci-keeps-its-builds-on-the-ledger.md),
  [1889](../decisions/1889-ci-chooses-and-records-a-build-in-one-ledger-transaction.md),
  [0090](../decisions/0090-a-program-on-cloudflare-reads-decides-and-appends-with-an-expected-revision.md) and
  [the CI protocol](https://github.com/kamp-us/tea-fabrika/issues/1756) settle replay, pure selection, conditional
  append and find-or-start. `Slots.seat()` picks highest class then oldest in that class. The Ledger answers a resend
  before checking revision (`kalfa/ledger/src/internal/checks.ts`), so multiple calls of `start` for the same kept seat
  are possible, but the host finds or starts once by build id. Two different stale seats cannot both fill the last
  slot. Do not replace that protection with a startup gate. `CI.ts` also now recovers typed failures of a new seat's
  start via `startSeated` and `recoverStart`; that is separate from the catch-up heal's pass retry.

## Call and owner boundary

The [owner approved](https://github.com/kamp-us/tea-fabrika/issues/3036#issuecomment-7329623065) reads at the first
kept startup seat. `Running` describes a slot CI reserved on the Ledger, not host acknowledgment. A later build
can still read `Waiting` with a free slot while the first `start` is held. Request ordering stays unchanged. This
adds no state and makes no host-confirmation guarantee.

**Keep separate read and request readiness (95%).** Let the layer return after the first kept startup seat as CI is
about to send its work to the host. Leave same-layer request work gated until the old point. This costs one local
`Deferred<void>` and a wait at request entry, but lets a Ledger read see the kept seat without changing which work
can reach the second and later rounds. A request can still wait indefinitely behind a hung no-list startup round;
this ticket only takes that wait off reads. Ledger reads can still fail or be slow on their own.

The ticket's suggested unconditional release before rounds would also let a new request get ahead of the first
startup seat and remove the named empty-stream ordering. Opening one shared gate just after the first seat avoids
that first-seat race, with one fewer latch, but it still lets a new higher-class request enter before the next
seat and take that slot. The protocol and decisions do not independently promise an exclusive startup drain; the
full no-list order is an observable result of the merged readiness boundary. Do not infer approval to change it.
Reject both release-all variants for this draft. Same-layer request overlap stays out of scope; no owner choice
about request overlap is needed to build or review the draft.

Out: general request or `verdict` liveness, moving or parallelizing host work, changing `changes` join semantics,
new retry or timeout policies, host and Ledger protocols, GitHub host clocks ([#3005](https://github.com/kamp-us/tea-fabrika/issues/3005),
[#3006](https://github.com/kamp-us/tea-fabrika/issues/3006)), and any real host test. Neither readiness point is a
setting: both are ordering rules, not choices for repositories. No new data, schema, span, service or glossary word.

## Shape in `CI.ts`

```ts
// Sketch of the changed edges; the existing fold, seat, spans, and retry bodies stay in place.
const readsReady: Deferred.Deferred<void> = yield * Deferred.make<void>();
const requestsReady: Deferred.Deferred<void> = yield * Deferred.make<void>();
const openReads = Deferred.succeed(readsReady, undefined).pipe(Effect.asVoid);
const openRequestsAndReads = Deferred.succeed(requestsReady, undefined).pipe(
  Effect.andThen(openReads),
);

// In rounds(beforeStart: Effect.Effect<void> = Effect.void), on the existing append-success path:
//   for each work from applying the kept Seated:
//     yield* beforeStart;
//     yield* startSeated(work);
// Only catchUp invokes rounds(openReads); request and onChange invoke rounds() as before.

// In catchUp, at the existing pre-list signal: yield* openRequestsAndReads;
// In pass, after successful catchUp: andThen(openRequestsAndReads), then stay alive as today.
// In the existing pass tapError: openRequestsAndReads, then log and retry as today.
// At entry to request, before validation, reads, host calls or appends: yield* Deferred.await(requestsReady);
// At layer return: yield* Deferred.await(readsReady);
```

The dispatch hook is local to this rounds call, after append success (including a resend), before `startSeated`, not
on the append's conflict or refusal path and not on a heal start. No readiness on an attempted write. The latches
are per layer and never close again on retries. Use the existing scoped pass, and leave `Effect.all`, `yieldNow`,
`warnRound`, `onChange`, `startSeated`, `recoverStart`, and both retry paths in charge of the same work. Keep the
existing typed failure signal in `tapError`, not a new success or failure policy for defects, interruption or a
Ledger read that never answers. Readiness is service availability, not a new snapshot; `get`, `watch` and `endings`
still read their own folds. Update the comment at the gate and the README's core startup paragraph, including that a
no-list request waits until the original success or failure boundary and no-list startup can call `start`.

## One value traced

Two slots free. The Ledger holds only `Requested(A)` and `Requested(B)`, oldest first and of the same class. The
reader starts; catch-up folds and skips `list`. The first round reads head 2 and appends `Seated(A)` expecting 2.
The append lands at 3; reads open and the round calls `start(A)`. Hold that call in the host. `get(Read.build(A))`
answers `Running` from revision 3; `B` is still `Waiting`. A new request `C` of a higher class waits without a host
call or Ledger write. Let `start(A)` answer. The second round reads head 3, keeps `Seated(B)` expecting 3, and calls
`start(B)`. `C` still waits. When `start(B)` answers, rounds read again and find no free slot, catch-up returns, and
requests open. `C` now appends its request and stays `Waiting`. With one common gate after A's seat, `C` could instead
take slot two while `start(A)` waits. With the old gate, the read of A cannot even get a service while `start(A)` waits.

## Laws

These are behavior tests, not lint or type laws. Keep service signatures and data types as they are. Keep C16's
existing three cases and their assertions; the new scenes below are part of C16 in `kalfa/ci/src/CI.catchup.test.ts`.
Re-run C4/C5 (expected revisions and start after a kept seat), C12 (restart order), C13 (including same choice,
competing choices and conflict bound 1), C14/C15 (heal and retry), S3 (span) and `CI.start-recovery.test.ts`.

| C16 behavior                                                                                                                                                                                                                                                                                                                                                           | Kind            | Cases                                                   | Plant: wrong product rule that turns it red                                                                                                                                                           |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No-list startup does not release while the first `Seated` append is held. After it lands and the host has entered but not answered `start`, the layer is built and `get` returns A as `Running` and B as `Waiting` with a slot still free. Only A's seat is in the Ledger. No `list`; use the exact build, commit and jobs, and start each seat once in this one copy. | test            | 1                                                       | Move the read signal before rounds or before append success: layer is built while the append is held. Remove it or place it after `startSeated`: no layer or read while `start` is held.              |
| Same-layer request has no host call or fact until all startup rounds settle. While both first and second starts are held in turn, the high-class late request is still suspended. After release it answers with its build id, waiting. Ledger seats and host calls are A then B; their appends have the heads they read.                                               | test            | 1                                                       | Signal both gates on the first seat or drop request's wait: the late request writes early and can take the second slot. Drop the request signal on normal completion: the late request never answers. |
| When startup cannot keep a seat, no host start occurs. The warning and normal catch-up return release the layer and requests; the unseated build still reads `Waiting`. A new request can complete after the fault is cleared, without any pass retry to open the gate.                                                                                                | test            | 2                                                       | Move the normal completion signal into the successful seat path only: neither the layer nor a new request can complete on this startup round failure.                                                 |
| A clean empty stream does not publish the service ahead of the initial fold and idle rounds; once they return, the first request answers as before.                                                                                                                                                                                                                    | test            | 3                                                       | Unconditionally open readiness before the first rounds or at reader join: the layer builds while the no-work round's read is held.                                                                    |
| Old paths still build and let both a request and a read answer under the original C16 conditions, without a retry first.                                                                                                                                                                                                                                               | test (retained) | C16 existing list fails, list hangs, initial read fails | Drop pre-list release of either gate: list-held case red. Drop typed failure release of either gate: read-failure case red.                                                                           |

### Scenes and synchronization

Use fixed scenes, not new generators: these are specific interleavings with distinct release edges. Drawn settings
would not add a temporal class. Existing C16's `catchUpTexture` still varies its three cases. Use `sharedWorld`,
`copyOf`, `Watched`, and `entriesIn`/`factsIn` from the existing test support. Seed real `Requested` facts with
`toEntry` directly into the memory Ledger, not with `CI.request`, so no prior layer creates a seat.

1. **Two waiting builds, two slots:** use the trace above. Hold the first conditional append before delegating to
   the memory Ledger. The fake records entry into each `start`, awaits its own `Deferred<void>`, then delegates to
   the memory host. Assert the pre-append, first-start, second-start and settled checkpoints. Fork and run the late
   request at the first-start checkpoint, not after releasing that start. Record host entry in the wrapper itself,
   not only the memory host's call log after release. Check Ledger facts as well as the pending request fiber.
2. **Typed seating failure:** inject a typed `Seated` append failure with `Watched.trouble`, not a failed catch-up
   fold. Let the startup round log and finish. Read the initial build before clearing the fault. Then clear it and
   ask again under a fresh id with a held commit; the original gate must already be open. Do not move the clock.
3. **Empty:** intercept the second startup `RemoteLedger.read`, the no-work round's fold. Hold it before returning
   rows. Use a host whose changes supply no endings so the first two folds have unambiguous owners. Assert pending
   layer acquisition, release the fold, then check layer and request finish.

Use per-scene `Deferred` checkpoints and scoped fibers. At each checkpoint drain the runnable work, then sample
`Fiber.pollUnsafe()` and the recorded effects, rather than racing a timer or counting yields. The installed
`Scheduler.MixedScheduler("sync")` can make one dispatcher; provide `Scheduler.Scheduler` with `makeDispatcher`
returning that same dispatcher to the scenario fibers and call its `flush()` at the checkpoints. Use a fresh
scheduler per scenario, with its normal microtask fallback for cleanup. A local Node 26.13.0, Effect 4.1.3 smoke
check confirmed the drained-dispatcher built/pending observations and scoped cleanup with a held `Deferred`.
Use the same checkpoint approach for C16's old cases, substituting a releasable `list` hold for `Effect.never`;
preserve every assertion. Each check must fail promptly if a fiber you expect to complete has no exit at a drained
checkpoint. Never join a potentially blocked fiber to decide readiness. Release every hold in scoped cleanup,
including when an assertion fails, and close each test scope. No network, OS signals, services, child
processes, wall sleeps or long waits. No integration test is needed: the `BuildHost` seam expresses every wait here.

## Files

| File                                      | Change                                                                                                                | Product lines expected |
| ----------------------------------------- | --------------------------------------------------------------------------------------------------------------------- | ---------------------: |
| `kalfa/ci/src/CI.ts`                      | Separate read and request readiness, connect the post-seat dispatch edge, preserve old edges and update their comment |               15 to 30 |
| `kalfa/ci/src/CI.catchup.test.ts`         | C16 assertions for held startup work, empty and round failure; retain original cases                                  |                      0 |
| `kalfa/ci/src/CI.catchup.test-support.ts` | In-memory holds and runnable checkpoints for all C16 scenes                                                           |                      0 |
| `kalfa/ci/README.md`                      | Explain the core startup boundaries without promising host completion or early request liveness                       |      0 (about 6 prose) |

## Size

1. One slice: extend C16, plant the wrong gates, add the two readiness points and update the core README. Four files,
   15 to 30 product lines, about 100 to 180 test lines, 3 to 5 agent hours. Run the focused CI tests above and the
   package test and typecheck, with repo format and lint. Keep every existing law green.

## What this cannot tell us

The synthetic host proves which local operations can proceed and in what order, not how a real host or remote
Ledger behaves. It does not settle whether a real reader joined before `list`, cross-clock gaps, or how to make a
new request finish while a host `start` never answers. The product sketch and its new laws have not been built.

## Findings

No new out-of-scope issue found. Main's existing `startSeated` retry deals with a typed returned failure, not an
unanswered effect (`CI.ts`, `startSeated`); this plan leaves that distinction alone.
