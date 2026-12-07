---
summary: Whether codehost's watch follows issues on a real host, or catch-up reads after missed webhooks need an updatedSince issue read, and what that costs on GitHub.
---

# Does codehost's watch follow issues, or do catch-up reads need `updatedSince`?

Ticket: [3183](https://github.com/kamp-us/tea-fabrika/issues/3183), for the map
[3179](https://github.com/kamp-us/tea-fabrika/issues/3179) (need 4 of
[3177's needs table](https://github.com/kamp-us/tea-fabrika/issues/3177#issuecomment-7401886399): catch-up reads after
missed webhooks, "everything updated since a time, paged").

Method: read `kalfa/codehost` and `kalfa/github` at commit `3b6b97bea6f5a96fa26e734abcea29d0f08907a7`, the GraphQL
schema GitHub publishes (pinned in this repo), and GitHub's REST and GraphQL docs (API version 2022-11-28), read on
2026-12-03. Nothing here was run against GitHub.

## Answer

The watch follows nothing on a real host. `MemoryHost.watch` is a test tool: it re-runs a `Read` each time the in-memory
host changes and gives each new answer. It has no time cursor, no paging, no GitHub version and no issue reads. So "the
same shape for issues" would not give a catch-up read. Catch-up needs `updatedSince` on an issue read, mapped to
GitHub's REST `since` with `sort=updated`. That is cheap: one rate-limit point per 100 issues. One catch: codehost's list
limit (`most`, default 500) fails a longer list with `TooMany` and never cuts it, so a first full read of a few thousand
issues fails unless the limit or the read's shape changes.

## 1. What the watch is today

- **Memory only.** `MemoryHost.watch(read)` is exported from the `/memory` entry point, and the README calls it "a
  memory-only proof, not a watch on the root `CodeHost` service or the GitHub adapter."
  [MemoryHost.ts, lines 773-775](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/MemoryHost.ts#L773-L775),
  [README.md, lines 429-433](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/README.md#L429-L433).
  The `CodeHost` service has only `get`
  ([CodeHost.ts](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/CodeHost.ts)),
  and nothing under `kalfa/codehost/src/github/` mentions a watch.
- **How it works.** `watchRead` subscribes to the memory host's `SubscriptionRef`, runs `read.from(...)` on each new
  state, drops repeats with `Stream.changes`, and stops on the first read error. It runs in one `codehost.watch` span.
  [internal/memoryRead.ts, lines 38-69](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/internal/memoryRead.ts#L38-L69).
  Each answer is the whole answer of the read (the full list), not the items that changed.
- **What it follows.** Any `Read`, which today means `changeRequest`, `changeRequests`, `reviews`, `checks` and
  `hostSettings`
  ([Read.ts, `Name`](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/Read.ts)).
  No issue read exists: `Issue.ts` holds only `IssueNumber` and `IssueId`
  ([Issue.ts](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/Issue.ts)).
- **The laws.** `WatchTest.ts` holds laws CW2 to CW6: the first answer equals `get`, then each different answer arrives
  in order (CW2); lists keep their filter and fail `TooMany` past the limit (CW3); a failure stops the stream with the
  error `get` gives (CW4); each consumer owns its position (CW5); one span per watch with no private text (CW6).
  [WatchTest.ts](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/WatchTest.ts).
  `MemoryWatch.test.ts` runs them against the memory host only
  ([MemoryWatch.test.ts](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/MemoryWatch.test.ts)).
  The laws take a `WatchSubject`, so a GitHub watch could run them, but none exists.
- **No time anywhere.** Neither `ChangeRequest` nor `ChangeRequest.Filter` carries an updated time
  ([ChangeRequest.ts, `Filter` at line 131](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/ChangeRequest.ts#L131-L147)),
  so no read today can ask "since a time".

**So:** a watch is "tell me when this answer changes while I listen". Catch-up is "tell me what changed while I was not
listening". The watch cannot answer the second: on a real host it would have to poll, and a poll of the full list is
what catch-up tries to avoid.

## 2. How codehost pages today

- `@kalfa/github`'s `GitHub.pages(route, input)` follows the `link` header's `rel="next"` until the last page, one
  element per page, and refuses a loop.
  [GitHub.ts, lines 798-836](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/github/src/GitHub.ts#L798-L836).
- The change request list uses it with `per_page: 100`, filters each item, and takes `most + 1` items so the core can
  fail `TooMany` without reading further pages.
  [CodeHostGitHub.ts, lines 195-216](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/github/CodeHostGitHub.ts#L195-L216).
- `most` is the setting `codehost.list.most`, default 500: "A longer list fails with TooMany; it is never cut."
  [Settings.ts, lines 20-30](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/codehost/src/Settings.ts#L20-L30).
- `@kalfa/github` can also send GraphQL (`GitHub.call` takes an Effect GraphQL operation), and keeps GitHub's schema in
  [fixtures/github.schema.graphql](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/github/fixtures/github.schema.graphql).
  No codehost read uses GraphQL today.

**What this means for catch-up:** paging is already solved by `GitHub.pages`. The limit is the real design question. A
catch-up after a short gap returns few items and fits. A first load or a long gap on a repository with a few thousand
issues (3177 says the first user has that many) fails `TooMany` at the default. Options: a larger `most` for that read,
or a read whose answer is one page plus a cursor. That choice belongs to the issue-reads design ticket, not here.

## 3. What GitHub gives

### REST: list repository issues

`GET /repos/{owner}/{repo}/issues`
([docs](https://docs.github.com/en/rest/issues/issues?apiVersion=2022-11-28#list-repository-issues)):

- `since`: "Only show results that were last updated after the given time." ISO 8601.
- `sort`: `created` (default), `updated`, `comments`. `direction`: `asc` or `desc` (default `desc`).
- `state`: `open` (default), `closed`, `all`. `per_page`: default 30, max 100. Paged by `page` and the `link` header.
- Pull requests come back too: "You can identify pull requests by the `pull_request` key", and their `id` is an issue
  id. So one catch-up call sees updated pull requests as well, but only with issue fields (no draft, head or base).
- Cost: most REST `GET`s cost 1 point; 5,000 requests per hour per user token, 5,000 to 12,500 per App installation
  ([rate limits](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api?apiVersion=2022-11-28)).
  A catch-up of N updated issues costs about N/100 requests.
- A conditional request (`if-none-match` with the saved `etag`) that gets `304 Not Modified` "does not count against
  your primary rate limit"
  ([best practices](https://docs.github.com/en/rest/using-the-rest-api/best-practices-for-using-the-rest-api?apiVersion=2022-11-28)).
  So checking "anything new?" on the first page is free when nothing changed.

### REST: list pull requests

`GET /repos/{owner}/{repo}/pulls` has **no** `since`. It has `sort` (`created`, `updated`, `popularity`,
`long-running`) and `direction`
([docs](https://docs.github.com/en/rest/pulls/pulls?apiVersion=2022-11-28#list-pull-requests)). A change request
catch-up would sort by `updated`, descending, and stop paging at the first item older than the cursor (my inference
from those parameters, not a documented recipe).

### REST: issue comments

`GET /repos/{owner}/{repo}/issues/comments` (the whole repository) takes `since`, `sort` (`created`, `updated`) and
`direction`; the per-issue `GET .../issues/{issue_number}/comments` takes `since` only. Both `per_page` max 100
([docs](https://docs.github.com/en/rest/issues/comments?apiVersion=2022-11-28#list-issue-comments-for-a-repository)).

### GraphQL: `closingIssuesReferences` and `filterBy.since`

From GitHub's published schema, pinned in this repo
([fixtures/github.schema.graphql](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/kalfa/github/fixtures/github.schema.graphql)):

- `PullRequest.closingIssuesReferences`: "List of issues that may be closed by this pull request". Arguments: `after`,
  `before`, `first`, `last`, `orderBy`, `userLinkedOnly`, `excludeUserLinked` (lines 45345-45383). It is a paged
  connection of `Issue`. I found no REST field that gives the same list.
- `IssueFilters.since`: "List issues that have been updated at or after the given date" (line 23034), used through
  `Repository.issues(filterBy: ...)`. Note REST says "after" and GraphQL says "at or after".
- `IssueOrderField` and `PullRequestOrderField` both have `UPDATED_AT` (lines 23075 and 46756).

Cost ([GraphQL limits](https://docs.github.com/en/graphql/overview/rate-limits-and-query-limits-for-the-graphql-api)):
add the requests each connection needs at its `first`/`last`, divide by 100, round; minimum 1 point. 5,000 points per
hour per user, 5,000 to 12,500 per App installation, and no more than 2,000 points per minute. `first`/`last` must be
1 to 100. Worked example (predicted by that rule, not run): `pullRequests(first: 100) { closingIssuesReferences(first:
10) { ... } }` is 1 + 100 = 101 requests, so 1 point per 100 pull requests with their closing issues. Add
`labels(first: 20)` on each issue and it becomes 1 + 100 + 1,000 = 1,101, so 11 points. The real cost comes back in
`rateLimit { cost }`.

## 4. What a catch-up read would look like (inference)

Not a decision, only what the sources suggest:

- `Issue.Filter({ updatedSince })` maps to REST `since` plus `sort=updated&direction=asc`, paged with `GitHub.pages`.
  Ascending matters: an issue updated during the scan moves to the end of the list, so it is read again, not skipped.
  Descending with page numbers can skip an item when one ahead of it moves to the front.
- Keep the newest `updated_at` seen as the next cursor, ask again from it (times are whole seconds), and drop repeats by
  number. The memory host's laws would need an updated time on `Issue` and on the memory host's writes.
- `closes` on change requests needs GraphQL; it is cheap per the rule above.

## What this cannot tell us

- Which edits bump an issue's `updated_at` (a new comment, a label, a linked pull request). The docs reached here do
  not list them, and I did not test it. If a label change does not bump it, `since` misses it.
- How GitHub orders items with the same `updated_at`, and whether page-number paging is stable under writes. The
  ascending advice above is reasoning, not a documented guarantee.
- Real GraphQL costs. The numbers above follow the documented rule; GitHub's `rateLimit.cost` is the truth.
- Whether 304 responses stay free through the first user's outbound proxy, which adds the credential. GitHub counts a
  304 as free only when the request was authorized.
- How the list limit (`most`) should treat a catch-up read. That is a design call for the issue-reads ticket.
