# Plan: resend a failed ending append while CI is reading changes (#3020)

[Ticket and comments](https://github.com/kamp-us/tea-fabrika/issues/3020). Package: `kalfa/ci`. Base:
[`4ff802e56`](https://github.com/kamp-us/tea-fabrika/commit/4ff802e56), the same on the branch and local `origin/main`.
**Draft.** The lead authorized prototyping this shape and its laws now. That is not approval of the policy,
warning, deadline or merge. No PR yet; keep the prototype out of the merge queue until the owner calls are settled.

```ts
// Sketch: only the live reader supplies this writer; catch-up still appends once.
const writeEnding = (id: EntryId, fact: EndingFact) => {
  const send = append(id, fact); // no expectedRevision; do not include a fold or a round
  return send.pipe(
    Effect.as(true),
    Effect.catch((error) =>
      isUnavailableAppend(error) // CiUnavailable with Unreachable or StorageFailed
        ? warnEnding(error).pipe(Effect.andThen(resendOnce(send)))
        : Effect.fail(error),
    ),
  );
};
// keep(change, writeEnding): fold once; if Running, build the existing fact and call the writer.
// onChange: if acknowledged, run ordinary rounds once; otherwise read the next change.
```

## Draft calls, before laws and build

- **Recovery policy (90%):** on a live ending append, resend once, immediately, only on typed `Unreachable` or
  `StorageFailed`. Keep the reader joined. This fixes a lost reply and a brief failure before storage, provided the
  resend answers successfully. It does not promise recovery after a longer outage. Owner call: is that limit enough,
  or must CI keep trying independently of the reader until the Ledger recovers? The latter needs a different plan.
- **Warning (85%):** keep the original warning on the first failure, even if the resend later answers. It says the
  first write was not acknowledged, not that an ending is absent. Lean: one existing warning per failed first
  append, with no new diagnostic for the resend. Keep the outer live handler's existing warning text and error
  behavior for seating failures too, and leave the catch-up and pass warnings unchanged.
  The other reasonable choice is to warn only when both attempts fail, reducing noise but hiding recovered first
  failures from existing warning readers. Owner call: keep the original signal or warn only on unresolved writes?
- **Deadline (70%, provisional):** name a `"1 second"` Effect duration on the added attempt only. `changes` handles
  each change in order, so a resend can hold the next change for this long. One second is the existing _first wait_
  for CI pass/start recovery, not a measured write deadline. `kalfa/ci/README.md` says public calls have no timeout;
  keep that promise. Ledger's `cloudflare/LedgerObject.ts` uses `Effect.timeoutOption` for a 20-second wait turn,
  not for append. Nothing measured here supplies a better number. Owner call: accept the extra wait per failed
  change, set a different deadline, or require no extra wait in the reader? No `fabrika.toml` setting in this draft:
  this is a local delivery bound, not repository build policy, and tuning it later loses no facts.

## Known ways and settled choices

1. The [Elm Guide, HTTP](https://guide.elm-lang.org/effects/http) handles the error answer and singles out a timeout
   as a case for retry. Keep that choice at the effect boundary here; `Slots` stays pure. No Elm/tea program or new
   supervisor. [OTP's supervision principles](https://www.erlang.org/doc/system/sup_princ.html#maximum-restart-intensity)
   bound restarts rather than let a fault spin. Restart the pass only where it already fails, not to fix one append.
2. [AWS's retry guidance](https://aws.amazon.com/builders-library/making-retries-safe-with-idempotent-APIs/) uses a
   stable caller id so a lost response does not repeat a side effect. This Ledger already has that behavior:
   `kalfa/ledger/src/Ledger.ts`, `internal/checks.ts` (`decide`), `internal/provider.ts`, and Ledger laws C1/C2 in
   `laws/suite.ts`. Same stream, id, type and JSON-equal body returns the original `Placed`; different type/body at
   that id is `IdReused`. Metadata does not decide equality. A resend does not run admissions again
   ([0078](../decisions/0078-admissions-join-as-a-list-and-run-on-every-entry.md)). A lost reply is not evidence of rollback.
3. [0061](../decisions/0061-ci-keeps-its-builds-on-the-ledger.md) keeps facts on the Ledger and seating in `Slots`.
   [0083](../decisions/0083-ci-chooses-and-records-a-build-in-one-ledger-transaction.md) as amended by
   [0090](../decisions/0090-a-program-on-cloudflare-reads-decides-and-appends-with-an-expected-revision.md) puts the
   conditional append on the _choice_ of a seat. An ending reported by the host is not such a choice; it keeps
   its existing unconditional append and per-build ending id. [0076](../decisions/0076-a-far-read-is-a-remote-ledger-over-the-signed-in-connection.md)
   keeps CI on `RemoteLedger`, no transaction. The same typed protocol can serve a browser client; no new operation.
4. [#2159](https://github.com/kamp-us/tea-fabrika/issues/2159), its [lead comment](https://github.com/kamp-us/tea-fabrika/issues/2159#issuecomment-7288441733)
   and [plan D3/F3](kalfa-ci-2159-PLAN.md) deliberately kept log-and-read-on in C10 and filed #3020 to improve it.
   [#3022](https://github.com/kamp-us/tea-fabrika/pull/3022) landed the pass. In `CI.ts`, `pass` runs
   `Stream.runForEach(onChange)` beside `catchUp` after one yield. Catch-up lists from the whole second of the
   oldest running seat, skips list if none is running, starts seats missing on the host, keeps terminal reports,
   then seats. The pass retries after a typed `changes` or catch-up failure using capped, jittered backoff. The live
   reader catches typed keep/round failures; those alone do not fail the pass. Once initial catch-up is done, it is
   not a recurring scan. C12/C14/C15, readiness C16 (in `CI.catchup.test.ts`) and the pass's timing stay unchanged.
5. [#3063](https://github.com/kamp-us/tea-fabrika/pull/3063), [#3019 plan](3019-PLAN.md), and
   `CI.start-recovery.test.ts` cover F2 instead: the seat is already durable, the host `start` failed, and a scoped
   task re-reads the Ledger on **each** try before asking the host for the same work. The request still gets its
   original error. Review checked reader-triggered starts, a lost host reply and a changed fold after a failed retry.
   Here the host already finished. Replaying its `start` or `cancel` does not keep the ending. Re-running `keep`
   from the fold also misses one case: if the first append committed, `keep` now sees a terminal build and skips
   seating. Retry the narrower operation, the exact append whose reply was lost.
6. `pnpm-lock.yaml` pins Effect and `@effect/vitest` 4.1.3, Vitest 5.1.2 and fast-check 4.10.2 for CI. Read the
   installed Effect guide and verified `Effect.catch`, `Effect.timeoutOption` and `Stream.runForEach` in that pin.
   In `effect/src/internal/effect.ts`, `timeoutOption` uses `raceFirst`/`raceAllFirst`: the winner resumes the
   parent, the loser is interrupted immediately, and the parent awaits the loser on fiber exit, not before reading
   the next change. Prove the reader's bound and clean shutdown on an interruptible stalled append. This does not
   bound shutdown for uninterruptible work or progress on a blocked runtime. A transport may still commit
   server-side after cancellation; that does not acknowledge the write or run rounds.

## Controlled trace on main

Two Node 26 stdin-only probes used `MemoryBuildHost`, a watched memory `RemoteLedger`, `recording()` and
`TestClock`; no files, real host or network tests. The times below are virtual. The probes exercise the real CI layer.

| Fault and action                                                                                                                                                                                            | Durable facts, reads and calls observed                                                                                                                                                                                                |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Two slots, ask `lost`, `later`, and `queued`. At 123456 ms reject only the `Ended` append while delivering `lost`'s passing report.                                                                         | Revisions 1–5 are request/seat, request/seat, request. One `StorageFailed` for `ended:build:lost`, one warning, states `Running`, `Running`, `Waiting`.                                                                                |
| Restore the Ledger; advance 60 s, no redelivery.                                                                                                                                                            | Same five entries and one append attempt; same states; still one `changes` join and no `list`. There is no autonomous repair.                                                                                                          |
| Deliver `later`'s passing report, same clock.                                                                                                                                                               | `Ended(later)` at r6, `Seated(queued)` at r7, one start of `queued`. `lost` is still `Running`; the same live reader made progress.                                                                                                    |
| Deliberately fail `changes`, then restore it and advance 60 s.                                                                                                                                              | A second warning, join #2 and list #1 from `1970-01-01T00:02:03.000Z`; `Ended(lost)` at r8, `lost` now `Passed`, no second start of `lost`. The forced failure is a control, not the proposed fix.                                     |
| Separate one-slot scene: delegate the passing `Ended(lost-reply)` to the real memory Ledger, then return synthetic `StorageFailed` instead of its `Placed`. Deliver the same report again and advance 60 s. | r4 is the only `Ended`; `lost-reply` is `Passed` but `queued` stays `Waiting`. One warning, one ending append, one start of `lost-reply`, one join, no list. A fresh fold on redelivery skipped both the write and the seating rounds. |

Reproduce the first scene with `CI.world.test-support.ts`'s `world`, `trouble`, `stored`, `calls`, `request`, `get`
from `kalfa/ci`, and the second with `sharedWorld`/`copyOf` and a `Context.add` wrapper for `RemoteLedger.append`.
Match the target ending id, count attempts at the wrapper, and release the test clock only after the warning or
append-entry barrier. Build laws below should make these traces repeatable without saving the probes.

## Recovery choices

| Choice                                                | What holds; what fails                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Keep D3 unchanged or wait for periodic `list`         | The reader keeps moving, but D3 needs another pass or delivery. A timer adds host traffic and the list time cut; it cannot answer whether the original append landed and does not meet F3 on its own.                                                                                                                                                                                                                                                                                                                                    |
| Fail the pass at the first write error                | Reuses existing backoff and can heal a longer outage. Interrupts a healthy reader, rejoins and lists, can call `start` for missing seats, and leans on the existing join/time gap. Changes C10 and couples one write fault to C15.                                                                                                                                                                                                                                                                                                       |
| Retry all of `keep`, or retry the whole live handler  | A fresh fold sees a committed ending and skips the missed seating. Retrying the whole handler also risks repeating unrelated round work. Neither is a safe substitute for confirming this append.                                                                                                                                                                                                                                                                                                                                        |
| Scope a separate repair task, as in #3063             | No extra wait in the reader; a scoped backoff can outlast a short budget. Needs a bound on pending work and a per-ending claim across repeated reports, a policy for conflicting reports and exhaustion, and coordination of seating with live/catch-up writers. An in-memory task dies with the layer; a durable work list changes the Ledger protocol and is not proposed.                                                                                                                                                             |
| **One timed resend of the exact append (draft lean)** | Reuses the Ledger's first answer, handles both probes without another pass, and caps additional attempts at one per handled report. The sequential reader can wait up to the added budget for each failed append, not once for a whole batch. If the resend fails or times out, warn as above, read on, and leave eventual repair to a later delivery or the existing pass. A timeout may leave an ending committed but seating not run, as in the lost-reply trace. No exactly-once host call claim beyond existing seating guarantees. |

## Shape and one value through it

- Keep `HostEnded | HostCanceled` and the existing Effect Schemas `Ended` and `Canceled` in `Fact.ts`:
  `type EndingFact = typeof Ended.Type | typeof CanceledFact.Type` (sketch, private). Use `toEntry` once for the
  ending append's id and value before sending. No new domain word, Schema, public type, saved data or host API.
- Extract the existing encoding/error mapping only as needed to prepare one append effect. Inject the live writer
  at the keep boundary, after the fold and `Running` guard. Catch-up keeps its single append and original boolean
  counting semantics. Use typed error matching on `CiUnavailable.reason`; `BadRow`, `IdReused`, `TooBig` and
  `AdmissionRefused` get no retry. `BadEntry` and unexpected `RevisionConflict` still die; do not catch defects
  or interruption as retryable errors. `resendOnce(send)` uses `timeoutOption` on `send` only, and returns true
  only for `Some(Placed)`. A second typed failure or timeout reads on without another diagnostic. No new public
  timeout error. The existing combined live catch still warns `ci: an ending could not be kept` with the original
  error for skipped retry cases and round failures. Do not run rounds on timeout or refusal.
- Example: `HostEnded(build:lost, { lint: "passed" })` arrives; one fold reads `Running`; CI prepares
  `ended:build:lost` with type `Ended`. A lost `Placed` returns `Unreachable`; CI warns once and sends the identical
  stream/id/type/body. The Ledger returns r4, the first placement. No second row or ending number. CI now runs the
  ordinary rounds, which fold the freed slot, keep `Seated(queued)` with `expectedRevision`, and start `queued`.
  `get` answers `Passed` and `Running`. The old build is not started or canceled; no host join/list is added.
- If another copy wins with a different report or a cancel between attempts, the same per-build id returns
  `IdReused`. It is a refusal, not acknowledgment of the local report; the losing handler does not run rounds.
  The first kept ending stands. A same-fact rival gives the same `Placed`. Numbering remains in durable Ledger
  order, not by the host clock. Trace per [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md):
  existing Ledger append spans record the calls; no report, body or raw cause in new diagnostics.

## Generators

Use the shared `RUNS`/seed and `endingTexture` or the existing drawn commits, ids and job reports. Exercise fault
classes as explicit vectors on each draw, not coin flips. Use `TestClock` and barriers at append entry and confirmed
stalls; no real sleeps. Use one slot for slot release and two for progress while a retry stalls.

- (a) Running target, waiting successor, `HostEnded` (passing/failing report) or `HostCanceled`; first append fails
  before commit with `Unreachable` or `StorageFailed`, second succeeds. No repeat change, list or rejoin.
- (b) Same shape, let the first call commit and lose its reply. Observe Ledger growth before the resend, and then
  observe `Placed`, no new terminal row, one ending number and the successor seated. Include an intervening
  unrelated append to expose attempts to use a read revision or change the prepared value.
- (c) Same initial eligible error, then a second typed failure, `Effect.never` on the resend, or a different report
  or cancel committed under the same id by a rival before the resend (`IdReused`). Send another healthy ending
  before the deadline. Include an interruptible late reply and close the layer during a held resend.
- (d) `BadRow`, `TooBig`, `AdmissionRefused`, or `IdReused` on the first append; separate transient **fold** failure
  before any append; separately, a round failure after a successful ending append. Use scoped injections so the
  later healthy ending (or ask/read) reaches its normal path. Existing C10/cancel tests supply absent, Waiting,
  already terminal, different repeated report, and `HostRunning` guards.
- (e) Recovery in a _list_ pass: miss a host ending while the reader is down, fail its first catch-up append,
  verify the pass fails and retries on the original schedule rather than immediately resending. C15 separately
  covers actual stream/list loss and reads during the gap.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                      | Kind                                                                                   | Inputs                    | Plant in product code that turns it red                                                                                                                                                                                                                                                                                              |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| C10, amended: one same-append resend heals the live terminal write; `get` and an endings reader see just the first durable fact, no duplicate number. Ordinary rounds seat/start the waiting build once. No added join, list, start of the ended build or cancel, and the live reader keeps reading.                                                                                     | Test, `CI.ending-recovery.test.ts`                                                     | (a), (b)                  | Delete resend; retry `keep` from the fold; substitute another id or report; skip rounds after a resend; retry host work or force a new pass. Compare exact append args and stored rows; assert successor is Running as well as host calls.                                                                                           |
| C10, amended: one added attempt at most; on success, refusal, failure or timeout read on without a stream restart. A stalled resend delays the healthy following ending only until the resend budget; not before the virtual deadline, then kept without waiting for the held reply. Shutdown interrupts the retry; a discarded late reply runs no rounds. First ending stays immutable. | Test, `CI.ending-recovery.test.ts`                                                     | (c)                       | Remove the deadline, allow a third attempt, treat `IdReused`/timeout as success, or detach the attempt and let its late reply seat. Check ordered calls, not just row count.                                                                                                                                                         |
| C10, amended: warn once for the first live append failure whether recovered or not. Nonretryable first errors keep the original warning and do not send again. Fold/round failures warn and read on without retrying either. Existing ignore and repeated-report paths keep their no-warning behavior.                                                                                   | Test, `CI.ledger.test.ts`, `CI.ending-recovery.test.ts`, existing `CI.endings.test.ts` | (a)–(d)                   | Warn only when resend fails; warn twice; retry all CI errors; move the retry around the fold or rounds; remove the Running check. Give the original C10 `lost` scene two known rejected attempts before clearing its fault, so its two-slot saturation assertions still mean what they did; do not clear on the first warning alone. |
| C15 and catch-up boundary: a list-origin ending failure still fails the pass; it neither receives a live resend nor changes readiness, join, list timing or shared host laws.                                                                                                                                                                                                            | Test, `CI.catchup.test.ts`                                                             | (e), existing C12/C14–C16 | Put resend in the shared default writer or change the pass retry.                                                                                                                                                                                                                                                                    |

No new lint or type rule: these are observed behaviors, not code shape. No host-only law is needed. Memory already
exercises the same `RemoteLedger` protocol and real CI handlers. Build validation: package-local Vitest on
`CI.ending-recovery.test.ts`, `CI.ledger.test.ts`, `CI.endings.test.ts`, `CI.catchup.test.ts`, `CI.copies.test.ts`
and `CI.start-recovery.test.ts`; package typecheck, affected checks and lint. No live host, network or credential
tests, real signals, launchctl or Electron.

## Files and size

| Future PR file                                                      | Change                                                                                    |       Product lines expected |
| ------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ---------------------------: |
| `kalfa/ci/src/CI.ts`                                                | Narrow live append resend, virtual-clock-compatible bound, warning and dispatch           |                        25–45 |
| `kalfa/ci/src/CI.ending-recovery.test.ts`                           | Script both failure orders and the deadline/refusal/close cases against the real layer    | 0 (about 150–230 test lines) |
| `kalfa/ci/src/CI.ledger.test.ts`, `kalfa/ci/src/CI.catchup.test.ts` | Amend C10's scripted failure and prove catch-up still owns its own fallback               |   0 (about 35–60 test lines) |
| `kalfa/ci/README.md`                                                | Explain per-change bound, diagnostics and remaining fallback in the live-reader paragraph |                    4–8 prose |

1. One slice: prototype the laws (prove the old code breaks them), then the core change and README. About five
   files and 3–5 agent hours including focused validation and review plants. Do not land without the owner calls.
   No version, lockfile, glossary or protocol change. This plan step writes only this file, unstaged.

## Findings

- [#3036](https://github.com/kamp-us/tea-fabrika/issues/3036) / [draft #3110](https://github.com/kamp-us/tea-fabrika/pull/3110)
  is a hung host `start` during initial no-list catch-up and the `ready` gate. Both probes were on a ready layer and
  neither changes `ready`. This ticket does not need the draft or solve hung starts during a live seating round.
- [#3006](https://github.com/kamp-us/tea-fabrika/issues/3006) / [draft #3105](https://github.com/kamp-us/tea-fabrika/pull/3105)
  is GitHub poll rate-limit clock skew; its proposed `RateLimited.wait` is not used here. This deadline uses only
  Effect's elapsed clock around a Ledger call. No host clock, list cutoff or GitHub changes.
- The probes cannot tell us a production latency budget, whether an arbitrary adapter honors interruption, or what
  a longer outage costs. A different transport may make the failure window larger; the proposed resend does not
  guarantee autonomous repair beyond one added attempt. No change to that fallback is included.
