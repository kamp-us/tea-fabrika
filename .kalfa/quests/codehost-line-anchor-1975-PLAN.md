# #1975: Line anchors from GitHub review comments

**Hold for the Conversation producer. Evidence only, not a build plan.** The documented GitHub REST review-comment response cannot supply the host's `outdated` flag, even for a `RIGHT` comment with a complete current range. It also does not bind the line coordinates to the exact commit on the selected side. The other published shapes checked below do not close that gap. Keep [#1975](https://github.com/kamp-us/tea-fabrika/issues/1975) open. Do not start laws and build, ship a wrapper or split out an unused core value.

## The boundary on this base

[Elm's JSON guide](https://guide.elm-lang.org/effects/json) decodes the needed fields at the edge. That works when the wire shape carries those facts. Here the provider's published schema, not a decoder or a library choice, is the limit. There is no UI update loop or process to model.

- **Code hosting** owns the eventual line anchor and pure GitHub translation. A line anchor is one file, an inclusive line range and one exact commit. The commit identifies the side; `Outdated` is what the host reported. See the [Code hosting glossary](../../kalfa/codehost/GLOSSARY.md#reviews), [0048](../decisions/0048-each-adapter-is-an-entry-point.md), [0050](../decisions/0050-a-vendor-client-is-its-own-package.md) and [0060](../decisions/0060-delivery-lands-with-git.md).
- **Conversation** owns review-comment reads and the closed data it keeps for a thread's [Anchor](../../kalfa/chat/GLOSSARY.md). The cached [#2181 body](https://github.com/kamp-us/tea-fabrika/issues/2181) calls for two REST lists, including repository review comments, and an anchor on a review-comment thread. The cached [#2184 body](https://github.com/kamp-us/tea-fabrika/issues/2184) calls for a pure reader using Code hosting's translation and the host's flag. The other REST list is issue comments, not a source for the missing review-comment facts. Those bodies do not specify a producer for the missing facts. Do not quietly weaken #2181's requirement or choose what Conversation stores in its place.
- **Local base `8fa82554b`:** [`src/index.ts`](../../kalfa/codehost/src/index.ts) exports core model namespaces; [`src/github/CodeHostGitHub.ts`](../../kalfa/codehost/src/github/CodeHostGitHub.ts) is the adapter entry point. [`Review.ts`](../../kalfa/codehost/src/Review.ts) and [`github/ReviewChecks.ts`](../../kalfa/codehost/src/github/ReviewChecks.ts) model review answers, not review comments. [`Comment.ts`](../../kalfa/codehost/src/Comment.ts) models an ordinary posted comment. Neither [`Read.ts`](../../kalfa/codehost/src/Read.ts) nor [`github/Routes.ts`](../../kalfa/codehost/src/github/Routes.ts) declares a review-comment read. The local `kalfa/chat/` contains the glossary, not a producer to verify. [`GitHub.ts`](../../kalfa/github/src/GitHub.ts) declares REST routes with API version `2022-11-28`; the GraphQL client work is separately held, not a dependency to build here.

## What GitHub documents

The evidence is from cached official docs and schemas, not observed product responses. The REST schema below matches the API version in the local client. The GraphQL schema describes an alternate host shape; it is not a proposed call or an approved producer.

| Published shape | Documented facts | Missing link |
| --- | --- | --- |
| [REST review comments](https://docs.github.com/en/rest/pulls/comments?apiVersion=2022-11-28) and [versioned OpenAPI](https://github.com/github/rest-api-description/blob/main/descriptions/api.github.com/api.github.com.2022-11-28.json), `components.schemas.pull-request-review-comment` | The repository list, PR list and get use the same review-comment schema. It describes `path`, `line` (range end), `start_line`, `side` (end side), `start_side`, `original_line`, `original_start_line`, and `commit_id` / `original_commit_id` as the commit the comment applies to and its original counterpart. `subject_type` can be `line` or `file`. | No `outdated` or `is_outdated`, no exact side endpoint fields, no original side or original path fields. The two commit descriptions do not say which is the exact file revision for each side of the selected coordinates. Optional `line` and `original_line` are integers when present in this schema; the start lines are optional and nullable. The schema does not promise which fields go missing when outdated. |
| [REST create a review comment](https://docs.github.com/en/rest/pulls/comments?apiVersion=2022-11-28#create-a-review-comment-for-a-pull-request) | `LEFT` is deletions; `RIGHT` is additions or unchanged context. `line` and `side` describe the end, `start_line` and `start_side` the start. An older request `commit_id` can lead to an outdated comment if later changes modify the line. `position` counts within the diff, not within the file. | The request rules do not map response commit fields to both sides or give an outdatedness test. A reply request ignores positioning parameters; it does not prove that a reply response has its own usable geometry. |
| [Public GraphQL schema](https://docs.github.com/public/fpt/schema.docs.graphql), `PullRequestReviewComment` and `Commit` | The comment has `id`, `outdated: Boolean!`, `path`, nullable current and original start/end lines, and nullable `commit` and `originalCommit` with `oid` when present. | No comment-level `diffSide` or `startDiffSide`, original path or original side fields, or contract tying the associated commits to exact endpoints. Even granting a match to the same REST comment ID, adding the real flag would not fill that gap. `isMinimized` and `minimizedReason` are separate. |
| Same GraphQL schema, `PullRequestReviewThread`, `PullRequestThread` and `PullRequest` | Both thread types have `isOutdated`, `diffSide`, nullable `startDiffSide`, path, current line fields and a `comments` connection. Only `PullRequestReviewThread` has original line fields. A PR has `baseRefOid` and `headRefOid`. | Neither thread gives endpoint commits. The thread flag is not documented as an alias of a member comment's flag. Thread membership does not tie thread geometry to that comment's exact revision or historical side and path. PR ref OIDs are not comment comparison endpoints. |
| [Three-dot PR comparison](https://docs.github.com/articles/about-comparing-branches-in-pull-requests#about-three-dot-comparison-on-github) and [Compare two commits](https://docs.github.com/en/rest/commits/commits?apiVersion=2022-11-28#compare-two-commits) | The normal PR diff compares the merge base on the left with the topic tip on the right. The compare response distinguishes `base_commit` from `merge_base_commit` and can show `previous_filename` for a rename. | This explains which endpoint would matter **if the exact comparison were known**. It does not identify the comparison that produced a comment's coordinates. Comparing today's refs would not establish the historical endpoints or file path. |
| [Review-comment webhook](https://docs.github.com/en/webhooks/webhook-events-and-payloads#pull_request_review_comment) and versioned OpenAPI, `webhook-pull-request-review-comment-created` | The created event wraps a comment and a PR with ref SHAs. Its nested comment permits nullable end lines, unlike the REST list/get schema. | The event supplies neither the comment flag nor a binding to its exact historical comparison. Nullable lines are not a flag. |

**REST-only result: unavailable for the ticket's full anchor, including the straightforward current `RIGHT` case.** A documented field may tell us a side or a line without telling us the file revision or whether GitHub marked the comment outdated. Do not fill the flag from `null`, missing lines, equal or different SHAs, position, a thread's state, a diff hunk or git. Do not use a schema default as an observed side. Do not substitute a ref, a commit's parent, a current path across a rename or the other coordinate set. A crossed-side range is not one file range at one revision.

## Synthetic evidence, not mapper tests

These are projections of documented REST fields, not complete response fixtures or captures. They deliberately leave out unrelated required keys. The third row leaves out optional current line fields to show the missing information. It does not claim that outdated comments always omit current lines.

```json
[
  {
    "node_id": "synthetic-left",
    "subject_type": "line",
    "path": "src/Guide.ts",
    "start_line": 8,
    "line": 10,
    "start_side": "LEFT",
    "side": "LEFT",
    "commit_id": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    "original_commit_id": "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb"
  },
  {
    "node_id": "synthetic-right",
    "subject_type": "line",
    "path": "src/Guide.ts",
    "start_line": 20,
    "line": 22,
    "start_side": "RIGHT",
    "side": "RIGHT",
    "commit_id": "cccccccccccccccccccccccccccccccccccccccc",
    "original_commit_id": "cccccccccccccccccccccccccccccccccccccccc"
  },
  {
    "node_id": "synthetic-outdated",
    "subject_type": "line",
    "path": "src/Guide.ts",
    "side": "LEFT",
    "original_start_line": 3,
    "original_line": 5,
    "commit_id": "dddddddddddddddddddddddddddddddddddddddd",
    "original_commit_id": "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"
  }
]
```

1. **LEFT:** The first row gives lines 8–10 on the left of a diff. It does not identify that comparison's left commit (normally its merge base) or report an outdated flag. Different associated SHAs do not mean `true`.
2. **RIGHT:** The second row gives lines 20–22 on the right. The flag is still missing. Equal associated SHAs do not mean `false`, and the payload does not bind the range to an exact right endpoint under a documented side/commit rule.
3. **Outdated:** The third row gives original line numbers 3–5 but no flag. Even if a separate, synthetic GraphQL comment projection for the same node were `{"id":"synthetic-outdated","outdated":true}`, that would establish only the comment's flag. The REST `side`, `path` and `original_commit_id` do not establish the original side, exact file revision on that side, or path in that revision. There is no anchor to report even after granting the identity match and the flag.

To check these examples offline, compare the REST keys and value kinds to `pull-request-review-comment` and the last flag projection to `PullRequestReviewComment`. Then read each row against the table: a reported range or flag is not enough without a documented binding to the same file revision and side. These are checks of the evidence, not tests of product code or claims about a live outdated deletion.

## Hold and what lifts it

1. **Conversation names the producer.** Bring back a documented host shape, or documented correlation between host shapes, available to Conversation. Show how it ties the host's comment flag, the selected start and end lines, their side and path in that revision, and the exact commit to the **same comment and comparison**. Explain which coordinate set the producer means for a current comment and an outdated one. A matching ID alone does not prove matching coordinates. A historical deletion after a base change or rename is the strongest case to check.
2. **Review what that source can actually support.** A partial pure translator is an option only if it translates real provider fields into a line anchor for a documented class of comments. Name the supported class, show a provider-shaped positive example and an unavailable example for missing evidence, and reconcile those limits with #2181 and #2184 before writing laws. Missing evidence means unavailable, not a default flag or guessed geometry. If the caller must supply finished geometry, or no documented link ties the missing facts to the same comment, revision and side, stop at evidence. Do not introduce a companion caller protocol, a wrapper that always returns unavailable, or a speculative export.
3. **Until then, leave the surfaces alone.** No core or `/github` exports, errors, settings, routes, service spans, shared laws or Conversation changes. [#1961](https://github.com/kamp-us/tea-fabrika/issues/1961) and [#1966](https://github.com/kamp-us/tea-fabrika/issues/1966) own Code hosting settings and rules; this hold changes neither. No new review-comment reads, comparison or git inference, GraphQL client work, credentials, or publication.

Confidence is high about the gap in the documented REST contract. The open dependency is the Conversation producer, not another choice between mapper signatures. No product laws, generators, integration tests, settings or glossary terms are proposed in this hold.

## Files

| File | Change | Product lines expected |
| --- | --- | ---: |
| `.kalfa/quests/codehost-line-anchor-1975-PLAN.md` | Local evidence and the condition for resuming #1975 | 0 |

## Size

1. One local evidence slice: one plan file, about 95 Markdown lines, zero product lines, under one agent hour. No product implementation is sized before the producer is known.

## Findings

No unrelated fix proposed. The cached docs establish published field shapes, not what live GitHub returns for every historical comment or whether an as-yet-unnamed producer can establish exact coordinates. No issue comments or live product responses were fetched, and no credentials were used for this revision.
