Plancheck-Version: 3

# Plan: make the GitHub host commit's ref step a true lease (#2824)

**Plan only. Build is blocked.** [#2824](https://github.com/kamp-us/tea-fabrika/issues/2824) is kalfa tooling,
not `next/` or the frozen app. This plan reads detached `9f5a8b136608f5ee59f72861448f1d9cc29bab94`. The
[#1952](https://github.com/kamp-us/tea-fabrika/issues/1952) lead owns the GraphQL client. Draft
[#3130](https://github.com/kamp-us/tea-fabrika/pull/3130) at `38bdf10b3d217e07f0ebdf441743cfa2f4e21753` has one
plan-only commit, “Plan native GraphQL operations in the GitHub client.” It provides no implemented operation,
response evidence or fake seam to build against. The lease prevents an overwrite even if GitHub's reply is unclear. The ticket's
stronger outcome, `RefMoved` for a move in the window, also needs evidence that this write did not apply. The public
schema proves the lease, not how to recognize that outcome in an error response. Do not start laws or build from this
plan before the lead resolves that gap and approves an exact dependency head.

```graphql
# Wire sketch only. Not a @kalfa/github operation declaration or interface.
mutation UpdateHostCommitRef($input: UpdateRefsInput!) {
  updateRefs(input: $input) {
    __typename
  }
}
```

## Known way and evidence

Elm's update loop and Erlang/OTP's processes do not own this ref. A client loop, lock or supervisor cannot arbitrate
with another GitHub writer. The Effect adapter sequences calls, but the compare and write belong on the server. The
Git precedent is [`git push --force-with-lease=<refname>:<expect>`](https://git-scm.com/docs/git-push): send the expected
old value with the write. [GitHub REST update a reference](https://docs.github.com/en/rest/git/refs?apiVersion=2022-11-28#update-a-reference)
only takes `sha` and `force`: “Indicates whether to force the update or to make sure the update is a fast-forward
update.” A fast-forward check does not test equality with the caller's parent. GraphQL `updateRef` also has no old-OID
argument. `updateRefs` is the documented GitHub operation here that does.

Read by unauthenticated GET: [GitHub public schema page](https://docs.github.com/en/graphql/overview/public-schema),
its [SDL download](https://docs.github.com/public/fpt/schema.docs.graphql) (SHA-256
`c0ea8ff1984019b145376bba47619f1cea236a9f669ca993107a7310a5e796cc`), and
[GitHub Git reference, `updateRefs`](https://docs.github.com/en/graphql/reference/git#updaterefs). The SDL has no
preview marker on this field. This proves publication, not the behavior of a particular host or login.

| Case                           | Exact published text or shape                                                                                                                                                                                                                                                                                                                                      | What this plan takes from it                                                                                                                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Ref exists at the expected OID | “`RefUpdate.beforeOid` specifies that the given reference needs to point to the given value before performing any updates.”                                                                                                                                                                                                                                        | With a nonzero parent, the exact ref must exist at that parent. Another OID, even an ancestor of the new commit, does not match. A missing ref cannot match a nonzero OID. Matching is necessary, not permission to bypass rules.                                                             |
| Missing `beforeOid` field      | SDL: `beforeOid: GitObjectID`, with no default. The [GraphQL input coercion spec](https://spec.graphql.org/September2025/#sec-Input-Objects.Input-Coercion) says “if the field is not required, then no entry is added to the coerced unordered map.”                                                                                                              | Omission is syntactically allowed. No documented absence check for this input. Never omit.                                                                                                                                                                                                    |
| Explicit `beforeOid: null`     | Same spec: “there is a semantic difference between the explicitly provided value `null` versus having not provided a value.”                                                                                                                                                                                                                                       | A null map entry is not omission and is not the zero sentinel. GitHub does not document how either omission or null affects this mutation's lease; the adapter sends neither and the fake need not predict what the real host would do.                                                       |
| Exact ref must be absent       | “A value of `0000000000000000000000000000000000000000` can be used to verify that the references should not exist.”                                                                                                                                                                                                                                                | Send the forty-zero string for `NewBranch`, not the commit it starts from. An extant exact ref fails even if it happens to point at the proposed commit. This sentinel is not a promise a name can be created: a parent or child ref can still be in its way, and policy can still refuse it. |
| Destination and force          | “A value of `0000000000000000000000000000000000000000` can be used to delete a reference.” “If `RefUpdate.force` is set to `true`, a non-fast-forward updates for the given reference will be allowed.” SDL: `afterOid: GitObjectID!`, `force: Boolean = false`, `name: GitRefname!`. The scalar is “A fully qualified reference name (e.g. `refs/heads/master`).” | Use the new commit's nonzero OID and explicit `false`. Send `Ref.toRef(branch)` in a JSON variable, not an encoded REST path. No force, delete, tags or batch.                                                                                                                                |
| Atomic rejection               | “All updates are performed atomically, meaning that if one of them is rejected, no other ref will be modified.”                                                                                                                                                                                                                                                    | Only the mutations' ref updates themselves are atomic. Not the prior REST object posts, client-side reads, response delivery or concurrent writers. Rejection of the single update means it was not made; the docs do not say which wire responses prove rejection.                           |
| Input and result               | `updateRefs(input: UpdateRefsInput!): UpdateRefsPayload`; `repositoryId: ID!` is “The Node ID of the repository”; `refUpdates: [RefUpdate!]!`. The payload's only explicit field is `clientMutationId: String`, “A unique identifier for the client performing the mutation.”                                                                                      | Send one update. The result is nullable and contains no ref or OID to compare with the posted commit. Do not use `clientMutationId` as a deduplication key or an acknowledgment of an OID.                                                                                                    |

[GraphQL response](https://spec.graphql.org/September2025/#sec-Response): “A response may contain both a partial response
as well as a list of errors” when an execution error is replaced with null. The spec lists “failure to coerce the
resulting value” as one cause of an [execution error](https://spec.graphql.org/September2025/#sec-Execution-Errors).
A conforming request error result is different: [Request Error Result](https://spec.graphql.org/September2025/#sec-Request-Error-Result)
says it “must not contain an entry with key `data`” and that execution is halted. Do not equate missing `data` in a
broken or truncated envelope with a validated request error, or expect the current #1952 ticket's proposed error list
alone to preserve phase. GitHub does not document the lease-mismatch status, error type/code, message, path, or its
`data` shape for this operation. Neither HTTP 200, `errors`, partial data nor a null mutation payload proves rejection.
GitHub's [rate limits](https://docs.github.com/en/graphql/overview/rate-limits-and-node-limits-for-the-graphql-api#exceeding-the-rate-limit)
say for primary “the response status will still be `200`” and for secondary “the response status will be `200` or
`403`.” The same page says of timeouts: “you may receive either a `502` or `504` status code.” Neither an HTTP class
nor an error string is the ref transaction's outcome. Client rate accounting and any grounded pre-execution handling
belong to #1952; no adapter retries, and no automatic mutation replay after an ambiguous attempt.

**Permissions.** [Installation authentication](https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/authenticating-as-a-github-app-installation)
says “The access token will work with both the GraphQL API and the REST API.” That is general authentication, not
an operation-specific guarantee for `updateRefs`. The published mutation reference and SDL give no permission matrix
for it. `contents: write` on the existing installation/grant is the only proposed permission, not a claim that it
suffices for this mutation on all repositories or with branch rules. Keep the exact `push` guard, repository boundary,
login, grant and permissions (`Permissions.ts`, decision [2731](../decisions/2731-a-grant-records-what-the-host-really-opens.md)).
No `workflows`, administration, new token, scopes or fallback credentials. Keep the existing workflow-file restriction;
REST object-post refusals stay as built. Do not promise which GraphQL status or error GitHub gives for a workflow edit
or protection failure. Lack of public permission evidence is a residual risk, not a reason to widen a grant.

## Current seams and proposed change

- [2809's plan](kalfa-codehost-2809-PLAN.md) dropped the law pinning the wrong outcome. Its suggestion that a
  `GraphQLErrors` reply means nothing moved is not established by the sources above.
- `kalfa/codehost/src/github/Commit.ts` reads and checks the parent/tree/edit, posts blobs, trees and the one-parent
  commit, then prechecks the branch (`branchAt` or paged `inTheWay`). The REST write is then `UpdateRef` or `CreateRef`
  from `Routes.ts`; `refWrite` treats REST 422 as refusal and reads again, and `pointsAt` checks the REST answer's SHA.
  `Client.ts` distinguishes reads, object posts and potentially visible writes; the original failure is kept hidden.
  `HostCommit.ts`, `HostCommitTest.ts` (H1–H11) and the Code hosting glossary settle rule order and failure meaning.
  `CodeHostGitHub.ts` checks `push` before using the grant's client. Keep all of these contracts.
- Decisions [1746](../decisions/1746-a-vendor-client-is-its-own-package.md),
  [1797](../decisions/1797-a-vendor-client-names-no-operation.md) and
  [2039](../decisions/2039-kalfa-github-checks-its-routes-against-octokits-types-and-sends-their-date.md) put vendor
  calls behind the typed client and translation in `/github`. Current `kalfa/github/src/GitHub.ts` and
  `internal/Check.ts` expose typed REST calls, not GraphQL. Lockfile pins: `@octokit/openapi-types` 29.0.1,
  Effect and `@effect/vitest` 4.1.3, Vitest 5.1.2. The exact operation declaration, decoder, error evidence,
  retry behavior and fake seam must be checked on the #1952 handoff head. This is not permission to write that seam,
  import a speculative API or send around the typed client.
- Retain REST prechecks to preserve deterministic stale/gone/exact-ref and UTF-8 prefix-conflict errors before
  sending a mutation. After precheck, read `GET /repos/{owner}/{repo}` using the same service, with an Effect Schema
  for a required nonempty string `node_id`. This REST route already occurs in `kalfa/github/src/Login.test-support.ts`.
  GitHub's [repository route](https://docs.github.com/en/rest/repos/repos?apiVersion=2022-11-28#get-a-repository)
  and [global node ID guide](https://docs.github.com/en/graphql/guides/using-global-node-ids) distinguish numeric
  REST `id` from the opaque ID: “In REST, the global node ID field is named `node_id`.” Pass it unchanged, not a
  synthesized ID, the name or a commit's node ID. No cache, lookup mutation, additional login or version refit.
  The extra REST read is not part of the lease. A failure there is a read's error; no visible write was sent.
- Replace the two REST mutations with one typed `updateRefs` call for the chosen branch. Remove their unused route
  declarations and REST success/422 assumptions. Keep `GetRef` and `MatchingRefs` for prechecks and, only after a
  proven rejection, classification. In `Routes.ts`, `PostCommit` decodes `sha` with `CommitId`, whose shape in
  `kalfa/git/src/internal/object.ts` admits all-zero; `GetCommitObject` decodes `sha` as a string and `parentTree`
  checks equality with the ask. Reject a zero `made` as pre-ref `HostUnreadable`. An `OnBranch` zero parent can
  never reach the mutation: keep `NoSuchCommit` on a normal parent 404, and reject an otherwise-valid host
  answer that echoes zero as `HostUnreadable`. This prevents sending a deletion or turning an existing-ref lease
  into an absence check. Keep real IDs and sentinels apart; no new public schema.
- Proposed success check: request only [`__typename`](https://spec.graphql.org/September2025/#sec-Type-Name-Introspection)
  and require a clean response with non-null `updateRefs` and the literal `UpdateRefsPayload`. No extra read is needed
  to claim the mutation succeeded at its own instant; no claim that the branch is still there at return time. Confirm
  on the handoff head that the decoder can enforce this and does not hide execution errors. Do not return success
  for a fabricated payload or because a later read happens to see the posted OID.

```ts
// Wire values, sketch only. `parent` and `made` are checked real OIDs.
{
  input: {
    repositoryId: nodeId,
    refUpdates: [
      {
        name: Ref.toRef(branch),
        beforeOid: on._tag === "OnBranch" ? parent : "0000000000000000000000000000000000000000",
        afterOid: made,
        force: false,
      },
    ],
  },
}
```

## Decision table for the ref step

These are evidence classes, not new `@kalfa/github` tags or client APIs. Use only distinctions the accepted client
head grounds. Check exhaustive matches in `Client.ts` if #1952 adds failure reasons; keep mutation-specific handling
local and preserve existing REST mappings for other callers.

| Evidence                                                                                                                                                              | Result                                                                                                                                                                                                                            | Follow-up                                                                                                                                                                                                                                                                |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Precheck shows stale/missing `OnBranch`, exact extant `NewBranch`, or a conflicting prefix on `NewBranch`                                                             | Existing `RefMoved` or `RefInTheWay`, exact ref wins over namespace conflict                                                                                                                                                      | No mutation. Preserve checked name, paging and ordering.                                                                                                                                                                                                                 |
| Failure before dispatch, including lookup failure or a grounded not-sent/pre-execution client failure                                                                 | Existing read/login/availability or refusal mapping appropriate to the established cause                                                                                                                                          | No mutation effect, no retry here. A proved limit refusal may map to `HostUnavailable`; the mere presence of a rate-limit-shaped error is not proof.                                                                                                                     |
| Clean, decoded success as above                                                                                                                                       | Return `made`                                                                                                                                                                                                                     | Exactly one call, no REST write or confirmation read.                                                                                                                                                                                                                    |
| Separately grounded rejection of this ref update, with no earlier ambiguous attempt                                                                                   | Read again as today: `RefMoved` if stale/gone or exact branch now exists; `RefInTheWay` if an actual namespace conflict; else `HostRefused` `denied` with hidden cause. A failed diagnostic read gives its existing read failure. | Read is a diagnosis of present state, not identification of which GitHub rule refused the update. A proved policy refusal already classified by the client can retain its refusal mapping without diagnosing a lease. No fabricated rejection detector.                  |
| Dispatched, no grounded answer: generic GraphQL errors with or without data, null/missing/wrong payload, bad JSON, 5xx, lost response, or otherwise unknown execution | `WriteMayHaveApplied`, hiding the original client cause when available                                                                                                                                                            | No adapter retry, REST write, success or definitive nothing-moved error. No adapter diagnostic read on this path; caller may read back before deciding what to do. A status alone (including 422 at this GraphQL boundary) does not authorize the old REST re-read path. |

A later read of another OID is consistent with both “lease rejected” and “write applied, then someone moved the ref.”
A read of `made` also does not identify who moved it. An ambiguous result stays ambiguous in either case, even if
that read would fail. If the branch leaves and returns to `parent` **before** the compare, this is still an OID match,
not a promise that nothing intervened. No extra state or setting can recover that history from a snapshot. This is a
correctness rule, not a configuration option.

## One value traced

A synthetic repository has `refs/heads/x` at `c1`, whose parent is `c0`. `OnBranch(x, c1)` replaces a file. REST
reads/checks the edit and posts `N` with one parent `c1`. Precheck sees `c1`; the repository lookup gives opaque ID
`R_test`. Before the fake compares, its one-shot hook sets `x` to `c0`. The one update names `refs/heads/x`, expects
`c1`, proposes `N` and has `force: false`. The fake observes `c0`, rejects the mismatch in the same cell step, and
keeps `c0`. Both the consumed hook and the before/after ref map are checked. If a grounded rejection reaches the
adapter, a read sees `c0` and the result is `RefMoved`. If all the client knows is an opaque execution error, the
adapter returns `WriteMayHaveApplied` even though the fake knows it rejected. This second result is not the ticket's
stronger acceptance case and must not be presented as closing it.

## Generators

Extend `gitDataScene`, `gitDataWorld` and `reachedGitData`; keep non-ref classes in (c1)–(c9), replacing the REST
write-specific portions. Check actual request reach and observed state per case, not just labels or fixture counts.
No installed credentials, live server, race, signal or host-only test is needed.

- **(l)** Valid `OnBranch` and `NewBranch`, with slash, non-ASCII, `!` and `+` in drawn names; different repositories
  have different opaque IDs and overlapping branch names. Include precheck stale/gone, exact-exists, ancestor and
  descendant namespace conflicts, later-page conflict, and same-text nonconflict. The success cases reach one mutation.
- **(i)** After a good edit and precheck, repo lookup with valid opaque string, 404, outage, missing/null/empty/non-string
  `node_id` (include a numeric REST `id` in the body). Good otherwise-valid host responses with zero `made`, or a
  bogus zero `OnBranch` parent answer, reach the respective sentinel guard. Keep edit/no-change earlier failures.
- **(r)** Hook between precheck and atomic compare: move to ancestor, child, unrelated tip, or delete; create exact new
  ref or insert a conflicting prefix. Include a matching control and a protection-style refusal without a conflict.
  Exercise shared H9 stale-before-dispatch separately. Distinguish server-state rejection from how the response is
  represented. Where grounded rejection is available, vary the diagnostic read: unchanged, divergent, failed or
  unreadable. Use existing checked, paged readers.
- **(u)** Same otherwise-successful asks, fail after dispatch before or after applying; also apply then let a fake writer
  supersede it. Vary the reply independently of the state: errors with null/partial data, missing/unreadable/incorrect
  payload, 5xx and lost answer; include misleading message/code and path text and a status resembling REST 422.
  Generate both apply and do-not-apply for ambiguous reply classes where representable. Grounded not-sent/pre-execution
  controls (including rate limiting only where proved) stay distinct. No dependence on GitHub's real wire error format.
- **(w)** Existing generated workflow-path edit cases for known REST commit-post refusals; at the new ref step exercise
  evidence classes from (r) and (u) for the same paths, not a claimed set of GitHub GraphQL workflow error codes.

## Laws

Use the existing Effect Arbitrary/Vitest fake-backed suite. A fake checks raw wire variables independently of the
adapter's constants and schemas, compares and updates in one cell step, and can fail its reply independently of the
state change. It can reject omitted/null lease fields as outside this adapter contract, not as a prediction about
GitHub. Use #1952's published fake seam once available; no parallel client, cast or trusted adapter-produced outcome.

| Law                                                                                                                                                                                                                                                                                                                                                                       | Kind | Inputs                                | Plant (wrong rule that turns red)                                                                                                                                                                                       | File                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---- | ------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| GC0–GC3 and GC7–GC9 retain H1–H11, request order, edit, no-change and paged name rules. The valid ref step uses the requested repo's node ID and one full unescaped ref, non-null expected OID, nonzero destination and explicit false. A stale precheck sends no mutation.                                                                                               | test | (l), existing edit worlds             | (l) use numeric ID, other repository, percent-escape, null/omit lease, put `parent` on new ref, `force: true`, use a REST fallback or accept a first-page-only precheck                                                 | `kalfa/codehost/src/github/Commit.test.ts`                                |
| GC5–GC6 add lookup and sentinel failures without widening pre-ref errors. Invalid node ID or OID never reaches a mutation; no visible change and no `WriteMayHaveApplied`.                                                                                                                                                                                                | test | (i), existing client failure grid     | (i) fall back to `id`, accept malformed ID, treat lookup outage as a visible write, or encode a delete/absent assertion from a bogus host OID                                                                           | `kalfa/codehost/src/github/Commit.test.ts`                                |
| GC4 race: both lease modes preserve the full ref map after the hook. With a grounded rejection, diagnose `RefMoved`, `RefInTheWay`, or denied/read errors; without it, remain unclear. Matching control applies exactly once. The ancestor case is the ticket's gate.                                                                                                     | test | (r)                                   | (r) use fast-forward only, overwrite exact extant new ref, skip hook, issue a second write, treat all rejections as moved, or claim a diagnostic read proves rejection                                                  | `kalfa/codehost/src/github/Commit.test.ts`                                |
| GC5–GC6 ambiguous mutation: never return `made`, `RefMoved`, `RefInTheWay`, `HostUnreadable` or another definitive failure from an ambiguous dispatch. Verify cause is hidden where present and there is no second send or diagnostic read. Test the same observable failure with and without an effect, and with supersession. Known no-dispatch controls stay definite. | test | (u)                                   | (u) classify from message/code/path/status, accept data accompanied by execution errors, treat null as refusal, decide by re-reading, retry after timeout, drop hidden cause, or mark a proven pre-send failure unclear | `kalfa/codehost/src/github/Commit.test.ts`                                |
| GC10 keeps the REST object-post workflow law, makes no new permission claim, and gives the mutation its evidence-based result regardless of edited path. Existing grant laws still hold; no workflow permission is requested.                                                                                                                                             | test | (w), existing `Grants.test.ts` worlds | (w) map REST object 404 to missing, locally block workflows before host checks, map every workflow execution error to denied, or widen `push`                                                                           | `kalfa/codehost/src/github/Commit.test.ts` and unchanged `Grants.test.ts` |

No new shape lint rule or shared type-law surface. Require the dependency's typed operation/schema check before build;
then run package typecheck and tests, including the existing public writer type laws. Do not add an integration try or
run the existing live try. Fake results show adapter behavior under stated inputs, not what GitHub returns.

## Files

| File                                                                               |  Product lines expected | Change after approval and unblock                                                                        |
| ---------------------------------------------------------------------------------- | ----------------------: | -------------------------------------------------------------------------------------------------------- |
| `kalfa/codehost/src/github/Commit.ts`                                              |                   45–90 | Keep edit/precheck, add lookup sequence and lease mutation result handling.                              |
| `kalfa/codehost/src/github/Routes.ts` and, if needed, one sibling declaration file |               15–35 net | Type-checked REST lookup and typed GraphQL declaration on the agreed seam; remove obsolete REST writes.  |
| `kalfa/codehost/src/github/Client.ts`                                              |                    0–15 | Only exhaustive mappings required by the accepted client error union; no changes to other REST behavior. |
| `kalfa/codehost/src/github/GitData.test-support.ts`                                | 0 (test, about 100–160) | Replace fake REST writers with synthetic compare/update and independently controlled replies.            |
| `kalfa/codehost/src/github/GitDataWorld.test-support.ts`                           |  0 (test, about 90–140) | Generated worlds and witnesses.                                                                          |
| `kalfa/codehost/src/github/Commit.test.ts`                                         |  0 (test, about 90–150) | Update named laws and keep shared host suite.                                                            |
| `kalfa/codehost/README.md`                                                         |              20–40 docs | Replace REST race section and write failure table; document what the lease and unclear answer mean.      |

`Permissions.ts`, legacy live try, core writer, `kalfa/github`, existing proof and held PR are not in this lane.

## Size

1. **Now:** only this unstaged plan. No code, test, host mutation, comment, staged file or commit.
2. **One later adapter PR, after approval and unblock:** about 60–140 product lines, 20–40 README lines and 280–450
   test lines in 6–8 files, about 3–5 agent hours after the client seam is known. Land the adapter, its synthetic laws
   and README together; do not land only the success path or a law pinning today's wrong behavior. Before review run
   the narrow `Commit.test.ts` and `Grants.test.ts`, then package test/typecheck and repo lint/affected checks per
   `AGENTS.md`. Never run a live try for this plan.

## New names

None. Code hosting's **Commit writer**, **Refused** and **May have applied** already supply the caller's words.
`beforeOid`, `updateRefs` and the node ID are GitHub's words, private to the adapter.

## Calls and handoff

- **Server compare, one update, immutable expected value (99%).** Published schema, no REST alternative with the same
  property. Keep diagnostic prechecks (95%); the extra read costs a round trip but preserves the existing contract.
- **REST node ID lookup (95%).** Uses an existing route shape and the same login; the cost is one more pre-write read.
  Prefer it over needing two new GraphQL calls or caching repository identity.
- **Unknown execution stays unclear (99%).** No message, code, path or status guessing and no automatic replay. This
  preserves the meaning of nothing moved. The ability to distinguish a lease rejection from the wire remains unproved.
- **No permissions or live work (100%).** No changes to `push`, scopes, host refs/branches, held PR or proof refs.
  Nothing here establishes operation-specific App acceptance or a real refusal envelope.

**Lead gate:** wait for the exact compatible #1952 draft/head and approve the plan before build. Confirm a clean
success can be decoded, ambiguous mutations are not replayed or flattened into definite failures, and whether the
published client and evidence actually distinguish a rejected lease without inspecting strings or guessing codes.
If that evidence remains unavailable, one owner call via the lead: **keep #2824 blocked on the definitive
`RefMoved` outcome, or explicitly revise the ticket to accept `WriteMayHaveApplied` for an unclassified post-dispatch
race while keeping the no-overwrite guarantee?** Lean keep blocked under the current ticket (95%). Do not silently
replace the acceptance case, and do not ask #1952 to invent a refusal signal.

## Findings

- [2809's plan](kalfa-codehost-2809-PLAN.md), “Errors in a 200 body,” predicted `data.updateRefs: null` and a definitive
  refusal for `GraphQLErrors`. The public nullable schema and general execution-error rules do not establish either
  claim. A synthetic law can show what an atomic compare protects, not pin the undocumented GitHub response or its
  operation-specific permissions.

## Follow-up, 2026-12-01: offline evidence on the client draft

Draft [#3130](https://github.com/kamp-us/tea-fabrika/pull/3130) now has a mock-only client at
[`18e82aac05f65284922135990d7d1e09e127f042`](https://github.com/kamp-us/tea-fabrika/commit/18e82aac05f65284922135990d7d1e09e127f042).
This supersedes the plan-only dependency observation above, not the build gate. The
[latest #2824 limitation](https://github.com/kamp-us/tea-fabrika/issues/2824#issuecomment-7317955400) still holds:
the draft does not approve downstream use of the experimental export, and #1952 still needs its live read.

- `kalfa/github/src/GitHubGraphQL.test-support.ts` adds a test-only `UpdateHostCommitRef` declaration to the existing
  pinned SDL check in `kalfa/github/src/GitHubGraphQL.document.test.ts`. The variable vectors preserve a nonzero
  expected OID for `OnBranch` and forty zeros for `NewBranch`. The local test Schema rejects malformed, null and
  omitted `beforeOid`. SDL coercion instead preserves explicit null and omission as distinct, allowed shapes.
  No resolver ran. The result Schema is a test declaration, not an observed GitHub reply.
- Node 26.13.0, Effect 4.1.3 and `@effect/tsgo` 0.63.0: both package typechecks passed without the consumer probe.
  `KALFA_QUALITY_VITEST_DEPTH=full nice -n 15 pnpm --filter @kalfa/github exec vitest run src/GitHubGraphQL.document.test.ts`
  passed both tests. In a scratch copy, replacing `__typename` with `oid` failed GQ7 (`Cannot query field "oid" on
  type "UpdateRefsPayload"`). Making the local `beforeOid` optional and nullable, or dropping its format check,
  failed the #2824 vector (encoded `Some` where it expected `None`). All plants were removed.
- `pnpm lint` finished the other passes, then timed out at `lint:dead` after 120 seconds. `pnpm run lint:records`
  passed with this addendum present.

To reproduce the adopter blocker, on the pinned head use Node 26.13.0 and run `pnpm install --offline --frozen-lockfile`
with a populated store (the root `prepare` patches `tsc`). Write this temporary file at
`kalfa/codehost/src/github/UpdateRefs.probe.ts` and run `pnpm --filter @kalfa/codehost typecheck` from the root:

```ts
import { GraphQL } from "@kalfa/github";
import { Schema } from "effect";

export const UpdateRefs = GraphQL.mutation("UpdateRefs", {
  document:
    "mutation UpdateRefs($input: UpdateRefsInput!) { updateRefs(input: $input) { __typename } }",
  variables: { input: Schema.Unknown },
  result: Schema.Unknown,
});
```

The unchanged checker exits 1 with this diagnostic. Delete the probe afterward; it is not part of the change.

```text
src/github/UpdateRefs.probe.ts(4,35): error TS377135: `effect/graphql/GraphQL#mutation` is an experimental API. effect(experimentalApiUsage)
```

There is no Codehost declaration, allowance, wrapper or fallback in this follow-up. The tests do not establish an
operation-specific permission, a rejection envelope, or a definitive `RefMoved` from an ambiguous reply. No live
mutation, credentials or owner decision; the adapter remains blocked.
