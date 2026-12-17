# Plan: read reviews and checks on GitHub (#1970)

```ts
// Sketch: the same protocol, over the existing GitHub layer.
const reviews = yield * host.get(Read.Read.reviews(id));
const checks = yield * host.get(Read.Read.checks(repository, commit));
const byReviewer = reviews.newestPerReviewer();
const tally = checks.tally([Check.CheckName.make("build")]);
```

Wire the two read slots in `@kalfa/codehost/github`. Run the unchanged review and check laws against GitHub JSON through
`@kalfa/github/test`. Write one PR, `Closes #1970`. No writer, new grant, credentials, live integration, Delivery policy, or
changes to the public protocol. This is `kalfa/codehost`, not `next/` or the frozen version.

## Resolved call: when the order could change the answer

GitHub can return a `success` commit status with a time and a same-name `queued` check run with both times null. The
run could have been queued before or after the success. Even when both sources give times, two different states can
have the same recorded instant. A source preference can turn an unknown result into `Passed`, which could change
whether Delivery lets a request into its queue.

**Call (96%): apply the existing `HostUnreadable` contract.** When the available host evidence cannot order
possible newest candidates with differing states for one exact name, fail the whole read. The reader cannot read
a trustworthy newest check from that answer. Do not pick a source, invent a pending result, or preserve an older
pass. When all possible winners have the same state, the public answer is known and succeeds even if the exact
order is not. This applies the [confirmed protocol](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440)
and the built error contract; it is not an owner approval or a new Delivery policy. No owner question remains.

## Base and scope

