# Code hosting: snapshot inputs on memory (#1959)

**Draft only. A caller with only `CodeHost` cannot build `ChangeRequests.snapshots` over `watch` at this base.** Add
tests of the existing memory reads at the newest-commit handoff, not a snapshot implementation. Keep
[#1959](https://github.com/kamp-us/tea-fabrika/issues/1959) open and stack on [draft #3138](https://github.com/kamp-us/tea-fabrika/pull/3138)
at [`5711c009b`](https://github.com/kamp-us/tea-fabrika/commit/5711c009bc7041d330de9f72988cdc175ad58964). Main for this
comparison is `fddb14c5f`. This is `kalfa/codehost`, not `next/packages/libfabrika/src/codehost`, the frozen version, or
the Job 1 bot.

```ts
// Shape only. The line in the middle is a test observation, not a new stream API.
watch(Read.Read.changeRequest(id)); // /memory: Option<ChangeRequest>
// Observe the request at B, then read checks for B before posting any B checks.
watch(Read.Read.checks(id.repository, observed.newest)); // /memory: CheckSet
```

## Known way and scope

[Elm subscriptions](https://guide.elm-lang.org/effects/) receive outside messages for declared interest; [OTP event
handling](https://www.erlang.org/doc/apps/stdlib/gen_event.html) dispatches an event to registered handlers. Here there
is no Elm component or OTP process to add. Effect's scoped subscriptions are the existing mechanism. The
[owner-confirmed protocol](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440) sketches
`switchMap` from the change request to a fresh `zipLatest` of its review and newest-commit check watches. In pinned
Effect 4.1.3, `Stream.switchMap` interrupts the previous child by default, and `Stream.zipLatest` waits for each input's
first answer before using its latest values. A fresh join avoids carrying the prior check answer into a new commit's
join; it does not establish a common host revision for independently sampled reads. Neither operator supplies the
missing public watch.

[0060](../decisions/0060-delivery-lands-with-git.md) makes Code hosting an observer, not the lander.
[0071](../decisions/0071-delivery-moves-a-change-requests-branch-so-the-host-shows-it-merged.md), as changed by
[0082](../decisions/0082-deliverys-wait-for-the-host-never-blocks-a-landing.md), puts the optional wait at the Delivery
caller, not in Code hosting. No new setting: use the existing `most` guard and no stream deadline. The [Delivery input
to #1755](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7069940582) puts branch eligibility, draft
refusal, review carry and required check names in Delivery, not the values it reads.

**Scope call (99%): memory evidence now, public cut later.** Keep adapter entry points and dependencies as built
([0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md),
[0048](../decisions/0048-each-adapter-is-an-entry-point.md), [0049](../decisions/0049-kalfa-has-no-fixed-bottom.md),
[0050](../decisions/0050-a-vendor-client-is-its-own-package.md)). Use the existing `@kalfa/codehost/memory` observation
path, not a new helper exported by `/memory` or a mock implementation of `snapshots`. No casts, context-key tricks, raw
host-state inspection, private-cell lookups, nominal `Read` changes, polling, placeholder adapter errors, or writer,
grant, Delivery, bot or lower-draft edits. No owner decision is needed for the evidence-only draft. The public cut needs
a real `CodeHost.watch` backed by both adapters, with [#1957](https://github.com/kamp-us/tea-fabrika/issues/1957) and
[#1971](https://github.com/kamp-us/tea-fabrika/issues/1971) coordinated separately.

## What compiles on the pinned head

| Consumer expression                                                                                                                                                     | Result                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Yield the root `CodeHost.CodeHost` and `get` each of `Read.Read.changeRequest(id)`, `Read.Read.reviews(id)` and `Read.Read.checks(id.repository, changeRequest.newest)` | Yes. The answers are `Option<ChangeRequest>`, `ReviewList` and `CheckSet`, with `ReadError`. Exact type assertions also passed for a one-shot effect that maps `None` to `new NoSuchChangeRequest({ id })`, and for `Stream.fromEffect` of that effect. That stream can have the ticket's static type while emitting at most once from separate reads. It is not the ticket's behavior. |
| `host.watch(Read.Read.changeRequest(id))` on the yielded `CodeHost`                                                                                                     | TS2339. [`CodeHost.ts`](../../kalfa/codehost/src/CodeHost.ts) and `make` expose only `get`. Both the memory layer and [`/github`](../../kalfa/codehost/src/github/CodeHostGitHub.ts) build that service with `make`. The lower diff adds no root or GitHub method.                                                                                                                      |
| `/memory`'s `watch(Read.Read.changeRequest(id))`                                                                                                                        | Yes, with `Stream<Option<ChangeRequest>, ReadError, MemoryHost>`. Assigning `/memory`'s generic `watch` result to `Stream<A, ReadError, CodeHost>` fails TS2375: the environment is `MemoryHost`, not `CodeHost`. Providing only `CodeHost` does not discharge it.                                                                                                                      |
| `Read.Read.snapshot(id)` or `ChangeRequests.snapshots(id)` from the root                                                                                                | Both fail TS2339. [`Read.ts`](../../kalfa/codehost/src/Read.ts) has four typed constructors, a private constructor and private `#from`; it gives no composite read. [`ChangeRequests.ts`](../../kalfa/codehost/src/ChangeRequests.ts) exports operations for writes and finding, not snapshots.                                                                                         |

Checked against the actual package export map with a disposable, off-tree strict project extending
`kalfa/codehost/tsconfig.json`: `pnpm exec tsc --pretty false -p <scratch>/tsconfig.json`, Node 26.13.0, TypeScript
`7.0.2+effect-tsgo.0.63.0` and locked Effect 4.1.3. Rerun on `5711c009b`: the positive probe passed and the negative
probe produced exactly the four diagnostics above, without suppression or casts. The public gate is unchanged.
`pnpm --filter @kalfa/codehost typecheck` and the four focused baseline test files passed (20 tests). Neither probe
tested a snapshot stream.

## Shape and one observation

```ts
// Deferred public shape, not code or an export in this draft.
type Snapshot = {
  readonly changeRequest: ChangeRequest.ChangeRequest;
  readonly reviews: Review.ReviewList;
  readonly checks: Check.CheckSet;
};

declare const snapshots: (
  id: ChangeRequest.ChangeRequestId,
) => Stream.Stream<Snapshot, Errors.ReadError | Errors.NoSuchChangeRequest, CodeHost.CodeHost>;
```

Use the existing Schema values for the evidence. The request already carries `target` and its `_tag` (`Draft`, `Open`,
`Merged`, `Closed`); do not add a second draft field. Reviews can refer to earlier commits and keep their own commit and
host order. `CheckSet` means the newest check of every exact name, not every historical execution, and carries no
requiredness. `Read.from` still enforces `most` before folding, with `TooMany`, never truncation. No new word or
glossary edit: _snapshot_, _newest commit_ and _check set_ are already defined in [the
glossary](../../kalfa/codehost/GLOSSARY.md).

Trace the memory handoff: hold commits A and B in the target repository. Observe the request at A and A's passing check.
Use `MemoryHost.update` with `point` to move the source branch and `change` to publish the same request id at B. `point`
changes a branch pointer only; it does not update the held change request. **Pull the request at B, then open and pull
its check watch before posting B checks.** It must return a freshly read empty `CheckSet`, not A's passing check. Empty
for a held commit means the read succeeded, not that the checks are unread or the commit is missing. Keep the B watch
open. Change A's check, then set B's `build` pending and observe just that B answer, then add B's `lint` and observe
both. Assert each stage before the next write so a final correct B answer cannot hide a stale intermediate. A scope
closes the pulls; no real git command or host is involved.

## Generators

- **(a)** Reuse `reviewCheckScene`, `plainChecks` and `plainReviews` in `ReviewCheck.test-support.ts`. Draw valid ids
  and names. Hold A and B with distinct ids in one repository and B also in another repository. Give A a passing
  same-name check and an old-only name, and the other repository's B a distinct decoy before observing the move. For B,
  include distinct names and an exact-case pair, all four check states across cases, and replace one exact name. Assert
  full expected rows; do not use `CheckSet.from` or `tally` as the test oracle. Seed ordered reviews for the same id,
  including one on A, and a decoy on the same number elsewhere.
- **(b)** From a held request, change only draft state at the same target and commit, then change only the target at the
  same state and commit. Include a valid alternate branch name and a first answer already on that branch; assert the tag
  and target independently.
- **(c)** Use a missing id alongside a live same-number request elsewhere. Include the held-with-no-reviews and
  held-commit-with-no-checks controls, an unheld commit, and a refusal injected on the same request read. Use a valid
  held request for review and check overflow so no earlier lookup can mask `TooMany`. Reuse the existing list limit and
  failure cases where they already cover the path; do not rewrite them.
- **(d)** Fixed schedules, generated values only where useful. Use `Effect.scoped`, `Stream.toPull` with single-item
  chunks, or a `Deferred` first-observation barrier with a scoped fiber. For elapsed time use `TestClock`, not real
  sleeps. Read through a known later B update as a sentinel for skipped A-only changes, and assert every observed item
  rather than using an absence window or inspecting the host cell.

## Laws

| Law                                                                                                                                                                                          | Holds by                                                                                                                                                                                                                                                            | Plant that turns it red                                                                                                                                                                                                                 |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| MS1. At the observed A-to-B change, B's first check read excludes A and other-repository B; neither an A-only write nor the mere presence of A's checks alters B's stream.                   | Synthetic memory test, (a), (d). Observe B and its successful empty check set before the first B check write. After an A-only change, pull through the next expected B result on the same B subscription.                                                           | In memory `readsFrom.checks`, use the earlier commit or ignore repository; or have watch hand a B answer one of the other targets' check sets. The first checkpoint or next pull disagrees, even if the last B result would be correct. |
| MS2. The same-id request observation gives the actual target branch and draft state without a caller readback. The review read gives ordered answers for that id, including earlier commits. | Synthetic memory test, (a), (b), (d). Match the schema tags and assert expected target independently.                                                                                                                                                               | Reuse the previous request on a same-id update, force the target to main, turn a draft into `Open`, index reviews by number only or strip older-commit answers.                                                                         |
| MS3. A missing id produces `None` on the single-request watch; missing reviews and checks are typed refusals, not empty lists. An injected request failure is still that failure.            | Synthetic memory test, (c), using a new scoped consumption for each failure. These are input facts, not a `NoSuchChangeRequest` snapshot law.                                                                                                                       | Substitute a same-number request from elsewhere, collapse the missing review/check refusal or injected read error to success, or confuse a held empty commit with an unheld one.                                                        |
| MS4. Keep every latest exact check name, including pending/failed/none, with no required-name filter. Keep the existing list limit.                                                          | Synthetic memory test, (a), (c); existing CW3/RC5 stay unchanged. Check the whole B answer after its staged additions and replacement.                                                                                                                              | Omit a check by state or name, lower-case a name, retain an outdated same-name result, or truncate instead of failing `TooMany`.                                                                                                        |
| MS5. The existing memory watch remains live during caller-controlled waiting.                                                                                                                | Synthetic memory test, (d). Start the B watch, witness its empty first answer and a still-open consumption, advance `TestClock` past the 0082 default, then set a B check and receive it on the **same** consumption. A test-runner guard is not a stream deadline. | Add an internal `Stream.timeout` at 0082's default, complete after the initial value, or stop publication to the same subscription before the later check.                                                                              |

No new lint rule. Keep the existing CW1/CW7 type laws, package exports, and all lower test assertions and thresholds.
The plants name the breaks these tests must detect; do not edit lower source to run them. For the handoff law, a
disposable test-only probe can ask for A at the B checkpoint and show the unchanged expected B result rejects it.
Distinguish that probe from a product mutation. No host-only laws or live test: the assertions use only synthetic
`MemoryHost` controls and reads.

## Files

| File                                              | Work                                                                                                                                                                                         | Product lines expected |
| ------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------: |
| `.kalfa/quests/kalfa-codehost-1959-PLAN.md`       | Plan and boundary evidence.                                                                                                                                                                  |                      0 |
| `kalfa/codehost/src/MemorySnapshotInputs.test.ts` | Staged input observations on the existing memory layer. Use existing fixture helpers and keep any driver local. No new `/test` export: there is no snapshot call to run as a shared law yet. |                      0 |

## Size

1. One evidence-only slice after plan review: one test file, about 110–170 test lines, 1–2 agent hours including red
   proof and validation. Format only touched files. Run the new file with `MemoryWatch.test.ts` and
   `MemoryReviewCheck.test.ts`, then package tests/typecheck and full `pnpm lint`. Report the pinned parent separately
   from the upper diff. Do not claim a generic snapshot build or close #1959.

## Findings

- **The public invariants are still open.** No snapshot stream exists here, so no test can witness its
  `NoSuchChangeRequest` failure, its emission ordering, its deadline behavior, or its `codehost.snapshots` span. A
  future snapshot maps the single-request `None` to the existing `NoSuchChangeRequest({ id })`; do not map a typed read
  failure to absence.
  [0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) and
  [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md) still require the future
  operation's one safe span and no Telemetry import. `codehost.watch` spans are not that proof. The synthetic clock test
  guards a concrete finite delay, and source inspection shows no timeout in `MemoryHost.watch`; neither proves that an
  unbuilt stream has no deadline.
- **Commit matching is not an atomic snapshot guarantee.** `Read.checks` chooses a repository and commit, but its
  `Check` rows expose only name and state; `Read.reviews` is keyed by id and has no shared observation token with the
  request or checks. For example, a caller can read the request at A, the host can move to B and add a review, and the
  caller can then read the new review and checks for A. Those independent answers do not demonstrate a tuple from one
  host instant. `/memory` evaluates each individual watch item against one observed `Host`, but separate watch
  subscriptions do not expose that identity to a consumer. The evidence proves observed B's check read uses B, not that
  an unbuilt join waits for that read, excludes buffered results after a switch, or reads all three at one host instant.
  A successful empty set is a read; do not add a wait for the first posted check or reinterpret unheld/refused as
  pending.
- **The lower baseline is still a draft, not public watch.** Since [the review of
  `fa87c2d4e`](https://github.com/kamp-us/tea-fabrika/pull/3138#issuecomment-7320423332), the lower draft added terminal
  failure and source release via `Stream.catchCause(Stream.failCause)`. Its tests now cover the same pull after failure,
  release before the caller exits scope, open/close/post-check publication, and list/review span safety. These are
  lower laws, not new MS3 cases or a merge verdict. At the new pin the GitHub adapter still uses guarded gets, and the
  client root [`GitHub.ts`](../../kalfa/github/src/GitHub.ts) exports `call` and `pages` but no `watch`. Do not infer
  shipping watch support from its poll setting or the settled sketch. No edits to the lower draft, client, or tracker
  are in this slice.
