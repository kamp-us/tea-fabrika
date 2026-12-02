---
summary: GitHub's documented review-comment shapes do not supply both the host's outdated flag and the exact file, range and commit for the same comment and comparison.
---

# Can GitHub's documented review-comment fields supply a line anchor?

Question ([#1975](https://github.com/kamp-us/tea-fabrika/issues/1975)): can a pure translation produce a line anchor with GitHub's own outdated flag and a file range at one exact commit? The [ticket hold and resumption criteria](../quests/codehost-line-anchor-1975-PLAN.md) are in the quest record.

**Short answer: not from the shapes checked.** The REST list/get schema omits the flag and does not bind the coordinates to the exact commit on the selected side. GraphQL documents the comment flag, but the reviewed shapes do not establish that binding, even when the comment identity matches.

[Elm's JSON guide](https://guide.elm-lang.org/effects/json) decodes the needed fields at the edge. That works when the wire shape carries those facts. Here the provider's published schema, not a decoder or a library choice, is the limit. There is no UI update loop or process to model.

## What GitHub documents

The evidence is from cached official docs and schemas, not observed product responses. The REST schema below matches the API version in the [local client](../../kalfa/github/src/GitHub.ts). The GraphQL schema describes an alternate host shape; it is not a proposed call or an approved producer.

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

## Limits

The cached docs establish published field shapes, not what live GitHub returns for every historical comment or whether an as-yet-unnamed producer can establish exact coordinates. No issue comments or live product responses were fetched, and no credentials were used for this revision.