- [#1970](https://github.com/kamp-us/tea-fabrika/issues/1970) and its [readback comment](https://github.com/kamp-us/tea-fabrika/issues/1970#issuecomment-7302736021)
  name the three routes and the shared adapter laws. Native blockers: [#1969](https://github.com/kamp-us/tea-fabrika/issues/1969)
  is closed as completed; [#1955](https://github.com/kamp-us/tea-fabrika/issues/1955) remains open while its built PR is
  in a fix round. The build may stack before main merge under the owner's authorization. That does not remove the merge gate.
- Work from `umut/1970-github-check-reader` at [#3073's authoritative head `25aae30f252d208f26b1e66f76660019a2a49344`](https://github.com/kamp-us/tea-fabrika/commit/25aae30f252d208f26b1e66f76660019a2a49344).
  Use [the accepted #1955 plan](kalfa-codehost-1955-PLAN.md) for semantics and the pinned source for signatures. Before
  landing, reconcile against the actual #1955 fix-round head and then landed contract. Keep its independent span privacy,
  exact-case law and dispatch-test changes with #1955 ([fix-round note](https://github.com/kamp-us/tea-fabrika/issues/1955#issuecomment-7307379595)).
- `src/Read.ts` has `Read.Read.reviews(id)` and `Read.Read.checks(repository, commit)`, two required typed slots and the
  shared limit check. `src/Review.ts` holds the surviving answers oldest first and picks the last answer by numeric
  reviewer ID. `src/Check.ts` folds last per exact name, sorts winners by exact string order and partitions a caller's
  names. `src/github/CodeHostGitHub.ts` has two `denied` stubs inside `reads(ask)` and both `read` guards in `guardedReads`.
  Replace only the stubs, keep `hosting`, its captured `Ask`, `sendWith`, `readError` in `src/github/Client.ts`, and
  the existing `CodeHost.make` trace. No core, memory, or public package surface change.
- [#1964](https://github.com/kamp-us/tea-fabrika/issues/1964) owns the check write contract; [#1972](https://github.com/kamp-us/tea-fabrika/issues/1972)
  owns writing on GitHub and the round trip. [Its draft #3066](https://github.com/kamp-us/tea-fabrika/pull/3066/files)
  uses `completed/neutral` for `None`. This agrees with the built glossary. Do not copy its writer-only lookup or
  expose a writer hook from this reader. The lead can share the reader PR after it opens; the plan step makes no tracker change.

## Known way and wire facts

- **Elm first.** Elm's [HTTP example](https://guide.elm-lang.org/effects/http.html) decodes the foreign response at
  the edge. Keep the application values and projections separate. [OTP's request/reply](https://www.erlang.org/doc/apps/stdlib/gen_server.html#c:handle_call/3)
  has an existing caller boundary. Here it is `CodeHost.get`; there is no new process, retention or watch.
- **Effect next.** `pnpm-lock.yaml` and the local install pin patched Effect 4.1.3, `@effect/vitest` 4.1.3,
  Vitest 5.1.2, TypeScript 7.0.2 and `@octokit/openapi-types` 29.0.1. Read installed Effect `AGENTS.md`, `Schema.ts`,
  `DateTime.ts` and the `GitHub.route` and `pages` implementation. Reuse Effect Schema, `DateTime` and Stream.
  `GitHub.pages` emits one decoded body per page, follows `Link` with the same declared route and next query, and
  fails on unreadable or looping links. Existing `ListPulls` in `CodeHostGitHub.ts` and `ListCheckRuns` in
  `kalfa/github/src/GitHub.test-support.ts` show the pattern. `Client.readError` is current prior art, not the old
  error guesses in [the #1969 plan](codehost-github-read-PLAN.md). No new dependency or paginator.
- **GitHub's REST routes** (`@kalfa/github` sends API version `2022-11-28`):

| GitHub source                                                                                                                                                                                                                                                               | What it says, and what it does not say                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [List reviews](https://docs.github.com/en/rest/pulls/reviews?apiVersion=2022-11-28#list-reviews-for-a-pull-request)                                                                                                                                                         | The list is chronological, with `page` and `per_page` (max 100). Keep page and row order, not numeric review ID, commit or login order. `state` is a string, `user` can be null, and the [pinned OpenAPI](https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.json) says `commit_id` may be null if the commit is gone.                                                                                                                                                                                                          |
| [List check runs for a ref](https://docs.github.com/en/rest/checks/runs?apiVersion=2022-11-28#list-check-runs-for-a-git-reference)                                                                                                                                          | Pages hold `check_runs`; each run has `head_sha`, `name`, `status`, `conclusion`, and nullable `started_at` and `completed_at`, but no run `created_at` or `updated_at`. `filter=latest` (default) filters by `completed_at`. Explicitly ask `filter=all` to avoid losing normalized candidates before the core limit or hiding a newer unresolved run. The endpoint can cap the check suites it exposes at 1,000; `all` does not override that.                                                                                                                                 |
| [Get combined status](https://docs.github.com/en/rest/commits/statuses?apiVersion=2022-11-28#get-the-combined-status-for-a-specific-reference)                                                                                                                              | `page` and `per_page` are documented and pinned, despite no `Link` header in the pinned operation's response type. Use `GitHub.pages` with [GitHub's normal `Link` protocol](https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api#using-link-headers). Each page has `sha` and `statuses` with `context`, `state`, `created_at` and `updated_at`. This is the combined view, not the plural history route `/statuses`; only that other route promises reverse chronological order. The aggregate `state` and any `required` field are not inputs. |
| [Check states and conclusions](https://docs.github.com/en/pull-requests/reference/status-checks#check-statuses-and-conclusions) and [Checks REST guide](https://docs.github.com/en/rest/guides/using-the-rest-api-to-interact-with-checks#check-runs-and-requested-actions) | `waiting`, `requested`, `pending` are Actions-only run statuses; `completed/action_required` can wait on a person. `stale` is a check run GitHub gave up on, even though the pinned `check-run` response enum omits it. `startup_failure` is a check suite conclusion, not a documented check run conclusion. GitHub Actions' treatment of neutral and skipped as success is not our translation.                                                                                                                                                                                |

The contract is the [owner-confirmed protocol](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440),
[the Delivery boundary](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7069940582) and the built
[`GLOSSARY.md`](../../kalfa/codehost/GLOSSARY.md). Decisions [1715](../decisions/1715-each-adapter-is-an-entry-point.md)
and [1746](../decisions/1746-a-vendor-client-is-its-own-package.md) put this translation in the adapter;
[1799](../decisions/1799-delivery-lands-with-git.md) keeps landing out of it.

## Shape and resolved calls

```ts
// Sketch: private types and step, not new exports. CheckCandidate retains only ordering evidence and a Check.
type CheckCandidate = {
  readonly check: Check.Check;
  readonly at: DateTime.Utc | null;
};

const reads = (ask: Ask): Read.Reads => ({
  // ...unchanged changeRequest and changeRequests
  reviews: (id, most) => ask(ReviewChecks.reviews(id, most)),
  checks: (repository, commit, most) => ask(ReviewChecks.checks(repository, commit, most)),
});

// checks: combine the bounded normalized candidate streams, then order, then return every Check.
// Read.Read.checks: reject overflow, otherwise CheckSet.from(candidates) owns the public fold.
```

**Wire schemas and reviews (98%).** Declare `ListReviews`, `ListCheckRuns`, `CombinedStatus` in internal `Routes.ts`
with the ticket's literal route texts, login auth and `per_page: Schema.Int`; include `filter: Schema.Literal("all")`
on check runs. Send `per_page: 100`, the exact split repository path and change number or full `CommitId` as `ref`.
Decode review `state` first. Only exact `APPROVED` or `CHANGES_REQUESTED` may reach the core review decoder.
Decode only those rows' `user.id`, `user.login` and `commit_id`, building `_tag: "Approve"` or `"AskForChanges"`
with `reviewer: { id, name: login }`. Use nullable wire fields and defer validating decision-only fields until the
state guard; the route still requires a string `state`. `COMMENTED`, `PENDING`, `DISMISSED` and any other state
contribute no candidate, even if they have no usable account or commit. An answer with a missing or invalid
account or commit, including `user: null`, the exact deleted-account stand-in `ghost`, or `commit_id: null`,
is `HostUnreadable`, not an invented reviewer or silently dropped objection. [ADR 2924](../decisions/2924-a-deleted-author-is-the-ghost.md)
defines that stand-in for authors, not a review value. Preserve an actual login such as `ghost-7`, and all valid
historical or fork commits. Trust the request-scoped review endpoint as #1969 trusts the target route; don't
preflight through another request or use the pull's current head to validate a historical review.

**Check normalization (98%).** Decode both bodies with narrow schemas. Check run fields: `head_sha`, `name`,
`status`, `conclusion`, `started_at`, `completed_at`. Combined status fields: page `sha` and row `context`, `state`,
`updated_at`. No extra payload fields for source priority, no reliance on globally comparable numeric IDs, no
aggregate `state`. Require every decoded run's `head_sha` and every combined-status page's `sha` to equal the asked
commit, not just the first page, even if the status page has no candidates. Mismatch means `HostUnreadable`,
not filtering down the answer. Repository scope is the route's repository, not a re-key by response spelling.

| Wire state                                                                                              | Code hosting state                                           |
| ------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Run `queued`, `in_progress`, `requested`, `waiting`, `pending` with null conclusion                     | `Pending`                                                    |
| Run `completed/action_required`                                                                         | `Pending`                                                    |
| Run `completed/success`                                                                                 | `Passed`                                                     |
| Run `completed/failure` or `completed/timed_out`                                                        | `Failed`                                                     |
| Run `completed/neutral`, `skipped`, `cancelled`, `stale`                                                | `None`                                                       |
| Legacy status `pending`, `success`, `failure` or `error`                                                | `Pending`, `Passed`, `Failed` (both `failure` and `error`)   |
| Unknown state or conclusion, `completed` with null conclusion, non-completed with a non-null conclusion | `HostUnreadable`, never `Passed`, `None` or empty by default |

The Code hosting glossary explicitly puts canceled, skipped, neutral and given-up in `None`; its `Failed` says
failed or timed out. Keep the wire `conclusion` field as `Schema.Unknown` at route declaration because the pinned
OpenAPI would reject `stale` there; immediately decode it with a local closed nullable Effect Schema before using
it. This is the smallest known escape for a vendor description gap (see `kalfa/github/src/internal/Check.ts` and
`AccessToken.ts`); no cast, widening of the body, GitHub client edit, or accepting arbitrary conclusions. Test the
raw documented `stale` reply because the typed fake shares the same deficient OpenAPI.

**Bounds and order (96% for the known safe cases).** Use chronological order for reviews as delivered, taking at
most `most + 1` normalized reviews after dropping all non-answers. For checks, read combined status then runs with
`GitHub.pages`, using the same `Ask` for both. Count across both streams, after validation/translation but before
any exact-name reduction, including same-source and cross-source repeated names. Take at most `most + 1` candidates;
if reached, return that overflow witness to the core immediately without sorting or checking for a winner and
without another page. At exactly `most`, still check exhaustion of both sources. Every page needed for an answer
must succeed, or there is no result. Use `Link`, not page length or wire `total_count`, to continue. A decoded
page's candidate scope must be checked before admitting its rows. Within-cap pages are a read of what GitHub
exposes, not proof that no run ever existed or that the two lists are one atomic snapshot.

For an ordered result use the run's observable state time, `completed_at` for a completed run and `started_at`
for a non-completed run; use the status's `updated_at` (its answer could be newer than the record). A completed
run without `completed_at` has no completion time; its start does not date its answer. Use
`Schema.DateTimeUtcFromString` and compare instants, not timestamp strings, page position, or IDs. Null is unknown,
not epoch or now. An invalid non-null time is unreadable. These fields order the observable state times, not when
the check identity was created; GitHub does not give a common creation clock. Prove both cross-source winning directions
and newer non-passes overriding older passes. A name with no competitor can have no time. A name's possible winners
are every untimed candidate and the candidate(s) at its greatest known time. If they all agree on state, place
one of those possible winners last among that exact name's candidates, with all candidates still returned. If
measured times settle the winner, order its candidates oldest first. Use stable deterministic order for ties or
unknown positions where it cannot affect a winner; do not claim that order is provider chronology. An opposing
state at a lower known time does not create ambiguity. When possible winners disagree, fail `HostUnreadable` without an invented cause.

**Errors, auth and tracing (99%).** Use `Client.readError` everywhere a request or page fails: 404/410 is `missing`
(with no extra existence probe and no `Option.none`), 401 is `login`, other client 4xx is `denied`, exhausted rate
limit, 5xx and transport failure are `HostUnavailable`, malformed reply is `HostUnreadable`. Reuse its existing
`LoginFailed` cases and exact redacted underlying failure. Local schema rejections hold a redacted schema cause;
a semantic mismatch without a lower error is `HostUnreadable` without a raw body. Only successful empty lists mean
no results. The existing guard checks exact repo, `read`, and expiry once, before any route. The captured service
applies the same login or grant token to both streams and all pages. Existing
[permissions](../../kalfa/codehost/src/github/Permissions.ts) include `pull_requests`, `checks`, and `statuses` on
`read`; nothing widens. Keep one `codehost.get` span with the core's read/repository and `vcs.change.id` or
[`vcs.ref.head.revision`](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/), plus count only on
success (after folding). Let the client own its `github.pages` and `github.call` children. No raw values, errors,
reviewer, check, token, or payload data in attributes or events. Decisions [1807](../decisions/1807-every-kalfa-package-traces-every-step-and-spans-live-on-their-own-ledger-log.md)
and [1882](../decisions/1882-spans-made-outside-the-app-reach-the-span-log-two-ways.md) leave the exporter to the caller.

**Settings and names (99%).** `codehost.list.most` is the only limit setting. The page size is a documented vendor
maximum. State translation, exact name, fold and the absence of chronological evidence are not repo settings.
No new Code hosting glossary terms. `check run` and `commit status` remain private GitHub wire words.

## Trace one read

1. Ask `host.get(Read.Read.checks(repository, commit))` with `most = 4`. The grant guard (if any) checks the asked
   path before I/O. `CombinedStatus` answers at that SHA, with `build=success` at 10:00 UTC and a `Link` to a second
   page holding `Lint=success` at 10:01.
2. `ListCheckRuns` with `filter=all` answers at the same SHA: `build=completed/neutral` at 10:02 and `lint=waiting`
   with no timestamps. There are four candidates, not three. End both streams and put the neutral after the pass.
3. The core folds to `build=None`, `Lint=Passed`, `lint=Pending` and records count 3. A tally of those names and
   `deploy` distinguishes missing from `None`. If the limit were 3, the same fourth candidate gives `TooMany`.
   If a later page failed before the limit was proved, that failure would win, never the checks collected so far.

## Generators

Reuse `@effect/vitest` properties, the pinned review/check scene, and the seeded reached-class style from
`CodeHost.test-support.ts`. Generate paths, distinct numbers, hashes, logins, exact names, states, times and
small page cuts; derive collisions and boundaries from the draws rather than hoping to hit them. Assert each
named class is reached. Keep requests, setup, and expected states independent of the production route and decoder.

- (a) Same pull number in another repository, another number in the same repository, well-formed accepted reviews
  with two states, renamed/same-display reviewers, earlier and fork commits, and a later page with an answer
  after dismissed, commented, pending or other-state rows. Put ignored rows with null account or commit before the
  limit. Use numeric/reviewed-commit order that disagrees with wire order.
- (b) After a valid answer, corrupt exactly one answered-review field: absent or null `user`, `ghost`, malformed
  or nonpositive account ID, non-text login, invalid or null commit, or non-text `state`. A good `ghost-7` follows
  the same gates as a regular login. A dismissed row with the bad account or commit must not reach those checks.
- (c) For checks, both endpoint envelopes, later pages on both, held empty, same commit elsewhere, another commit
  here, case-only name pairs and punctuation or spaces. Cross every accepted state/conclusion row in the mapping
  table, including the raw `stale` reply. In valid envelopes, give a bad run SHA and a bad status SHA separately,
  each after a good page; use an empty wrong-SHA status page too. Keep matching refs for bad timestamp/state tests;
  unknown state, unknown conclusion, null completed conclusion and non-completed with a conclusion are separate classes.
- (d) Same exact name with duplicates in each source and across sources. Generate times in either winning direction
  with IDs and page order opposed, different offset spellings where string sort is wrong, newer pending or none
  replacing a pass, and an older disagreement under a definite later winner. Include an untimed sole candidate, a
  null completion time on a completed run, time ties with the same state, and untimed candidates agreeing with the
  greatest dated candidate. For unreadable order, a timed pass with an untimed queued run, and equal-instant
  contrasting states written as different time strings, each with all earlier validation and bounds passing.
- (e) Below, at and above the drawn `most` (including 1). Ignored review rows straddle pages; both check routes
  together overflow even though neither alone does, including repeated names that would fit after folding. Put a
  request tripwire after the overflow witness. When exactly at the bound, place the final candidate or a failure
  on a required later page or second source. Include a short intermediate page with a `next` link.
- (f) Held targets with valid first responses and a failure before overflow on the next required read. Test each
  of the three routes at first request and representative later pages. Cover 404, 410, 401, ordinary 403,
  exhausted rate limit, 5xx, broken reply, bad/looping `Link`; for client failure variants without an HTTP answer,
  fault-inject `Unavailable` or `LoginFailed` into the transport over the fake, never a fake `CodeHost`.
- (g) Allowed fake unscoped and granted calls, expired grant, wrong action, wrong repository, case-only alias
  with otherwise valid read access. Use the test clock to advance a valid grant to its expiry. Compare recorded
  requests before interpreting the read result: no I/O on refusal,
  Login auth for unscoped and the same synthetic Redacted token on all authorized pages/routes. On spans, give
  distinctive fake private markers for login, name, payload, failure text and token; observe success, refusal and
  overflow, and inspect both attributes and events including client children, without printing marker values on failure.

## Laws

| Law                                                      | Kind and input                                                                                                                 | Plant that turns it red                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RC1–RC6, unchanged shared laws                           | Test, the existing generated scenes and same `CodeHostTest.reviewChecks` runner, over a fresh `ReviewCheckSubject` at each run | RC1 wrong target/history, RC2 login key or stale dismissal, RC3 wrong repo/commit or replacing neighbors, RC4 merged buckets/normalized text, RC5 truncation/wrong bound, RC6 swallowed fault. Do not edit the core to make a GitHub mutant; mutate the reader/fixtures at the relevant boundary where the law can observe it, and retain the #1955 core red receipts for core-only plants. |
| GH-RC1, actual routes and chronological reviewed answers | Test, (a)                                                                                                                      | Use the wrong owner/repo/number, omit a next page, sort by row ID or head, count dismissed rows, or drop a fork review (a).                                                                                                                                                                                                                                                                 |
| GH-RC2, no invented account or commit                    | Test, (a), (b)                                                                                                                 | Drop the bad answer, replace its hash with head, make `ghost` a reviewer, or reject a valid look-alike login; applying decision-only validation before the state guard rejects the ignored row (b).                                                                                                                                                                                         |
| GH-RC3, exact check ask and translation                  | Test, (c)                                                                                                                      | Drop `/status` or its second page, use `filter=latest`, fail to check wrapper or run SHA, compare only the first page, case-fold the names, map `action_required` to none, `neutral` to passed, `stale` to an error, or accept an unknown verdict as none (c).                                                                                                                              |
| GH-RC4, newest candidate, not first source               | Test, (d), including outcome-changing ambiguity                                                                                | Sort raw strings, prefer one route unconditionally, use arrival order/ID/epoch for missing time, put the older pass last, or reject all missing times and ties regardless of their ability to change the answer (d). Choose either state instead of refusing the outcome-changing cases (d).                                                                                                |
| GH-RC5, exact bound before the fold                      | Test, (e)                                                                                                                      | Count an ignored review, count only distinct names or bound each source separately, allow partial success, quit at `>= most`, or request another page after proving overflow (e).                                                                                                                                                                                                           |
| GH-RC6, errors never give a partial or empty answer      | Test, (b), (c), (e), (f); compare tag, reason and hidden cause where applicable                                                | Turn 404 to none as for the one-PR read, swallow a second-source or later-page error, leak a hidden cause, treat the rate limit as denial, or continue past a broken link (f); return a partial answer on wrong SHA or broken row (b), (c), (e).                                                                                                                                            |
| GH-RC7, keep the exact grant boundary and safe spans     | Test, (g), measured through the existing `recorded`/`traced` helpers and fake grant controls                                   | Skip the guard, lowercase the repository before it, lose the token on page 2 or on the other check route, add a second codehost span, trace a private value or include count on failure (g).                                                                                                                                                                                                |
| Wire and package shape                                   | Types and existing lint, static inputs                                                                                         | Wrong route text, wrong query or leaking GitHub wire types through a public answer fails type/package checks. Existing lint and the package export checks keep adapter, Telemetry and test imports at their established boundaries; no new lint rule. Neither needs generated data.                                                                                                         |

The fake subject uses `CodeHostTest.ReviewCheckSeed` and `ReviewCheckSubject<R>` as built. Reuse the existing
`recorded` and raw-reply harness. Give each layer its own fixture cell, keyed by change request repository and
number, or repository and commit. `addReview` appends in wire order, `dismissReview` marks the selected current
surviving row `DISMISSED`, and `setCheck` replaces the fixture's exact name rather than writing over HTTP or
leaving history the shared setter does not promise. Use independent wire fixtures to test repeated history and
cross-source collisions. `fail("reviews" | "checks", Option<ReadError>)` selects the fake's route behavior for
that read alone until cleared: map the suite's tags to a 5xx, 4xx, or unreadable body, using the real decoder.
Run the unmodified `reviewChecks("github review and check reads", subject, options)` and assert `lawsRun(name)`
contains exactly `REVIEW_CHECK_LAWS` (RC1–RC6). `@kalfa/github/test` owns every fake request, including raw replies
for OpenAPI gaps. No `GitHubLive`, external host, or test secret is needed. No host-only or integration law.

## Build files and checks

Files below are relative to `kalfa/codehost`. Product lines estimate the later build, not this plan.

| File                                                                                                                           | Work                                                                                                    | Product lines expected |
| ------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- | ---------------------: |
| `src/github/Routes.ts`                                                                                                         | Private route declarations and the narrow response fields                                               |                  35–60 |
| `src/github/ReviewChecks.ts`                                                                                                   | Normalize, scope, bound and order the two reads; reuse `Client.readError`                               |                 95–155 |
| `src/github/CodeHostGitHub.ts`                                                                                                 | Replace the two stubs, leave the guards and provided service in place                                   |                   5–10 |
| `src/github/CodeHostGitHub.review-check.test.ts`, `src/github/ReviewChecks.test-support.ts`, `src/github/ReviewChecks.test.ts` | Replace stub scenario, run the shared suite and exercise raw wire laws through the public layer         |                      0 |
| `README.md`                                                                                                                    | Replace the unwired bullet with the routes, states, limit, ordering boundary and known REST constraints |                      0 |

Run the narrow Vitest tests by path first; prove each adapter plant red and restore it. Run `pnpm format` then
`pnpm lint`, `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost`, and the lead's affected
checks before landing. Re-run after reconciling with #1955. Do not run `CodeHostGitHub.try.integration.test.ts`.
Keep all plan-step reads read-only; no code, law, commit, push or tracker mutation here.

## Size

1. One landing slice: about 135–225 product lines in three source files, three law/support files (about 350–550
   test lines), and one README. Estimate 4–6 agent hours including red checks and reviewing the stacked base.
   Build reviews, unambiguous check paths and the unreadable-order law in that slice. Reconcile #1955's resulting
   contract and honor its merge gate before landing.

## Findings

- [#3073](https://github.com/kamp-us/tea-fabrika/pull/3073) remains open at the verified pin; #1955's fix round is not
  #1970 work. Do not infer that a tracker edge closed because the code is built. The write adapter at
  [#3066](https://github.com/kamp-us/tea-fabrika/pull/3066/files) has a private check lookup and needs the reader for
  readback. This plan does not resolve the writer's own permissions, reset behavior, or sequencing.
- GitHub's pinned OpenAPI `check-run` omits `stale`; GitHub's own status docs explicitly document it. The pinned
  combined status operation omits `Link` in its response description although it documents both pagination
  parameters. The client reads runtime `Link`, and the fake can check that path. Neither a fuller type nor a fake
  proves live production headers or what missing review and check-run targets return in every repo. Review and
  check-run endpoints document 200 only; combined status documents 404. If an actual 404/410 arrives, the built
  read error contract already says what it means.
- GitHub can hide older runs through its documented suite cap and retention even with `filter=all`. Separate pages
  and endpoints are not an atomic view. This plan does not prove complete history or cross-source chronology
  beyond the observable evidence; it specifies no credentials or live trial to settle those limitations.
