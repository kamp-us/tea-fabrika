# Plan: Code hosting reads reviews and checks (#1955)

```ts
// Caller sketch. The same CodeHost.get serves both reads.
const reviews = yield * host.get(Read.Read.reviews(id));
const byReviewer = reviews.newestPerReviewer();
const checks = yield * host.get(Read.Read.checks(repository, commit));
const tally = checks.tally([Check.CheckName.make("build"), Check.CheckName.make("lint")]);
```

One pull request for [#1955](https://github.com/kamp-us/tea-fabrika/issues/1955), `Closes #1955`. Extend `kalfa/codehost`, not `next/`, the frozen version or the app. Add the domain values, two typed reads, test-only memory controls and shared laws. No post, writer tag, GitHub route or translation, watch, snapshots, or Delivery policy. No owner call identified.

## What is already on main

- Base: `origin/main` at `cd24ad76e021df3944d932022383cc1cd1793c49` ([#3069](https://github.com/kamp-us/tea-fabrika/pull/3069)). Neither read nor these domain values is present. The #1955 branch matches this base at planning; no remote branch or PR for it was found. The member ticket has no comments.
- [#1950](https://github.com/kamp-us/tea-fabrika/issues/1950), the only native blocker, is closed and its contract is on main. `kalfa/codehost/src/Read.ts` uses a private typed closure, not the cast in the original [#1755 sketch](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440). It already has `Settings.Most` and `TooMany`; `CodeHost.make` already traces `get`. `HostAccount.ts` already compares accounts by numeric `AccountId`; `name` is for display. `MemoryHost.ts` already has held change requests, held commits, fault controls and one private cell. `CodeHostTest.ts` already publishes `lawsRun` and subject-based suites. Reuse all of these.
- [#1969](https://github.com/kamp-us/tea-fabrika/issues/1969) already filled `Read.Reads` in `kalfa/codehost/src/github/CodeHostGitHub.ts`, both in `reads` and in `guardedReads`. A required extension must keep these two seams type-correct, without adding a real GitHub read here. No change to `AccessGrant`, the existing reads, or writer services.
- The [suite map #1706](https://github.com/kamp-us/tea-fabrika/issues/1706), [jobs #1707](https://github.com/kamp-us/tea-fabrika/issues/1707), [bot map #2659](https://github.com/kamp-us/tea-fabrika/issues/2659), and [Delivery's use of these facts](https://github.com/kamp-us/tea-fabrika/issues/1760#issuecomment-7067355739) place approval counting and required check selection above these reads. The [glossary map](../glossary/GLOSSARY-MAP.md) and [1712](../decisions/1712-kalfa-is-small-libraries-usable-alone.md), [1715](../decisions/1715-each-adapter-is-an-entry-point.md), 1724 and [1746](../decisions/1746-a-vendor-client-is-its-own-package.md) keep host translation at the adapter. Decisions 1788, 1799, 1807, 1819, 1882, 2563 and 2924 govern numeric account identity, no merge, tracing, Delivery policy, test ownership and the ghost **author** respectively. 2626 through 2655 do not change this reader or its login. The owner-confirmed [#1892 answer](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7083922711) is about settings and `markMerged`, not these reads.

## Known way

- **Elm first.** The [Elm Architecture guide](https://guide.elm-lang.org/architecture/) puts state in values and changes it by applying a function. Here the memory controls are pure steps on `Host`; the query helpers are pure functions of the returned values. There is no new machine, view or command. [OTP `gen_server:call` and `handle_call/3`](https://www.erlang.org/doc/apps/stdlib/gen_server.html#c:handle_call/3) put state on the server side of a synchronous request/reply boundary. Here `get` is the existing boundary; no mailbox or new service is needed.
- **Effect next.** `pnpm-lock.yaml` pins patched `effect` 4.1.3, `@effect/vitest` 4.1.3, Vitest 5.1.2 and TypeScript 7.0.2 for `kalfa/codehost`. No `node_modules` here; read the pinned [Effect package's guide and Schema source](https://registry.npmjs.org/effect/-/effect-4.1.3.tgz), the in-repo Effect patch and the pinned [Vitest adapter's property API](https://registry.npmjs.org/@effect/vitest/-/vitest-4.1.3.tgz) without installing. The used APIs are `Schema.TaggedClass`, `Schema.Class`, `Schema.Union`, `Schema.Array`, `Schema.Literals`, `Schema.brand`, `Schema.makeFilter`, `Effect.gen` and `it.effect.prop`. `kalfa/git/src/CommitId.ts` already supplies the commit schema; there is no existing kalfa `CheckName` or `CheckSet`. Use `Map` for a last-item-by-key projection and stable partition, and the existing memory `HashMap`/`Ref` patterns; no helper dependency. Follow the repo's [tagged value matching pattern](../patterns/effect-tagged-value-is-matched.md).
- **Host boundary.** GitHub distinguishes [submitted and dismissed reviews](https://docs.github.com/en/rest/pulls/reviews#list-reviews-for-a-pull-request), [check runs](https://docs.github.com/en/rest/checks/runs#list-check-runs-for-a-git-reference) and [commit statuses](https://docs.github.com/en/rest/commits/statuses#get-the-combined-status-for-a-specific-reference). These are #1970 inputs, not core types. The owner-confirmed #1755 answer settles the common rules: no answer or dismissed is not a review; a check waiting for a person is pending; one given up on is none. A caller supplies the names it cares about.

## Shape

Sketch, names and boundaries intended, not type-checked here. Root exports modules `Review` and `Check`, following `ChangeRequest` and `Comment`.

```ts
// Review.ts
const reviewFields = {
  reviewer: HostAccount.HostAccount,
  commit: CommitId,
};
class Approve extends Schema.TaggedClass<Approve>()("Approve", reviewFields) {}
class AskForChanges extends Schema.TaggedClass<AskForChanges>()("AskForChanges", reviewFields) {}
const Review = Schema.Union([Approve, AskForChanges]);
type Review = typeof Review.Type;
class ReviewList extends Schema.Class<ReviewList>("@kalfa/codehost/ReviewList")({
  reviews: Schema.Array(Review),
}) {
  newestPerReviewer(): ReadonlyArray<Review> {
    /* oldest to newest in; newest per id out */
  }
}

// Check.ts
const CheckName = Schema.String.pipe(Schema.brand("@kalfa/codehost/CheckName"));
type CheckName = typeof CheckName.Type;
const CheckState = Schema.Literals(["Pending", "Passed", "Failed", "None"]);
type CheckState = typeof CheckState.Type;
class Check extends Schema.Class<Check>("@kalfa/codehost/Check")({
  name: CheckName,
  state: CheckState,
}) {}
interface Tally {
  readonly passed: ReadonlyArray<CheckName>;
  readonly failed: ReadonlyArray<CheckName>;
  readonly pending: ReadonlyArray<CheckName>;
  readonly none: ReadonlyArray<CheckName>;
  readonly missing: ReadonlyArray<CheckName>;
}
// UniqueChecks: Schema.Array(Check), checked for exact-name uniqueness.
class CheckSet extends Schema.Class<CheckSet>("@kalfa/codehost/CheckSet")({
  checks: UniqueChecks,
}) {
  static from(checks: ReadonlyArray<Check>): CheckSet {
    /* oldest to newest in; last per name out */
  }
  tally(names: ReadonlyArray<CheckName>): Tally {
    /* partition the input names */
  }
}
```

- **Identity and order (98%).** `ReviewList.reviews` keeps all answered, still-present reviews oldest to newest, with their original reviewed commit and login. `newestPerReviewer()` takes the last surviving review per numeric id and returns those winners in numeric reviewer-id order. A newer commit, a note, another account with the same login, or another account's approval cannot release that account's request for changes. Dismissing a review removes that one answer; if there was an earlier undismissed answer, it is still an answer. If there wasn't one, the reviewer is absent. This follows [#1755](https://github.com/kamp-us/tea-fabrika/issues/1755#issuecomment-7067348440) and [#1760](https://github.com/kamp-us/tea-fabrika/issues/1760#issuecomment-7067355739), not Delivery's later carry or approver rules. Keep equal-commit and renamed-account cases; a commit id is not an order key. No `Author.Ghost` or invented account in a `Review`.
- **Checks and tally (97%).** The check name is opaque exact text, including case, spaces and punctuation; nothing trims, folds or splits it. `CheckSet.from` takes last per name and returns checks in exact string order (not locale order). The `CheckSet` schema refuses duplicate names instead of letting direct decoding construct a contradictory set. `tally` visits **only** the input names, keeps the input order and repeats in each bucket, and puts every item in exactly one bucket. `None` is an actual check. `missing` means no check with that name. A newer `Pending` or `None` replaces a `Passed`, just as a newer `Passed` replaces a `Failed`.
- **Boundary and limits (94%).** Extend `Read.Name` with `"reviews" | "checks"`; add required `Reads.reviews(id, most): Effect<ReadonlyArray<Review>, ReadError>` and `Reads.checks(repository, commit, most): Effect<ReadonlyArray<Check>, ReadError>`. Both arrays are adapter-normalized and in the host's order, oldest first. The adapter resolves host ordering, including ties; the core never sorts by hash, login, verdict or page number. The array belongs to the exact ask; do not synthesize redundant target fields on each item and then pretend to validate them. Keep the two `Read.Read` static constructors and their private closure style. Each calls its slot once, passes the existing setting through, fails `TooMany({ most })` if the candidate array is longer than `most`, and only then wraps or folds. Exactly `most` succeeds. Review rows that are not answers do not count; do count repeated reviewer answers and check candidates with the same name before reducing. An adapter may stop when it can establish overflow; an arbitrary first `most` rows are not a successful answer. Keep all existing `ReadError` values and hidden causes unchanged. Only a successful empty answer denotes no reviews or checks.
- **Tracing (98%).** One existing `codehost.get` span per call, even on failure, with `kalfa.codehost.read`, `kalfa.codehost.repository`, `vcs.change.id` for reviews or `vcs.ref.head.revision` for checks, and `kalfa.codehost.count` on success (public list length, after check folding). The [OpenTelemetry VCS registry](https://opentelemetry.io/docs/specs/semconv/registry/attributes/vcs/) distinguishes a repository name from an owner-qualified path; retain the current custom attribute for the path. Do not trace reviewer ids, logins, check names, payloads, or error causes as attributes. No new span for a pure value or read constructor. No Telemetry import.
- **Compatibility (95%).** Keep the required typed slots rather than adding permanent optional capability or a successful empty default to the core. The only `/github` edit here is to fill the two unwired slots with typed `HostRefused({ reason: "denied" })`, behind the same repository `read` guard in `guardedReads`. Unsupported calls send no request and never claim the host said there were no results. #1970 replaces those refusals with route reads; no shipped caller starts using these GitHub reads in this slice. Pin this behavior with a narrow fake-GitHub test; do not run the new shared adapter suite on this unimplemented reader. Extend existing test builders that satisfy `Reads` explicitly so old laws still exercise only the slots they own. Narrow C5's local names in `CodeHostTest.ts` to `keyof typeof asks`; it indexes a bag of the original two reads, not every `Read.Name`.
- **Settings (99%).** Reuse `codehost.list.most` and its default 500, broadening its description from change requests to list reads. No configurable order, verdict translation, key normalization or tally policy: these specify what the values mean. Whether a check is required and whether a review counts are not this package's settings. No Ledger entries and no persistent schema migration; retain the reviewed commit because it cannot be recovered from the current head later.

### Memory controls and shared runner

Extend `MemoryHost.Host` with reviews by full `ChangeRequestId`; in the existing per-repository `Store` keep checks by `CommitId`, then exact `CheckName`. Start both empty. `addReview(host, id, review)` appends to a held request's ordered reviews; `dismissReview(host, id, index)` drops exactly the review at that zero-based position in the current list, never the whole reviewer history. The index is only a memory test handle, not a review id in the protocol. Invalid index (not an in-range integer) or unheld request gives `BadHost` with `not held`. `setCheck(host, repository, commit, check)` replaces or inserts that name only on a commit held in that repository, else `BadHost` with `not held`. These are pure `Result<Host, BadHost>` steps through existing `MemoryHost.update`; failure leaves its cell unchanged. A review may be at an earlier or fork commit; don't require the target repository to hold that commit. A check belongs to a held repository commit, not a branch head. Reuse `answering` so injected errors win, then look up the exact key. Return an empty list for a held target without entries, `HostRefused` with `missing` for an unheld target. This uses the existing refusal the package gives for a missing read target, not the `NoSuchCommit` write contract #1964 will own.

Use a fresh subject per law in `ReviewCheckTest.ts`. Re-export `REVIEW_CHECK_LAWS`, `ReviewCheckSeed`, `ReviewCheckSubject<R>` and the runner `reviewChecks(name, subject, options)` from `/test` using the existing `lawsRun` tally. Reuse existing `SuiteOptions`. Seed shape for both backends: `changeRequests: ReadonlyArray<ChangeRequest>` and `commits: ReadonlyArray<{ readonly repository: RepositoryPath; readonly commit: CommitId }>`; check and review rows are added by the actions. Subject methods are `host(seed, settings): Layer<CodeHost | R>` and `addReview(id, review)`, `dismissReview(id, index)`, `setCheck(repository, commit, check)`, `fail(name, Option<ReadError>)`, each an `Effect<void, never, R>` for valid test commands. `name` is just `"reviews" | "checks"` here. A memory subject seeds `add`/`hold`, then drives `update` on that layer; a future GitHub subject arranges its own JSON fixture rows and can use its own review ids behind the `dismissReview` action. The suite reads only through `CodeHost`, not `MemoryHost` or a provider. Raw wire states such as unanswered, person-wait and given-up remain #1970 mapping cases; they aren't new values or knobs on the memory host.

## Trace one value through

1. Memory holds a change request at commit `b`, and commits `a` and `b` in one repository. Account 7 asked for changes at `a`. Account 9 approves `b`, using the same display login that 7 used. Account 7's request still appears in `newestPerReviewer()`.
2. Account 7, now with a renamed login, approves `b`. Add the review through `MemoryHost.update`; `get(Read.Read.reviews(id))` returns all three answers in host order. The projection now returns approvals from 7 and 9. Dismiss that latest review and the projection again shows 7's still-present request; dismiss the request too and only 9 remains.
3. On `a`, `build` passed. On `b`, `build` starts pending and is set to `None`; `lint` passed. `get(Read.Read.checks(repository, b))` counts current candidates, returns just the checks for `b`, and traces `b`, not `a`. Tally `[lint, build, deploy]` gives `passed = [lint]`, `none = [build]`, `missing = [deploy]`, with the other two buckets empty. If `most` is 1 the two candidates on `b` instead fail `TooMany` and give no tally.

## Generators

Use existing `@effect/vitest` property style, seeded Effect `Arbitrary` and reached-class assertions. Draw names, numeric accounts, change numbers, commits and list limits (include 1); vary them in a fresh host for each run. Derive these named classes within the scene rather than waiting for random collisions. Reuse repo and id draws from `CodeHost.test-support.ts` where helpful. Read assertions compare plain fields as well as values: `HostAccount` equality alone would miss changing the display name.

- (a) Held request with no reviews, then both verdicts, an older reviewed commit, and a different current head.
- (b) Same numeric account with two different logins; different accounts with the same login; approval by the other account, then the first account approves at the newer commit. Row order disagrees with numeric account and commit-id order.
- (c) Dismiss the newest answer, then the earlier one; also dismiss an earlier answer while a newer one remains. Empty and single answer lists included. Outside-schema unanswered/dismissed tags and a missing reviewer cannot construct a review.
- (d) Same change number in another repository and another number in the asked repository; check collisions with the same commit in another repository and another commit in the asked repository. Include exact-case variants, held-but-empty targets, unheld targets, and valid review at a commit not held by the target repository.
- (e) All four check states plus a missing name, a stored name not asked for, exact-case variants, names with spaces or punctuation, `[]`, and an ordered input with repeats in a bucket. Replace a check several times, including passed to pending or none, and failed to passed; keep its neighbors.
- (f) Below, at and one above the drawn bound on both reads. Overflow contains repeated reviewer answers. Feed a stand-in `Reads.checks` ordered candidates where the limit is passed but the distinct-name count is not. Also exercise equal-count input with duplicate check names, distinct winning states and reverse name order, so a full fold is reached.
- (g) A held, nonempty target where each of the existing `hostErrors` can be injected, then cleared; confirm the other read still answers. Give the core stand-in a failure with a redacted cause. Independently observe success, refusal and overflow spans using the existing `traced` support and private field markers.
- (h) A previously populated memory host, then invalid and out-of-range dismissal positions and wrong request/commit/repository on controls, with valid distractors in neighboring stores. Read back after failure; also use two layers over the same seed to prove controls do not leak across them.

## Laws

| Law                                                                                                                                       | Kind and input                                                                                             | Plant that turns it red                                                                                                                                                                                           |
| ----------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| RC1, shared: reviews are for exactly this request; preserve whole, ordered answers, even for earlier or fork commits; held empty is empty | Test, (a), (b), (d)                                                                                        | Index by number only or repository only (d); substitute the current head for the reviewed commit (a); reject a review at an unheld fork commit (d); return one row per reviewer instead of the history (b).       |
| RC2, shared: newest per numeric reviewer, with only a surviving answer counted                                                            | Test, (a), (b), (c)                                                                                        | Key by login or first row (b); clear a request on someone else's approval or on head change (a), (b); delete all rows for the reviewer or revive the dismissed row (c).                                           |
| RC3, shared: checks scoped to repository and commit; set replaces only its exact name; held empty is empty                                | Test, (d), (e)                                                                                             | Key checks only by commit, repository or current branch head (d); accumulate same-name entries or clear other names; keep the old pass when a new pending arrives (e).                                            |
| RC4, shared: tally is an exact, stable five-way partition of the asked names                                                              | Test, (e)                                                                                                  | Merge none into missing or pending; include a name not asked for; case-fold, trim, drop repeats or reorder input within a bucket (e).                                                                             |
| RC5, shared: the same setting bounds both returned lists; at the limit succeeds, over it fails `TooMany` with the supplied limit          | Test, (f), staged check updates from (e)                                                                   | Use `>=` or hard-code 500; truncate, count unique reviewers or count memory replacements as extra checks (e), (f).                                                                                                |
| RC6, shared: typed failure stays a failure and the other read is unaffected; clearing restores the answer                                 | Test, (g), compare the error tag as in C5 so a backend can supply its own cause                            | Swallow `HostUnavailable` as empty, share one fault across both reads or ignore fault controls (g).                                                                                                               |
| Core read boundary: pass exact args and `most` once, propagate failures unchanged, fold after the bound and return canonical winners      | Test, stand-in `Reads`, (d), (f), (g)                                                                      | Substitute repo/commit/read slot or default most (d), (f); deduplicate before counting, pick first duplicate or keep input name order (f); discard a hidden cause (g).                                            |
| Core value schemas: review only has an answer and a real account; check state is closed; decoded set is unique                            | Test, (c), (e), (f), with raw counterexamples derived from valid shapes                                    | Accept `Dismissed` or a review with no numeric account (c); accept an arbitrary fifth state (e); decode two checks of one exact name (f).                                                                         |
| Core span: one `codehost.get`, the ask's safe attributes, count only on success                                                           | Test, (d), (f), (g)                                                                                        | Omit the read name, use the wrong commit or change id, add a second span, omit tracing on failure, or leak a login/name in an attribute (d), (f), (g).                                                            |
| Memory controls: missing reads fail `missing`; bad control steps change nothing; layer cells are distinct                                 | Test, (d), (h)                                                                                             | Treat absent target as a successful empty list (d); accept a same-named target in another store, use invalid removal index, or share a global cell (h).                                                           |
| Typed read dispatch and public surface                                                                                                    | Type tests, fixed calls because signatures are not generated; extend K2/K3's fixed module export scenarios | Swap result types or accept a wrong id, missing commit, bare unbranded commit or wrong adapter result. Omit the new value modules or leak controls on the core. Existing type and package tests continue to pass. |
| Unwired GitHub compatibility                                                                                                              | Test, fixed scoped and unscoped fake adapter calls because route refusal is a fixed seam                   | Return empty instead of refused, skip an unauthorized grant refusal or send a request before #1970. Existing GitHub read laws remain green.                                                                       |
| Existing import boundaries                                                                                                                | Lint, static graph, no generated data                                                                      | Import GitHub or Telemetry from core, or `/memory` from product. Keep existing package rules; add no lint rule.                                                                                                   |

Assert `lawsRun("memory review and check reads")` equals the new RC id list, using the existing suite-tally convention. Keep local tests separate from the adapter-neutral laws. All laws run in process with memory or an injected fake. No host-only law or integration test is needed.

## Build files and checks

Paths relative to `kalfa/codehost` unless shown otherwise. Estimates are for the later build, not this plan step.

| Files                                                                                                                                                                              | Job                                                                                  | Product lines expected |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ | ---------------------: |
| `src/Review.ts`, `src/Check.ts`, `src/index.ts`                                                                                                                                    | Value schemas, projections and public namespaces                                     |                 90–145 |
| `src/Read.ts`, `src/Settings.ts`                                                                                                                                                   | Typed dispatch, list guard and safe span attributes; same limit, updated description |                  43–65 |
| `src/MemoryHost.ts`                                                                                                                                                                | Test-host state, pure controls, reads off its cell                                   |                 65–100 |
| `src/github/CodeHostGitHub.ts`                                                                                                                                                     | Fill required slots with refusals and keep the existing grant guard; no new routes   |                   6–14 |
| `src/ReviewCheckTest.ts`, `src/ReviewCheck.test-support.ts`, `src/CodeHostTest.ts`, `src/MemoryReviewCheck.test.ts`, `src/Read.test.ts`, `src/Review.test.ts`, `src/Check.test.ts` | Reusable suite, generated scenes, memory runner and source-named core tests          |                      0 |
| `src/CodeHost.test-support.ts`, `src/CodeHost.types.test.ts`, `src/ContextMap.test.ts`, `src/ChangeRequests.test.ts`, `src/Package.test.ts`, `src/github/CodeHostGitHub.test.ts`   | Keep typed stand-ins and public export checks honest; test temporary GitHub refusal  |                      0 |
| `README.md`, `GLOSSARY.md`                                                                                                                                                         | Document the new reads and name the following terms                                  |                      0 |

Run `pnpm format` before `pnpm lint` at build time, then the new and updated test files together with `nice -n 15 pnpm exec vitest run` by path. Run `nice -n 15 pnpm exec turbo run test typecheck --filter=@kalfa/codehost` and the lead's affected checks before handoff. Show each named plant failing its own law, restore it, and show the package green. No install, test/law edits, commit or push in the plan step.

### Glossary additions in `kalfa/codehost/GLOSSARY.md`

- **Review list**: the change request's answered, not-dismissed reviews in host order. _Avoid_: review comments, votes, review events.
- **Reviewer**: the host account that gave a review, the same account by numeric id. _Avoid_: by, login as identity.
- **Check name**: the exact text a host gives a check for a caller to ask for it. _Avoid_: job id, status context.
- **Check set**: the newest check of each exact name on one repository commit. _Avoid_: check history, required checks.
- **Tally**: the partition of the caller's check names by their state or absence. _Avoid_: gate, requiredness, overall status.
- **Missing** (check): no check with that name in the set, distinct from None. _Avoid_: skipped, neutral, none.

## Size

1. One whole slice, about 180–325 product lines across seven source files, about 400–600 law/support lines across the named test paths, and two docs. Estimate 4–6 agent hours including red plants and verification. Build shared and core laws first, then values, reads and memory controls, then pass the package with the narrow GitHub compatibility seam. Land together.

## Findings

- No open native dependency on #1955 (`blocked_by: 0`; its sole declared predecessor is closed #1950). Native dependents are [#1959](https://github.com/kamp-us/tea-fabrika/issues/1959), [#1964](https://github.com/kamp-us/tea-fabrika/issues/1964), [#1970](https://github.com/kamp-us/tea-fabrika/issues/1970) and [#2251](https://github.com/kamp-us/tea-fabrika/issues/2251). The parked #1964 plan [PR #3070](https://github.com/kamp-us/tea-fabrika/pull/3070) explicitly waits for #1955 to land and expects `CheckName`, `CheckState`, `Check`, `CheckSet`, `Read.checks` and one memory setter. Do not duplicate the reader there. [PR #3066](https://github.com/kamp-us/tea-fabrika/pull/3066) belongs to #1972, not #1955; its draft check writer needs #1964 and the #1970 reader for shared readback. It is not an input or blocker to this build.
- #1970 must check what each GitHub endpoint exposes for ordering, pagination, matching the asked commit, and missing reviewer accounts. GitHub's [published OpenAPI](https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.json) declares `404` for combined status, but lists only `200` on the review and check-run lists; that does not prove how a real absent target answers. #1970 must show newest wins across both check inputs, dismissal/no-answer omission, waits/give-ups translation, and the shared suite on `@kalfa/github/test`. ADR 2924 covers a deleted change request author, not evidence that a deleted reviewer's approval counts. Do not infer those wire rules from the memory fake or reorder already translated values to hide an adapter gap.
- This plan proves the scope and identifies the seams. It does not prove a TypeScript sketch compiles, the laws turn red yet, or what live GitHub returns for those cases.
