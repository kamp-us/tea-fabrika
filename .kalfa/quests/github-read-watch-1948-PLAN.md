# Plan: Watch a GitHub read (#1948)

Add `GitHub.watch` in `kalfa/github`, not in `next/` or today's app. Build the fake-client and clock laws against main. The
wire law for the real client waits for the published conditional GET head from [#1947](https://github.com/kamp-us/tea-fabrika/issues/1947)
(or main containing it). These are two slices of one [#1948](https://github.com/kamp-us/tea-fabrika/issues/1948) change, not
separate PRs. The first slice does not satisfy the ticket on its own. No PR yet; the owner makes tracker and ref writes.

```ts
// Sketch, using the existing Route, Input, Success and Services types.
export const watch: <Op extends AnyRoute>(
  op: Op & Watchable<Op>,
  input: Input<Op>,
  options?: { readonly every?: Duration.Input },
) => Stream.Stream<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>;

// Inside Stream.unwrap: check GET, read every ?? github.poll, and prepare the request once.
// readOnce is a github.call span around the existing read/decoder, returning its value.
Stream.fromEffectSchedule(readOnce(op, request), Schedule.spaced(every)).pipe(Stream.changes);
// Wrap the whole Stream, including the unwrap, in Stream.withSpan("github.watch", ...).
```

## What is settled

- [#1753's answer and rulings](https://github.com/kamp-us/tea-fabrika/issues/1753#issuecomment-7066254129) put `call`, `pages`,
  and `watch` on one Effect client. Ruling 6 leaves rate-limit waits inside `send`; ruling 7 names the settings; ruling 8 puts
  conditional GET behind ordinary reads; ruling 9 and [ADR 0058](../decisions/0058-a-vendor-client-names-no-operation.md)
  leave operation declarations to callers. The built package declares REST routes only. Add no GraphQL entry point, provider
  translation, webhook or refresh input. [ADRs 0047](../decisions/0047-kalfa-is-small-libraries-usable-alone.md),
  [0049](../decisions/0049-kalfa-has-no-fixed-bottom.md) and
  [0050](../decisions/0050-a-vendor-client-is-its-own-package.md)
  keep the client usable alone and imports ranked. No new dependency.
- [The owner's config ruling](https://github.com/kamp-us/tea-fabrika/issues/1839#issuecomment-7087310445),
  [#1948's settings correction](https://github.com/kamp-us/tea-fabrika/issues/1948#issuecomment-7087530715), and
  [ADR 0089](../decisions/0089-a-settings-value-is-plain-data.md) keep settings plain. Follow the current ADR and
  [#2733 plan](github-duration-text-PLAN.md): `Settings.pollInterval` is branded `Setting.DurationText`, finite and above
  zero, default `"30 seconds"`. `GitHubLive.layer` already decodes it with `Schema.DurationFromString` at use and provides
  `poll: Duration.Duration`; `TestGitHub.layer` already provides `poll` with the same default and an override. No settings or
  schema change. `every` is per watch, not another setting. No setting for equality, span names or change suppression.
- [ADRs 0063](../decisions/0063-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md) and
  [0079](../decisions/0079-spans-made-outside-the-app-reach-the-span-log-two-ways.md) keep tracing in Effect, without a
  Telemetry import or exporter. No new domain terms or glossary edits. The [glossary map](../glossary/GLOSSARY-MAP.md) says
  GitHub is not a context. Use GitHub's `ETag`, `If-None-Match`, and `304 Not Modified`, not new names.
- [#1971's mock probe](https://github.com/kamp-us/tea-fabrika/issues/1971#issuecomment-7321223555) is context: it found
  missing watch and delivery seams and checked downstream one-shot reads, not this contract. Do not bring its test driver,
  deliveries, adapter changes, or fixtures here. No #1952 or Job 1 PR work.

## How others do it

- Elm's [Time guide](https://guide.elm-lang.org/effects/time) uses `Time.every` as a subscription the caller can stop. OTP's
  [`start_timer/3`](https://www.erlang.org/doc/apps/erts/erlang.html#start_timer/3) delivers a timeout message to its owner.
  A watch likewise owns its timing and stops with its consumer. This is a client stream, not an app state machine; there is
  no tea model, mailbox or supervisor to add.
- Effect's installed guide (`node_modules/effect/AGENTS.md`, Streams, Schedules, Testing) points to `Stream.fromEffectSchedule`.
  In installed Effect 4.1.3 (`pnpm-lock.yaml`; [package repository](https://github.com/Effect-TS/effect)), `Stream.ts` shows
  that it reads once immediately and uses the schedule for later pulls; `Schedule.ts` shows `spaced` sleeps between reads,
  unlike `fixed`, which aligns to a cadence. `Stream.changes` uses `Equal.equals` (`Equal.ts`): records and arrays compare
  structurally, and Effect values can supply their own `Equal`. Treat decoded snapshots as values, not objects to mutate.
  Reuse those primitives, not new timer, equality or subscriber helpers. The pinned `@effect/vitest` is 4.1.3 and
  `@octokit/openapi-types` is 29.0.1; the current REST date is what `GitHub.apiVersion` says, not the aspirational date in #1753.
- [RFC 9110, §13.1.2 and §15.4.5](https://www.rfc-editor.org/rfc/rfc9110.html#section-13.1.2) defines the conditional GET
  and bodyless 304. [GitHub's conditional request guidance](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api#use-conditional-requests)
  limits the budget claim to a **correctly authenticated conditional request that returns 304**, and to the **primary**
  rate limit. An equal decoded `200`, an anonymous `304`, a missing or evicted ETag, and secondary limits carry no such
  promise here. A mock can prove the client's wire behavior, not GitHub's counters.

## Code on main and the build seam

- Read main at `fddb14c5f`: `kalfa/github/src/GitHub.ts`, `internal/Check.ts`, `GitHubLive.ts`, `internal/login.ts`,
  `Settings.ts`, `TestGitHub.ts`, and their test seams (`Pages.test.ts`, `GitHub.types.test.ts`, `GitHub.test-support.ts`,
  `GitHubLive.test-support.ts`). The package's root export already points at `GitHub.ts`. `call` and `pages` share `prepare`
  (encode) and `read` (send and decode). `pages` shows `Stream.unwrap`, `Stream.withSpan`, and a `github.call` child per read.
  `Pageable` in `internal/Check.ts` checks a narrow GET route, a success Schema and no bodiless success. Watch needs the GET
  check, not paging's body restrictions: preserve `Success<Op>` even for text, `Option` and `void`. Use the nearby fail-closed
  type pattern for widened or mixed routes, with a GET guard at consumption before any send for callers who bypass types.
- On main, `read` refuses 304 as `GitHubError` with an `Undecodable` answer; `GitHubLive.send` does not add `If-None-Match`.
  Keep watch on the same `prepare` and `read` path as `call`. Compare decoded values, not response bytes, headers, ETags or
  status. A fresh representation can differ without changing what the caller reads. Do not implement a 304 branch, remember
  validators, change cache keys or add a cache to the fake in this ticket. The published #1947 code must supply ordinary
  reads with the remembered answer through the same decode path, so a 304 is silent after the first value without any special
  watch rule. Re-read that public source at the gate to confirm the seam; if it does not hold, stop and report the upstream gap.
- `TestGitHub.answer` invokes its callback on each send. Close over test-local state, change it while one subscription stays
  open, and let the real decoder read each synthetic reply. Do not rebuild the Layer or invent a fake setter. For typed
  service failures use `observedWith`; `recordedRun` runs the real fake or live Layer under the existing recording tracer.
- One watch subscription has one `github.watch` span; the initial read and each later logical read get one immediate child
  `github.call`, even if the value is suppressed or the read fails. Rate-limit resends inside `send` do not become watch
  repeats. Keep method, route template and response status at the existing boundaries. No filled path, query values, response
  data, ETag value or credential in the span or its rendered failure. No extra child on input refusal before send.
- Implementation calls: pull-driven `Schedule.spaced` means wait one interval after a read finishes while the consumer is
  pulling, not concurrent or catch-up polls (95%, matches the setting description). Decoded structural equality with
  `Stream.changes` (98%, follows #1753's changed answer, with no comparator API). Reuse Effect's `Duration.Input` for `every`
  (95%, matches the fake's `poll`); resolve omission to service `poll`. Reject an invalid, non-positive or infinite effective
  interval before any send as a caller defect, like a non-GET that bypassed the types, so no zero-time busy loop or silent
  infinite sleep; use `Duration.fromInput`, `isPositive`, and `isFinite`, and no new typed failure (90%). One child for the
  initial read as for `pages` (95%). No owner design question needed.

## Trace one value

A caller declares `GET /repos/{owner}/{repo}` with an answer `Schema.Struct({ id: Schema.Int })` and starts a watch with no
`every`. On an empty remembered-answer store, the read at time zero is an ordinary GET. A `200` with `{ id: 10 }` and ETag
`"a"` emits `{ id: 10 }`. At 30 seconds the same GET carries `If-None-Match: "a"`; a `304` yields the remembered decoded
answer internally, but the stream emits nothing. A later `200` with `{ id: 11 }` and ETag `"b"` emits `{ id: 11 }`. The next
repeat uses `"b"`. When the consumer stops, the schedule stops. If a repeat fails first, the values already emitted remain
emitted, the exact typed failure ends the stream, and there is no later read. In the independent fake law, the repeated
`200` is newly decoded and equal; it proves suppression, not conditional GET.

## Laws

Write laws first, see red, then run them against the build. Plant the wrong rule in product code locally, see the named law
turn red, and remove the plant; a type plant makes the compiler report an unused `@ts-expect-error` or a wrong inferred type.
Use `it.effect` / `it.effect.prop` as in `Pages.test.ts`, `TestClock` from `effect/testing`, and the package's seed. Use scoped
fibers, request and emission observations (e.g. `Deferred`), and `TestClock.adjust`. Check request counts and values at clock
boundaries independently. Bound collections with `Stream.take`, a scripted failure, or explicit interruption; never wait
forever for an expected missing element. No wall-clock sleeps, live HTTP, credentials, Electron or host fixture. No
`*.integration.test.ts` is needed: the HTTP boundary can be replaced in process.

| Law | Kind and slice | Observation and plant |
| --- | --- | --- |
| W1. Watch accepts a read, not a write | Type, 1 | Fixed declarations (the compiler, not runtime random inputs, checks them): a plain GET and a Schema with services infer exact `Success`, `GitHubError \| RateLimited` and `GitHub \| Services`; GET without a declared answer stays `void`; wrong input, write, mixed/widened route, or per-call token options do not compile. Plant: accept `AnyRoute` without the GET constraint; erase `Services<Op>` or broaden the input. |
| W2. Guard before send | Test, 1 | (a) A forced write, valid GET with invalid interval, and valid GET with invalid input each reach their own guard and send nothing. The first two die without echoing values; the last fails with `GitHubError(Undecodable, input)`. Plant: drop GET guard, accept zero/infinity or fall back on invalid override, swallow input failure. |
| W3. First answer, then changes | Test, 1 | (b) Constructing the stream sends nothing. At the untouched clock the real fake gives A, then equal A from fresh data emits nothing, B emits once, equal B emits nothing, and A emits again. Change the callback's source while the same watch runs. Include a changed unselected wire field and reordered record keys, both silent, and a changed selected nested value, emitted. A fixed GET with `void` success checks that the first `undefined` is emitted, not mistaken for no first answer. Plant: delay the first read; compare references or raw bodies; dedupe all history; suppress the first element. |
| W4. Cadence, precedence and stop | Test, 1 | (c) Assert exact requests at the default 30 s, at two generated settings distinct from default, and with `every` distinct from service `poll`. Use `TestGitHub.layer` for the default and fake override path, and the actual decoded `GitHubLive.layer` setting over stub HTTP for the config-to-service path; no 304 in this law. Check immediately before and at a wake. Hold a synthetic reply past an interval to prove there is no overlap or catch-up, then stop after a bounded read and advance through another interval with no send. Plant: hard-code 30 s, ignore `every`, schedule before the first read, or poll in a detached fiber/fixed time grid. |
| W5. Typed failure ends the stream | Test, 1 | (d) First success is observed, then the failed repeat ends with exact `GitHubError` or `RateLimited`, including operation and reason or limit fields, and there is no further attempt after advancing the clock. Include a synthetic invalid 2xx body to reach the real answer decoder. Plant: retry at watch level, swallow the failure, convert it to a defect, or emit a previous answer. |
| W6. Span hierarchy | Test, 1 | (e) One ended `github.watch` and one direct call child per logical read including the first, suppressed and failed; check parent span ID, name, count/status and absence of fixture markers. Also check success after `take` and no child on pre-send input failure. Plant: move `withSpan` inside the poll, make children siblings, only span emitted values, or record the filled request path. |
| W7. Conditional repeat through the real client | Test, 2, gated on published #1947 | (f) Use actual `GitHubLive.layer` and published remembered-answer code over a synthetic `HttpClient`. Record outgoing method, path, query and `if-none-match` at the HTTP boundary. Start with a cold request, then serve `200 A / E1`, `304`, equal decoded `200 A / E2`, changed `200 B / E3`, `304`, changed `200 C / E4`. The GETs to the same resource carry respectively no validator, E1, E1, E2, E3, E3. Values are A, B, C, no failure, no extras. Both 304s count as reads for the child spans; retain #1947's cache-hit evidence as defined there. Plant: route watch through an unconditional read, use the first rather than latest ETag, treat 304 as a failed decode, or emit a value for every fresh ETag. Do not add a parallel watch cache or repeat #1947's eviction, write, or key-isolation laws. |

## Generators

- **(a)** Fixed type-bypass write, and known-good GET input with zero, negative, infinity or unparseable interval. With a
  good interval, generate a bad required GET param or a query value its Schema refuses. This reaches input encoding after the
  two earlier guards. Fixed interval edges are deliberate; changing the size of infinity or zero adds no class.
- **(b)** Generate a pair of distinct decoded values (e.g. selected check-run IDs `n` and `n + 1`) with nested Schema fields,
  two layouts of equal data, and a change to a GitHub field the decoder drops. Make the equality pairs equal by construction.
  Sequence A, A, B, B, A; use the same answer callback with test-local values changing between polls.
- **(c)** Generate positive whole-second intervals different from each other and 30 s, and a synthetic read taking longer than
  the selected interval. Keep the fixed default and just-before / exactly-at boundaries on every draw.
- **(d)** Generate failure placement after at least one valid read, with a later success that must not be read. For each
  draw include a client error, malformed success, and a rate limit over the wait budget (e.g. fake with `longestWait: "0 seconds"`),
  or a stand-in that gives the typed limit. Both errors must reach the stream's error channel.
- **(e)** Feed (b) and (d) through the tracer, with distinct synthetic marks in a filled input and reply. Use (a)'s valid-GET
  input refusal to reach the span before the request, and a fixed `take` for normal completion.
- **(f)** Draw same-resource path/query input, distinct quoted validators, and distinct decoded A/B/C with a projection that
  drops a field in the equal 200. Keep the ordered 200/304 cases fixed so each draw exercises cold, remembered and replaced
  validators. Use a fresh layer/store per draw. Supply a replacement `HttpClient.make` with recorded requests and
  `HttpClientResponse.fromWeb`; use a reserved `.invalid` host and an `auth: "none"` route. If the live Layer still requires a
  `Login.Token` descriptor, use an inert empty `Redacted` value, never sent, and assert no Authorization header. No key,
  token source, fetch Layer, or network fallback. Read settings through their real Schema, with any additional required
  field taken from the published #1947 defaults, not guessed from a local ref.

## Files

These are proposed build files, not edits made by this plan.

| File | Slice | Product lines expected | Why |
| --- | --- | ---: | --- |
| `kalfa/github/src/GitHub.ts` | 1 | 45–85 | Public watch, narrow read guard, schedule and stream span reusing `prepare` and `read`. |
| `kalfa/github/src/internal/Check.ts` | 1 | 5–15 | Route-name type check and readable refusal, next to `Pageable`. |
| `kalfa/github/src/Watch.types.test.ts` | 1 | 0 | W1, separate from the large route type suite. |
| `kalfa/github/src/Watch.test.ts` and `Watch.test-support.ts` | 1 | 0 | W2–W6 and their small generators and clock harness. |
| `kalfa/github/README.md` | 1 | 15–25 prose | Usage, decoded equality, first read, spacing, failures and spans. Do not claim the wire law passed before slice 2. |
| `kalfa/github/src/WatchConditional.test.ts` | 2 | 0 | W7 over the published live conditional-read seam; reuse test support, not a new product seam. |

## Size

1. Fake-client and clock slice: six files, about 50–100 product code lines, 15–25 documentation lines and 200–350 test
   lines, 2–4 agent hours. Run `nice -n 15 pnpm exec vitest run kalfa/github/src/Watch.test.ts kalfa/github/src/Pages.test.ts`
   and `pnpm --filter @kalfa/github typecheck`. The cadence law can use the live Layer with synthetic HTTP before #1947; it
   proves only settings and timing, never conditional reads. Keep the slice complete on main without a #1947 ref, but not
   ready to merge or close #1948 by itself.
2. Published-stack slice: one more test file, about 80–130 test lines, 0 expected product lines, 1–2 agent hours. Before
   beginning, identify the owner-published #1947 head or its merge on main and record the public URL and SHA in build
   evidence. Never read from, stack on, or publish an unpublished local #1947 ref. Run the new wire law with the other watch
   laws, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/github`, and the repo's affected and lint checks.
   Use only the package's non-integration test target; the existing live integration test makes real GitHub requests and is
   out of bounds. Report the full synthetic result and do not infer hourly budget savings from it.

These are build effort estimates, not dollar estimates. This planning step is one bounded run, no install, no probe builds,
no paid follow-up or tracker/ref writes. Dollar cost is unknown without billing data; token counts alone do not establish it.

## Findings

- #1947 is still open and is the native blocker on #1948. The commit link in its [checkpoint comment](https://github.com/kamp-us/tea-fabrika/issues/1947#issuecomment-7322012960)
  returned HTTP 422 from the public commits endpoint during this read; no corresponding open PR was found. Neither a comment
  nor a mock probe is evidence of a published conditional GET head. This plan does not say when that head will be available.
- The source and synthetic laws cannot tell us how any particular real GitHub route emits validators or charges traffic. The
  budget qualification comes from GitHub's documentation, not an experiment or a product/test call.
