# Plan: CI catches up with the host after a restart, and two copies never both start a build (2159)

Ticket: https://github.com/kamp-us/tea-fabrika/issues/2159. Package: `kalfa/ci` (`@kalfa/ci`), the core only. Branch:
`fabrikalfa/ci-catch-up-two-copies`.

```ts
// The whole idea (sketch). One fiber, one "pass", run at start and again after any failure:
//   join the host's changes -> since = the second the oldest running build was seated in
//   -> list(since) -> start each running build the host does not have -> keep each ending missed -> read changes on
const pass = Effect.scoped(
  Effect.gen(function* () {
    const queue = yield* joined(host.changes); // the reader joins first, so nothing falls between list and changes
    yield* catchUp; // span ci.catchUp: list, heal, keep
    yield* Stream.fromQueue(queue).pipe(Stream.runForEach(onChange)); // today's fiber body, unchanged
  }),
);
yield * pass.pipe(Effect.tapError(warn), Effect.retry(catchUpRetry), Effect.forkScoped);
```

## Doubts, read first

Each is a call this plan takes, under 80% sure, with what would settle it. None needs the owner: each picks how the
code does what the ticket, decisions 1802, 1889 and 0090, and 2156's plan already say. The first one rewords an
acceptance line, so the lead should read it before approving.

- **D1. The catch-up lists from the second the oldest running build was seated in, not "the newest time on record"
  (75%).** The ticket's goal is "no ending is lost". Listing from the newest fact loses one: the old fiber's `changes`
  died, a running build ended, another writer's request landed later, then CI restarted. The newest time is the
  request's, after the ending, so `list` never gives it, and the build stays running for ever, holding a slot. Only a
  build CI holds as running can get an ending written (the `Running` check in `ended`), and its ending comes after its
  start, which comes after its `Seated` landed. So the oldest running seat is the earliest time any ending CI could
  write can carry. When nothing runs, the pass lists nothing at all. Plant (2) of C12 proves the difference. Cost:
  `list` reads back to the oldest running build, at most as old as the longest build (hours), a few GitHub pages.
  Settles it: the lead, rewording the first acceptance line. Why not higher: the times cross two clocks (D5).
- **D2. After any failure the pass runs again on a named retry: exponential from 1 second, doubling, capped at 30
  seconds, jittered, for ever, each failure one warning (70%).** Kubernetes' reflector relists on a backoff of 800 ms
  to 30 s (from memory, not fetched); the repo's pattern is clanka's capped, jittered `Schedule`
  (`.kalfa/patterns/effect-state-and-time.md`). Not a setting: no repository has a reason to tune it, and adding one
  later loses no data. Giving up, as OTP's restart intensity does, would bring back today's "endings stop until a
  restart". Settles it: our own `ci.catchUp` spans with `error.type`, once CI runs.
- **D3. A keep that fails while reading `changes` stays "log a warning and read on" (65%).** That is C10, a law on
  main. The lost ending waits for the next pass (a restart or a failed `changes`). Ending the pass instead would heal
  it sooner but turns C10 red, since C10's clock never moves. Follow-up F3 asks for the sooner heal.
