# Code hosting: watch a read (#1957)

**Draft scope: prove the watch contract on `/memory` and put its laws in `/test`. Do not close [#1957](https://github.com/kamp-us/tea-fabrika/issues/1957) with this slice alone.** The settled public `CodeHost.watch` still needs a staging decision. Keep the root service and GitHub layers as they are rather than advertising a watch they cannot perform. Base: `fddb14c5fe7fc951d49bce26d948ff3eaef515c9`.

## Where the public cut stops

The owner-confirmed [#1755 protocol](https://github.com/kamp-us/tea-fabrika/issues/1755) puts required `get` and `watch` on `CodeHost`. [0060](../decisions/0060-delivery-lands-with-git.md) leaves Code hosting reporting host state, not landing it. At this base, `src/CodeHost.ts` has only `get`; both `/memory` and `/github` build that service with `CodeHost.make`. [#1955](https://github.com/kamp-us/tea-fabrika/issues/1955) and [#1970](https://github.com/kamp-us/tea-fabrika/issues/1970) are merged. The four reads are one change request, a filtered list, reviews and checks. Nothing in this cut adds the two later reads from the protocol sketch. [#1971](https://github.com/kamp-us/tea-fabrika/issues/1971) owns live GitHub watch.

**Staging call (95%): split out the mock-only draft.** The [#1955 plan](./kalfa-codehost-1955-PLAN.md) and [f4c4bb99b](https://github.com/kamp-us/tea-fabrika/commit/f4c4bb99b33a86749fd69b496a1a0091467a2653) did stage required GitHub read slots: the unwired reviews and checks returned `HostRefused({ reason: "denied" })` after the existing read guard. Its fake test saw zero requests and `denied` for unscoped/allowed reads, `grant` for a wrong repository/action. [4f8af641](https://github.com/kamp-us/tea-fabrika/commit/4f8af64109180fb6c7c7a7e50e2c5bd449c320c8) replaced those refusals with actual readers; the grant boundary remained. That was a recorded temporary exception, not a settled meaning for every missing capability. `Errors.ts` and the glossary still say `denied` is the host's own no, `HostUnavailable` means the host could not answer now and retry may help, `HostUnreadable` means the answer cannot be read or does not match the ask, and `TooMany` means a real list crossed its limit. An unwired watch has no host answer, no transient outage and no list. Even a guarded, network-free refusal would advertise a required method that cannot give the initial answer or any changes on GitHub. Empty, never, and one `get` then completion also fail the contract. Do not add an optional method, capability service, default stream, or public error.

**Owner decision:** May #1957 advertise the required public `CodeHost.watch` ahead of #1971 with an explicit temporary GitHub refusal, or must the public method wait until both adapters implement it? Recommend holding the public method (95%): it preserves the settled contract and error meanings, at the cost of landing only the memory proof now. No production fallback is in this draft. If the owner explicitly authorizes one later, revise the plan first: prove it is call-scoped, grant-checked on the exact asked repository, emits no answers and sends no requests, without changing any current `get` path. A passing refusal test is not a passing watch suite.

No network product code or tests, `@kalfa/github` changes, #1952/GraphQL, bot branches, snapshots, grants or webhooks. No new imports across packages ([0048](../decisions/0048-each-adapter-is-an-entry-point.md), [0049](../decisions/0049-kalfa-has-no-fixed-bottom.md), [0050](../decisions/0050-a-vendor-client-is-its-own-package.md)).

## Known way and shape

[Elm subscriptions](https://guide.elm-lang.org/effects/) tie incoming messages to active interest; [OTP event handling](https://www.erlang.org/doc/apps/stdlib/gen_event.html) gives each registered handler its own delivery. Here the consumer is a scoped Effect stream, not a UI machine or another process. Pinned Effect 4.1.3 `SubscriptionRef.changes` uses `PubSub` replay of one plus a live queue, and `Channel.fromPubSubArray` acquires the subscription in scope. `kalfa/ledger/src/MemoryLedger.ts` already uses `SubscriptionRef.modify` with `changes` to keep changes atomic. `kalfa/ci/src/CI.ts` reads each observed value with `Stream.mapEffect`, uses `Stream.changes`, and gives the subscription a lifetime span with `Stream.withSpan` (Effect's stream counterpart to `Effect.withSpan`). Use those pieces, not a get-then-subscribe pair, a poll, or a new registry. No setting: this is memory delivery, with the existing `settings.most` for reads.

```ts
// Sketch: staged /memory export. /test binds the environment in its runner.
watch<A>(read: Read.Read<A>): Stream.Stream<A, ReadError, MemoryHost>

// Settled public target (not added by this draft):
readonly watch: <A>(read: Read.Read<A>) => Stream.Stream<A, ReadError>
```

- **One cell and one read path (95%).** In `src/MemoryHost.ts`, replace the private `Ref<Host>` with a `SubscriptionRef<Host>`. Keep controls and writers modifying the same cell in one step, their results and failure rules intact. Retain opaque controls and capture the same validated settings in that layer. Factor the existing four `Reads` functions over an `Effect<Host>`: use the current cell for `get`, and `Effect.succeed(observedHost)` for each watch item. Run `read.from(reads, settings.most)`, not public `get`, with no cast or dispatch switch. This reuses lookup, exact keys, filtering, folding and limits, and prevents a burst from rereading its final state four times. `Read`, its schemas and `ReadError` stay unchanged.
- **One subscription per consumption (98%).** Acquire lazily, get the current value and then each committed value in order. Compare fully validated answers with `Stream.changes`, which uses `Equal.equals` in pinned Effect. As [#1950's plan](./kalfa-codehost-1950-PLAN.md) and `HostAccount.ts` specify, an account rename alone is equal; the core's change-request list order keeps input order from causing a false change. A freshly allocated equal answer is skipped; A, B, A emits all three. No separate comparator. The first read failure ends that consumption, with its original typed error, even if a later host state answers again. Interruption, early take and failure close the subscription. Two consumers and a rerun have independent positions and equality state. The queue can retain pending in-memory states for a slow consumer; do not add a dropping policy or give this test tool a live retention promise.
- **One safe span per consumption (95%).** Wrap the whole stream with `Stream.withSpan("codehost.watch", …)`, not one span per host state or one around stream construction. Use the existing `kalfa.codehost.read` and `read.attributes`; `Read.from` writes its existing safe found/state/count attributes on that same span. Use `vcs.*` first; no new attributes, answer or error serialization, titles, descriptions, accounts, check names, or secrets. No `codehost.get` child for internal reads and no Telemetry dependency ([0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md), [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md)).

**Trace one answer.** Start `watch(Read.Read.checks(repo, commit))` on a held commit with `ci` pending. Consumption starts the span and reads the replayed host, giving `CheckSet([ci: Pending])`. Set `ci` to an equal fresh pending row, set it passed, then pending again before the next pull. The queued host values yield `Passed` and `Pending` in order, with no duplicate for the equal row. The next `MemoryHost.fail(host, "checks", error)` ends this stream with that error; clearing it afterwards only helps a new consumption. Scope releases the subscription and closes its span.

## Generators

- **(a)** Reuse the existing held request/commit worlds, exact ids and seeded names from `CodeHost.test-support.ts` and `ReviewCheck.test-support.ts`. Exercise all four read constructors: single `None` to `Some` and changed same-id content; filtered list entry/exit and order; review add/dismiss in host order; same-named check state on the asked commit. Include real empty answers and fresh equal nonempty answers. Rebuild a generated request with an account of the same numeric id and a different name, then change its title as a distinct sentinel. Vary an unrelated request, a filtered-out row, another exact repo (including case-only alias), and another commit.
- **(b)** Seed a valid target and branch over each failure from the existing read-error fixtures, preserving reason and hidden cause. Test initially failing and after an answer, then clear before the next pull. Also cross the actual list limit using valid matching rows on each of the three list reads, and use an unheld target for reviews and checks. Witness a real empty held answer separately from failure.
- **(c)** Fixed interleavings, not random schedules: mutate after constructing but before consuming; subscribe two consumers before a burst; stop one by `take`, interrupt a blocked one, reopen the same stream, and build a second layer. Use scoped pulls, `Deferred` or driver barriers; no sleeps, wall-clock polling or racy negative-time assertions. Follow an equal/unrelated change with a different sentinel, and drain through the sentinel to prove absence.
- **(d)** Fixed span paths: normal early end, typed failure, and interrupt. Put distinct synthetic, escapable markers in private read fields and a redacted cause. Use the package tracer and check attribute/event names and values, including JSON forms. No export or network is needed for the check.

## Laws

| Law | Holds by | Plant that turns it red |
| --- | --- | --- |
| CW1. The same `Read<A>` has each of the four exact answer types and `ReadError` | Type, fixed assertions for all four and a wrong argument/forged read case | Widen the result to a union or `unknown`, change the error, or accept a hand-built `Read`. |
| CW2. First answer matches `get`; then give exactly each different answer | Shared test, (a), with expected answers independent of implementation equality | Skip the initial empty answer, compare by object identity, shown account name, or only by request id/check name, apply global distinct to A/B/A, or drop an ordered burst by rereading the cell. Each relevant change must reach a watcher. |
| CW3. Keep the read's target, normalization and list boundary | Shared test, (a), (b) | Ignore the list filter, case-fold a repository, let another commit affect the result, skip normalizing the ordered list, or truncate one of the three lists instead of `TooMany`. |
| CW4. Fail exactly as `get` fails and stop | Shared test, (b), compare the full typed error with `get` at the failing state and retain error payload | Replace a refusal with a successful empty answer, strip its hidden cause, or skip/retry an intervening failure that clears before the consumer next pulls. |
| CW5. Lifecycle belongs to each consumer | Shared test, (c), plus memory-only scoped cleanup test using the private source seam, not a public test control | Capture the initial host on construction, share last answer across consumers/layers, leave a subscription active on take/failure/interrupt, or fail to deliver the first post-subscribe write. |
| CW6. Exactly one lifetime span, safe fields only | Shared test, (d), reusing `traced` and `shown`; assert ends and no nested get span for watch | Span construction only, trace every reread, leak markers in an event or attribute, or leave the span open when canceled. |
| CW7. The draft exposes no unsupported root method | Type, fixed package boundary | Add `watch` to `CodeHost["Service"]` or export the memory watch at the root before the public cut. |

Keep the shared suite independent of `MemoryHost`, using a typed subject with a bound generic watch and only the seed, change and failure controls the laws need. Reuse the `/test` suite registration and `lawsRun` tally, and add a memory runner that asserts every shared law ran. No host-only laws: there is no network or real host. No new domain words for `GLOSSARY.md`; `watch` is the settled operation name, not a new entity.

## Files

Paths below are relative to `kalfa/codehost/`.

| File | Work | Product lines expected |
| --- | --- | ---: |
| `src/MemoryHost.ts` | Switch the private cell, bind the four reads to a supplied host and add the test-only watch. | 35–65 |
| `src/WatchTest.ts`, `src/CodeHostTest.ts` | Shared laws, subject and `/test` registration. | 0 |
| `src/MemoryWatch.test.ts`, `src/MemoryHost.types.test.ts`, `src/Package.test.ts` | Memory driver and lifecycle tests, exact type and package boundary assertions. | 0 |
| `README.md` | Document the test-only memory entry point and explicit public boundary. | 0 |

## Size

1. One mock-only slice, 7 files, 35–65 product lines plus about 180–270 law, runner and doc lines, 2–3 agent hours. Write the laws first and record their plants going red; then implement and run the existing read and memory tests unchanged. Run the focused Vitest paths, affected package test/typecheck and lint in the build step. The public cut needs the decision above; this plan does not authorize it or #1971.

## Findings

No unrelated fix proposed. This slice cannot show GitHub watch support or establish live delivery timing, volume, or cleanup. Its proof is the typed contract, including ordered synthetic memory changes and scoped cleanup, not completion of the public capability.

The F8 context-map law reflects the private controls constructor to make an isolated attacker's host. Keep every F8 assertion and case unchanged, but update its synthetic cell and constructor arguments to match the new private shape. Do not support the old shape in product code.