- **D4. The reader joins before `list` runs, by forking it and yielding, as today's layer does (70%).** The seam has
  no "joined" signal: `changes` joins whenever the host's stream first runs (the memory host subscribes inside
  `Stream.unwrap`, which runs on the first pull: `Channel.unwrap`, effect 4.1.3). Kubernetes hands the list's
  `resourceVersion` to the watch; our seam has no such thing. Follow-up F1. On the memory host and the GitHub host
  (which joins at its stream's start) one yield is enough in practice; the law cannot prove it for every host.
- **D5. The seat time is the Ledger's `arrivedAt`, the ending's time is the host's `at`, and the plan trusts the two
  clocks to agree within a second (70%).** The floor to the whole second covers a host that writes whole seconds (H5
  allows a running `at` anywhere in the second its start was called in; GitHub writes seconds). It does not cover a
  Ledger clock running ahead of the host's by a second or more. On the memory world both are Effect's `Clock`.
  Settles it: a real run on Cloudflare and GitHub. F1's join signal would remove the clock from this too.

## The ticket's last comment: H5 already covers it

The comment asks for a shared law that makes `list` and `changes` give one running time on every host, and for
`BuildHost.ts` to say that `at` stays fixed while a build runs. Both landed in 2937
(https://github.com/kamp-us/tea-fabrika/pull/2983):

- `kalfa/ci/src/BuildHostTest.ts`, H5: at every read, each build the reader last saw running was reported running
  once, `list(epoch)` and `list(at)` hold it at the same `at`, the `at` never moves, and it lies in the second its first
  start was called in.
- `kalfa/ci/src/BuildHost.ts`, `HostRunning`'s doc: "`at` does not move while the build runs ... `list` and `changes`
  give the same `at`."

So this plan adds no shared host law for it. 2937's plan also asked 2159 to name a law for "a reader that joins while a
build runs", for which only `list` speaks: that is C12's class (au) "ends after the new layer joined" and C14 below,
both on the CI side. What the catch-up needs of a host is already shared law: H3 (u) (`list(since)` gives each build
changed at or after `since`), H3 (v) (a late reader sees every change after it joined), H3's order (an ending's `at`
is not before the running `at` before it) and H5's bound. No H6.

## Scope

In:

1. At layer start, catch up: list from the oldest running seat, start each running build the host does not have,
   keep each ending missed once, then seat the next waiting builds.
2. When `changes`, `list` or the catch-up's own Ledger read fails, run the pass again on D2's retry.
3. A law with two real copies of CI on one memory Ledger, the second copy's read made before the first copy's seat
   lands.
4. A span, `ci.catchUp`, with the facts it wrote.
5. README, glossary.

Out, each a follow-up to file (titles in Follow-ups): a join signal on `changes` (F1), healing a failed start without
waiting for a pass (F2), healing a failed keep without waiting for a pass (F3), and the `list` contract's words for a
host that gives extra builds (F4, from 2937's Findings). CI's own cancel is 2158's.

## Other lanes in @kalfa/ci

- **2939, PR https://github.com/kamp-us/tea-fabrika/pull/3004** (GitHub host late reader, clock skew; plan
  committed, build next). Its files: `kalfa/ci/src/github/GitHubBuildHost.ts`,
  `kalfa/ci/src/github/GitHubBuildHost.test-support.ts`, `kalfa/ci/src/github/GitHubBuildHost.changes.test.ts`,
  `kalfa/ci/src/github/GitHubBuildHost.ci.test.ts`, and `kalfa/ci/README.md`'s GitHub host "Changes" bullet and its
  span table (`ci.github.*`). It names law G15 and classes (ao) to (as). This plan touches nothing under
  `kalfa/ci/src/github/`, and edits other parts of the README (below).
- **2804, PR https://github.com/kamp-us/tea-fabrika/pull/2990** (settings JSON Schema; build in progress). Its files in
  this package: `kalfa/ci/src/Settings.ts`, `kalfa/ci/src/Settings.test-support.ts`, `kalfa/ci/src/Settings.test.ts`,
  `kalfa/ci/package.json`, `kalfa/ci/README.md`'s settings parts, and the three `kalfa/ci/src/github/Settings*` files
  in its plan; outside, `kalfa/secrets/**` and `pnpm-lock.yaml`. It names laws A11 to A14 and V2, V3. This plan adds no
  setting (D2) and touches none of them.
- **README hunks.** This plan edits the "layer owns one fiber" paragraph (under "Ask for a build and read it"), adds one
  row to the core "Spans" table, and adds a short "Two copies" paragraph after the fiber paragraph. 3004 edits the
  GitHub host section; 2990 the "Settings" table and the GitHub settings table. Separate hunks: whichever lands second
  rebases.
- **Law and class names.** On main (`7dacae1`), `kalfa/ci` holds A1-A10, B1-B2, C1-C11, E1, G1-G14, H1-H5, N1-N3, P1,
  R1-R3, S1-S2, T1-T5, V1-V3, W1-W3 (`rg` over `kalfa/ci/src`). The highest shared host law is H5 (H4 is the memory
  host's own file law, not in `LAWS`). 3004 takes G15, 2990 A11-A14. This plan takes **C12 to C15** and **S3**, and no
  H law. Class letters on main run to (an); 3004 takes (ao) to (as) and skips (at). This plan takes **(au) to (bd)**.

## Look first: what I read

- `AGENTS.md`; the ticket and its one comment; `.agents/skills/plan/references/design.md`.
- `kalfa/ci/src`: `CI.ts` whole (the fold, the seating rounds with `expectedRevision`, the fiber `ended`), `BuildHost.ts`,
  `MemoryBuildHost.ts`, `BuildHost.test-support.ts`, `BuildHostTest.ts` (H1-H3, H5), `Fact.ts`, the head of `Slots.ts`,
  `CI.test-support.ts` (the watched ledger and its rivals, `sayingHost`), `CI.world.test-support.ts`, `CI.restart.test.ts`
  (C9), `CI.stream-errors.test.ts` (W2, N3), `CI.ledger.test.ts` (C4, C10), the law titles of every other file; the
  README and glossary.
- `kalfa/ledger`: `Entry.ts` (an entry read back carries `arrivedAt`, "the Ledger's own clock"), `internal/checks.ts`
  `decide` (a resend is answered before the revision check), `internal/provider.ts` (`arrivedAt` is
  `Clock.currentTimeMillis`, never below the last), README steps 9-12.
- Effect 4.1.3 (`pnpm-lock.yaml`, and `kalfa/ci/node_modules/effect/package.json`): `Stream.toPull`,
  `Channel.toPull`, `Channel.unwrap` (lazy: runs on the first pull), `Channel.fromPubSubTake` (subscribes inside
  `unwrap`), `Stream.runIntoQueue`, `Stream.fromQueue`, `Schedule.exponential`, `Schedule.min`, `Schedule.spaced`,
  `Schedule.jittered`, `Effect.retry`; `node_modules/effect/AGENTS.md`'s schedule section.
- Decisions 1802, 1889, 0090; the owner's answers on CI's gaps (last comment of
  https://github.com/kamp-us/tea-fabrika/issues/1756); the protocol comment there (ruling 9: "A restart replays the
  entries"); 1811 (OTP for processes).
- Plans: `kalfa-ci-2156-PLAN.md` (D1, D4, "2159 heals it at restart", "the law with two copies is 2159's"),
  `kalfa-ci-2157-PLAN.md`, `kalfa-ci-2164-PLAN.md`, `kalfa-ci-2541-PLAN.md`, `kalfa-ci-2542-PLAN.md`,
  `2937-running-at-PLAN.md` (what it left for 2159, its Findings), and 3004's and 2990's plans on their branches.
- Settled-note search: `rg -il` for "catch up", "list then watch", "supervis", "resubscribe", "backoff",
  "exponential" over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` and the glossary.
  Hits read: `effect-state-and-time.md` (a retry is a named, capped, jittered `Schedule`; time from `Clock`),
  `effect-reach-for-what-ships.md` (retry row), `effect-differences-say-why.md`, 1811, 0007. Nothing settles the
  catch-up's `since`.

## How others do it

- **Kubernetes list-then-watch.** client-go's Reflector lists, then watches from the list's `resourceVersion`; when the
  watch fails it lists and watches again, on a backoff (`tools/cache/reflector.go`, `ListAndWatch`; cited from the known
  design, not re-read for this plan). The pass here is that loop. The one gap: our seam hands nothing from `list` to
  `changes`, so the reader joins first and the list comes after (D4, F1).
- **EventStoreDB catch-up subscriptions.** A reader reads from its checkpoint to the end, then goes live; when dropped
  it subscribes again from its last checkpoint. Here the "checkpoint" is not stored: it is folded from the Ledger each
  pass (the oldest running seat), so a restart and a dropped `changes` are one case.
- **Erlang/OTP.** A supervisor restarts a child, and the child's `init` rebuilds its state; a slow start uses
  `handle_continue`, so `start_link` returns quickly and the catch-up is the first message the process handles. The
  layer here returns once the reader has joined, and the catch-up runs first in the fiber. Unlike OTP's restart
  intensity, the retry never gives up (D2).
- **Elm.** A subscription is declared, and the runtime re-subscribes; the model is rebuilt from messages. CI's state is
  already a fold (`Slots`), so the pass keeps no state of its own.
- **Optimistic concurrency.** Decision 0090: read, decide, append with `expectedRevision`, read again on a conflict
  (EventStoreDB's expected-revision append). `CI.ts` already does this for every `Seated` (C4). The two-copies law
  proves it with two real copies.

## What is already built, and what is not

| Acceptance line                                                                    | On main                                                                                                                                                                                                | This plan                                                                                                                                                     |
| ---------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Replay, `list(since)`, write each missed ending once                               | Replay yes (every call folds). No `list` call anywhere in `CI.ts`.                                                                                                                                     | C12, product change. `since` per D1.                                                                                                                          |
| An ending already on record is not written again                                   | Yes for `changes`: the `Running` check, and one id per ending (C10, N2).                                                                                                                               | C12 (av) holds it for `list` too.                                                                                                                             |
| Two copies never both seat into the last slot, each build started on the host once | The mechanism is there (`seat` passes `folded.head`; a resend is answered first). Shown with rivals on one copy (C4).                                                                                  | C13 with two real copies. No product change expected.                                                                                                         |
| Every append that seats or cancels passes `expectedRevision`                       | Every `Seated` does (C4 checks it). CI sends no cancel of its own: a `Canceled` today is a person's cancel the host reports, a fact that chooses nothing, kept like `Ended` with no expected revision. | C13 checks every `Seated` of both copies. The cancel half lands with CI's own cancel, 2158; its plan must pass `expectedRevision` (a comment on 2158, below). |
| A seat with no build on the host is started once at restart                        | No.                                                                                                                                                                                                    | C14, product change.                                                                                                                                          |
| A failed `changes` is read again, the gap filled from `list(since)`                | No: the fiber logs and stops (2156's D4).                                                                                                                                                              | C15, product change.                                                                                                                                          |
| Span `ci.catchUp` with the facts it wrote                                          | No.                                                                                                                                                                                                    | S3.                                                                                                                                                           |

"Seat" is the glossary's word; the ticket's "admit" is on Seating's `_Avoid_` line, so the plan, the code and the
laws say seat.

## The shape

All in `kalfa/ci/src/CI.ts`. `Slots` does not change: its fold stays a pure value over facts, `Equal` across
restarts (C9), and a time CI must not decide on stays out of it. The time lives in the layer's own `Folded`.

```ts
// sketch
/** What a fold gives: the slots, the requests on record by id, when each seat was kept, and the head read. */
interface Folded {
  readonly slots: Slots;
  readonly requests: ReadonlyMap<string, typeof Requested.Type>;
  /** The Ledger's `arrivedAt` of each `Seated` entry, by build: the earliest an ending of that build can carry. */
  readonly seatedAt: ReadonlyMap<BuildId, number>;
  readonly head: Revision;
}

// `step` sets seatedAt when the fact is Seated: entry.arrivedAt. Nothing else reads the entry's time.

/** Where a catch-up lists from: the whole second the oldest running build was seated in, or none when nothing runs. */
const since = (folded: Folded): Option.Option<DateTime.Utc> =>
  Option.map(
    Arr.min-of(running builds of folded.slots, mapped to folded.seatedAt), // sketch: none when no build runs
    (millis) => DateTime.startOf(DateTime.makeUnsafe(millis), "second"),
  );

/** The retry a failed pass waits on: exponential from 1 second, at most 30, jittered (D2). */
const catchUpRetry = Schedule.min([Schedule.exponential("1 second", 2), Schedule.spaced("30 seconds")]).pipe(
  Schedule.jittered,
);

// `ended` (today's) becomes `keep`: same Running check and append, and it answers whether it appended.
const keep: (change: HostEnded | HostCanceled) => Effect.Effect<boolean, CiRefused | CiUnavailable>;

const catchUp = Effect.fn("ci.catchUp")(function* () {
  const folded = yield* fold;
  const from = since(folded);
  // nothing runs: no host call; the span says 0, 0, 0
  const listed = Option.isSome(from) ? yield* host.list(from.value).pipe(Effect.mapError(unavailableHost)) : [];
  const onHost = new Set(listed.map((each) => each.build));
  // Heal first, from the fold before any keep: a running build the host does not list was never started (0083).
  const missing = running builds of folded.slots whose build is not in onHost; // sketch
  for (const work of missing) yield* start(work).pipe(Effect.mapError(unavailableHost)); // its own ci.start span
  let facts = 0;
  for (const change of listed) if (change is HostEnded | HostCanceled && (yield* keep(change))) facts += 1;
  yield* rounds.pipe(Effect.catch(warn)); // as the fiber does after a keep: a failed round is a warning
  yield* Effect.annotateCurrentSpan({ "kalfa.ci.facts": facts, "kalfa.ci.started": missing.length,
    "kalfa.ci.listed": listed.length, ...(from is some ? { "kalfa.ci.since": DateTime.formatIso(from) } : {}) });
});

const pass = (joined: Deferred.Deferred<void>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const queue = yield* Queue.unbounded<HostBuild, HostError | Cause.Done>();
      yield* Stream.runIntoQueue(host.changes, queue).pipe(Effect.forkScoped);
      yield* Effect.yieldNow; // D4: the reader joins before list runs
      yield* Deferred.succeed(joined, undefined); // the layer returns once the first reader has joined
      yield* catchUp();
      yield* Stream.fromQueue(queue).pipe(Stream.runForEach(onChange)); // today's fiber body: HostRunning skipped
    }),
  );

// In the layer, in place of today's fork:
const joined = yield* Deferred.make<void>();
yield* pass(joined).pipe(
  Effect.tapError((error) => Effect.logWarning("ci: the catch-up or the host's changes failed; trying again", error)),
  Effect.retry(catchUpRetry),
  Effect.forkScoped,
);
yield* Deferred.await(joined);
```

Calls this sketch makes, each mine to decide (one line each):

- `since` reads `Folded`, not `Slots`: the time is the Ledger's, and 1802 makes `Slots` an exported promise; keeping it
  out keeps C9's `Equal` and every `Slots` law as they are.
- Heal from the fold before the keeps, so a build a round seats during the catch-up is not "missing": its seater
  starts it. A start of a build that is on the host after all is a find (H1), so a wrong "missing" costs one call.
- Heal only builds `list` did not give (80%), not every running build: GitHub calls cost rate limit, and C14 holds it.
- The layer waits for the first reader to join, not for the first catch-up: a slow or failing `list` never blocks the
  layer (OTP's `handle_continue`). Every law that builds a layer and then ends a build keeps today's ordering.
- `onChange` is today's body: `HostRunning` skipped, `keep` then `rounds`, each failure a warning and read on (D3, C10).
- A `BadRow` makes every pass fail, so it warns every 30 seconds: correct, since a retry never helps there and the
  README already tells a caller so.
- `Queue` and `Deferred` are Effect's own; no helper is written.

## One value traced

Settings: one slot. Ledger clock and host clock are the same `Clock`.

1. 10:00:00.400: `request(r1)`. `Requested` kept, then `Seated(build:r1)` with `expectedRevision` 1, `arrivedAt`
   10:00:00.400. The host starts `build:r1` (H5: its `at` is in the second 10:00:00).
2. 10:01:00: the old layer's `changes` fails. Today: one warning, fiber stops. (This is class (ay).)
3. 10:02:13: the host ends `build:r1`, `passed`. Nobody keeps it.
4. 10:03:00: another writer keeps `Requested(r2)`; it waits, since `build:r1` holds the slot.
5. 10:04:00: the process restarts; the new layer forks its pass. The reader joins; the layer returns.
6. `catchUp`: the fold has `build:r1` running, `seatedAt` 10:00:00.400, so `since` = 10:00:00.000.
   `list(10:00:00Z)` gives `[HostEnded build:r1 at 10:02:13]`. Heal: `build:r1` was listed, so no start. Keep: the
   fold holds it running, so `Ended(build:r1, {check: passed})` is appended under `child("ended", build:r1)`; 1 fact.
   Rounds: `build:r2` is seated with the new head and started.
7. Span `ci.catchUp`: `kalfa.ci.facts` 1, `kalfa.ci.started` 0, `kalfa.ci.listed` 1, `kalfa.ci.since`
   `2026-...T10:00:00.000Z`. `ci.seat` and `ci.start` of `build:r2` are its children.
8. With "the newest time on record", step 6 lists from 10:03:00, `list` gives nothing, and `build:r1` runs for ever
   with `build:r2` waiting behind it (D1).

Two copies, one slot free, traced for C13 (az): copy B keeps `Requested(r2)` (revision 1) and folds (head 1). Copy A
keeps `Requested(r1)` of a higher class (revision 2), folds (head 2), seats `build:r1` with expected 2: kept at 3, and
starts it. B's held seat of `build:r2` is let go: expected 1, head 3, `RevisionConflict`. B folds again: `build:r1`
runs, no slot free, nothing seated. The host ran `build:r1` once. In (ba) both fold head 2 and both pick `build:r1`;
the second append is the Ledger's resend (answered before the revision check), both call `start`, and the host's
find-or-start runs it once (H1).

## Generators

Each class is drawn in `kalfa/ci/src/CI.test-support.ts`, named there by its letter. Each guard the change adds gets a
class that passes every earlier check and reaches it.

- **(au) endings while CI is down.** An old layer plays 1 to 4 requests over 1 to 3 slots, then closes. While no
  layer runs, each running build is drawn to end (a drawn report), be canceled, keep running, or end after the new
  layer has joined. Every scene has one of each of the four across its runs; one scene ends nothing. Reaches: the
  `list` call, the `Running` check on listed endings, the reader that joined while a build ran.
- **(av) repeats.** An ending of (au) is given by `list` and again on `changes` (`sayingHost`), 1 to 3 times, and an
  ending kept before the restart is given by `list` again. Reaches: "written once" for the list path.
- **(aw) extras from `list`.** The host runs a build CI never asked for (running, and ended), and ends a build CI
  holds as waiting (the host started it itself, as C10's (y) does). Reaches: the `Running` check on list results, and
  the heal's "listed" set (an extra is never started).
- **(ax) a seconds host.** A `BuildHost` wrapper over the memory host that gives every change's `at` floored to its
  whole second, in `list` and `changes`, as H5 allows and GitHub does. The seat lands at x.001 to x.999 ms and the
  build ends in the same second while CI is down. Reaches: the floor in `since`.
- **(ay) a newer fact than the missed ending.** The old layer's `changes` fails (`fail("changes", ...)`), a running
  build ends, then another writer's `Requested` lands 1 to 60 seconds later, then the restart. Reaches: "oldest running
  seat", against "newest time on record".
- **(az) two copies, different choices.** Two `CI.layer`s over one memory ledger and one memory host, 1 to 3 slots with
  exactly one free. Copy B keeps a request and folds; copy A keeps a request of a higher class and seats it; B's seat
  append is held (a `Deferred` in B's ledger wrapper) until A's `Seated` is kept, then let go. Reaches: the
  `expectedRevision` on B's seat, and the read again after the conflict.
- **(ba) two copies, the same choice.** Both copies fold the same head (both held until both have folded) and seat
  the same build. Reaches: the Ledger's resend, and the host's find-or-start through CI.
- **(bb) seats with no host build.** 1 to `slots` builds whose `start` failed after their `Seated` was kept
  (`fail("start", HostError)` during a request and during the fiber's round after an ending), mixed with 0 to 2
  running builds the host has, and one whose ending is also missed. Then the old layer closes and `start` answers
  again. Reaches: the heal, and "only what `list` did not give".
- **(bc) `changes` failing.** While a layer runs, `changes` fails, then keeps failing for 0 to 2 more passes
  (`fail("changes")` held while the law moves the `TestClock` past each retry), with 0 to 3 endings of running builds
  made while it fails; then it answers again and 1 more ending follows. Reaches: the retry, the list after the
  re-join, and the wait between passes.
- **(bd) `list` failing.** A pass's `list` fails 1 or 2 times (`fail("list")`), then answers; an ending was missed.
  Reaches: a pass that fails before it keeps anything.

## Laws

All are tests over the memory host and a memory ledger, 100 runs at the shared seed, `TestClock` only, in memory on
every pull request. None is host-only. No lint or type law: nothing here is a shape of code, and the types of `CI` and
`CI.layer` do not change (T4, T5 stand).

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Kind | Classes                  | Plant: the wrong rule that turns it red                                                                                                                                                                                                                                                                                                            | File                              |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---- | ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- |
| C12, catch-up at start: after an old layer closes and the host ends, cancels or keeps running its builds, a new layer keeps each ending and cancel of a build it holds as running exactly once (`Ended` with the host's report, `Canceled` by person), keeps none for a build it does not hold as running, leaves a still-running build `Running` and keeps its later ending from `changes`, seats the next waiting builds, and `endings(none)` then gives 1 to k with no gap; with nothing running it asks the host no `list` | test | (au) (av) (aw) (ax) (ay) | (1) no catch-up, today's code: (au) red. (2) `since` = the newest `arrivedAt` on record: (ay) red. (3) `since` with no floor to the second: (ax) red. (4) keep a listed ending without the `Running` check: (aw) red. (5) list from the layer's start time (`DateTime.now`): (au) red. (6) list even when nothing runs: the "no `list`" check red. | `kalfa/ci/src/CI.catchup.test.ts` |
| C13, two copies: two layers over one ledger and one host, the second copy's read made before the first copy's seat lands, never hold more running builds than `ci.slots` at any revision of the stream; the stale seat ends `RevisionConflict` and is never kept; every `Seated` either copy appended named the head it read; the same choice from both is one entry; the host's `list(epoch)` holds each seated build once and `changes` reported it running once                                                             | test | (az) (ba)                | (1) append `Seated` with no expected revision: (az) red. (2) on a conflict, append the same seat again at the new head without folding again: (az) red. (3) start a build when the seat append fails or conflicts: (az) red on the host's list.                                                                                                    | `kalfa/ci/src/CI.copies.test.ts`  |
| C14, a seat with no build is started at restart: each build on record as running that the host does not have is asked `start` once by the new layer, with its commit and its jobs, and then runs on the host once; a running build `list` gave is never asked `start`; a waiting build is never started out of turn                                                                                                                                                                                                            | test | (bb) (aw)                | (1) no heal: (bb) red. (2) start every running build: the "never asked" check red. (3) heal after the keeps, from the fold after them: a build a keep's round seated is started twice (the start count) red. (4) heal by appending a new `Seated`: the Ledger's `IdReused`, red.                                                                   | `kalfa/ci/src/CI.catchup.test.ts` |
| C15, a failed `changes` is read again: when `changes` fails, each failed pass logs one warning, no pass starts before the retry's wait has passed on the clock, a pass after the host answers again keeps each ending made while it failed exactly once, and endings after that come through `changes`; a failing `list` fails the pass the same way; `request` and `get` work throughout                                                                                                                                      | test | (bc) (bd)                | (1) today's stop (D4): (bc) red. (2) join `changes` again without a `list`: (bc) with gap endings red. (3) retry with no wait (`Schedule.forever`): the warning count before the clock moves red. (4) give up after 2 retries: (bc) with 3 failures red. (5) let a `list` failure stop the fiber: (bd) red.                                        | `kalfa/ci/src/CI.catchup.test.ts` |
| S3, the catch-up's span: each pass makes one `ci.catchUp` span with exactly `kalfa.ci.facts`, `kalfa.ci.started`, `kalfa.ci.listed`, and `kalfa.ci.since` when something ran, each the count or time the law expects; a failed pass has `error.type`; a heal's `ci.start` is its child; no body, report or job list in any attribute                                                                                                                                                                                           | test | (au) (bb) (bd)           | (1) name it `ci.catch_up`: red. (2) count every listed change as a fact: (aw) red. (3) leave `kalfa.ci.facts` off a pass that wrote none: red. (4) leave `error.type` off a failed pass: (bd) red. (5) put the report on the span: red.                                                                                                            | `kalfa/ci/src/CI.spans.test.ts`   |
| S1 (amended table only)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | test | as today                 | as today; its span table gains `ci.catchUp`'s keys                                                                                                                                                                                                                                                                                                 | `kalfa/ci/src/CI.spans.test.ts`   |

Laws that stay as they are and must stay green, with why:

- C9 (restart): the new layer's catch-up finds every running build listed (the old layer started them all), writes
  nothing, and starts nothing, so every `get` answers as before.
- C10: a failed keep still logs and reads on (D3); a `changes` failure logs one warning, and its clock never moves, so
  no second pass runs. Its plant "die on a changes failure" still applies.
- C3 and C2 (host calls): a layer over an empty stream has nothing running, so the catch-up asks the host nothing.
- C5 (start after the append): the heal's start is of a build whose `Seated` is already kept.
- H1-H5, G1-G14: no host file changes.

## Files

| File                                    | Change                                                                                                                                                                                                          | Product lines expected |
| --------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/ci/src/CI.ts`                    | `Folded.seatedAt`; `since`; `catchUpRetry`; `ended` becomes `keep` (answers whether it appended); `catchUp`; `pass`; the layer forks `pass` under the retry and awaits the first join; module doc's fiber lines | ~80                    |
| `kalfa/ci/src/CI.test-support.ts`       | classes (au) to (bd): the down-time texture, the seconds host wrapper (ax), a seat hold for one copy's ledger wrapper (az, ba), the failing-start scene (bb), the failing `changes` and `list` scenes (bc, bd)  | 0 (~250 test)          |
| `kalfa/ci/src/CI.world.test-support.ts` | a helper that builds a shared ledger and host, runs an old layer, then a new one (C9's shape, lifted)                                                                                                           | 0 (~40 test)           |
| `kalfa/ci/src/CI.catchup.test.ts` (new) | C12, C14, C15                                                                                                                                                                                                   | 0 (~330 test)          |
| `kalfa/ci/src/CI.copies.test.ts` (new)  | C13                                                                                                                                                                                                             | 0 (~150 test)          |
| `kalfa/ci/src/CI.spans.test.ts`         | S3; `ci.catchUp` in S1's table                                                                                                                                                                                  | 0 (~90 test)           |
| `kalfa/ci/README.md`                    | the fiber paragraph (catch-up at start, read again on a failure, the retry), a "Two copies" paragraph, one row in the core Spans table                                                                          | 0 (~20 prose)          |
| `kalfa/ci/GLOSSARY.md`                  | **Catch-up**, **Copy**                                                                                                                                                                                          | 0 (~8 prose)           |

Not touched: anything under `kalfa/ci/src/github/`, `Settings*`, `BuildHost*.ts`, `MemoryBuildHost*.ts`, `Slots*`,
`Fact*`, `package.json`.

## Size

About 80 product lines, 860 test lines, 30 prose lines; 4 to 6 agent hours. Slices, each lands whole:

1. **Two copies (C13).** Laws only, over today's code: proves what 1889 and 0090 promise. If it is red, the product
   fix is in `rounds` and lands in this slice.
2. **Catch-up at start and the heal (C12, C14, S3, S1's table).** `Folded.seatedAt`, `since`, `keep`, `catchUp`, and
   a single pass at start with no retry yet. README's fiber paragraph and the glossary.
3. **Read again (C15).** `pass` under `catchUpRetry`; README's "stops until a restart" sentence goes.

## Glossary

For `kalfa/ci/GLOSSARY.md`, under "What CI keeps":

**Catch-up**:
What CI does when it starts, and again after it lost the host's changes: it asks the host what changed since the
oldest running build was seated, starts each running build the host does not have, and keeps each ending it missed.
_Avoid_: resync, reconcile, backfill, replay (the Ledger's word for reading a stream again)

**Copy**:
One running CI for a repository. Two copies keep their facts on the same Ledger stream, and the expected revision on
each seat puts them in order, so they never both fill the last slot.
_Avoid_: instance, replica, node, worker, leader

## Follow-ups to file

- **F1. `changes` says when a reader has joined.** The seam gives no signal, so the catch-up lists after one yield and
  hopes the reader joined (D4). Kubernetes hands the list's `resourceVersion` to the watch. A seam change, so the
  owner's call; it also takes the two clocks out of `since` (D5).
- **F2. A failed start is healed without waiting for a pass.** A `HostError` from `start` in `request`'s rounds leaves
  the seat on record with no build until a restart or a failed `changes`; a repeat of the request answers the build
  and runs no round.
- **F3. A failed keep is healed without waiting for a pass.** C10 logs and reads on (D3); the ending waits for the next
  pass. Changing it means amending C10.
- **F4. `list(since)`'s words allow extra builds.** From 2937's Findings: the GitHub host can give a running build
  whose last change is before `since`. The catch-up tolerates extras (class (aw)); the contract's words do not say so.
- **On 2158, a comment, not an issue:** CI's own cancel is a choice, so its append passes `expectedRevision`, as the
  ticket 2159 asks of "every append that ... cancels a build".

## What this cannot tell us

- Whether a real host's reader has joined before `list` runs (D4). The laws run on the memory host, where one yield is
  enough.
- Whether the Ledger's clock and GitHub's agree within a second (D5). Nothing here runs on Cloudflare or GitHub.
- Whether 1 to 30 seconds is a good retry (D2): no data yet.
- Two copies on a `RemoteLedger` over the network: C13 runs on the memory ledger, whose resend and conflict rules are
  the same code as every provider's (`internal/checks.ts`), but no law here crosses a network.
- Nothing in this plan was type-checked; the sketch's `Queue` and `Deferred` calls were read, not run.

## Open questions

None for the owner. Nothing a person sees changes, no paid run, no seam change. For the lead:

- D1: OK to reword AC1 to "oldest running seat", not "newest time"?
- D3: keep C10's log-and-read-on for a failed keep, heal at next pass (F3)?
- File F1 to F4 now, or after this lands?

## Findings

- **3004's plan says class (at) is taken on main.** It is not: the only `(at)` under `kalfa/ci/src` is code
  (`written.charAt(at)` in `kalfa/ci/src/github/Branch.ts:54`, and `(at) =>` in `Translate.ts`). Harmless: 3004 skips
  it and this plan starts at (au). Proof: `rg -o --no-filename "\(a[a-z]\)" kalfa/ci/src | sort -u`.
