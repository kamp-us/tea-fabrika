# `@kalfa/codehost/github`

Code hosting over `@kalfa/github`'s client. A caller's code does not change: the same reads, writes and errors as on any
host. Import it whole:

```ts
import * as CodeHostGitHub from "@kalfa/codehost/github";
```

It needs `@kalfa/github`, an optional peer. No route, Schema or error of the client's leaves the entry point.

## Exports

| Export                               | Is                                                                                                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layer(settings, options?)`          | `Layer<CodeHost \| CommitWriter \| CommentWriter \| OpenWriter \| CloseWriter \| CloseNoteWriter \| PostCheckWriter, never, GitHub>`, sent with the `GitHub` service's own login. |
| `grants(grantSettings, options?)`    | `Layer<AccessGrants, never, GitHub>`, over a `GitHub` service logged in as the App.                                                                                               |
| `granted(grant, settings, options?)` | The same services as `layer`, sent with one grant's secret.                                                                                                                       |
| `Options`                            | `{ deliveries?: Stream<Delivery> }`: webhook deliveries the app already checked. See [Watches](#watches).                                                                         |
| `events`                             | The six webhook events a watch wakes on, to hand `Webhook.verify`.                                                                                                                |
| `Delivery`                           | What `Webhook.verify(secret, delivery, events)` gives: `{ id, _tag, payload }`.                                                                                                   |
| `describe(asked, delivery, body)`    | `Effect<Option<Described>>`: what one checked delivery describes. See [What a delivery describes](#what-a-delivery-describes).                                                    |
| `Described`                          | `{ touches, account?, shows? }`.                                                                                                                                                  |
| `branchDeletion(grant)`              | `Layer<DeleteBranchWriter, never, GitHub>` with a push grant for the repository.                                                                                                  |
| `repositoryVariables(grant)`         | `Layer<RepositoryVariables, never, GitHub>`, sent with one grant's secret.                                                                                                        |

`layer` works with any login: a person's token, an App's installation, or `@kalfa/github/test`'s fake.

## Branch deletion

Only `branchDeletion(grant)` provides the delete branch writer. Both requests check that the grant still opens
`push` on the exact repository and use its login. Each request goes out once. A rate limit returns
`HostUnavailable` even when the client has time to wait. Neither request follows redirects.

1. `GET /repos/{owner}/{repo}/git/ref/heads/{branch}` checks the exact ref. A 404 or a different commit returns
   `RefMoved` without sending a DELETE.
2. `DELETE /repos/{owner}/{repo}/git/refs/heads/{branch}` takes no expected commit. **Another writer can move the
   branch after the GET and lose that move.** An empty 204 confirms deletion but cannot prove which commit was removed.

A lost reply after send, a server error that may have applied, another success status or a nonempty 204 gives
`WriteMayHaveApplied`. The writer never retries. A later missing ref cannot tell who deleted it.

## Change requests

- **One read** is `GET /repos/{owner}/{repo}/pulls/{pull_number}`. GitHub's 404 is none, so an issue's number reads as
  none too. A base repository other than the one asked for, ignoring letter case, gives `HostUnreadable`.
- **A list** pages through `GET /repos/{owner}/{repo}/pulls`, 100 a page. GitHub's `state` query is `open` when the
  filter names only `Draft` and `Open`, `closed` when it names only `Merged` and `Closed`, and `all` otherwise. The
  rest of the filter is checked on this side. Paging stops once one change request past `codehost.list.most` passes
  the filter.
- **What it reads of a pull request:** its number, state, `draft`, `merged_at`, `merge_commit_sha`, title, body,
  author, and the branch, newest commit and repository of its head and base. The id is the path asked, never GitHub's
  spelling. A pull from the repository itself, told by GitHub's numeric repository id, has the asked path as its
  source; a fork's has GitHub's `full_name`. A `null` body is the empty description, a `null` `head.repo` (a deleted
  fork) is a source whose repository is none, and a `null` `user`, or GitHub's `ghost` account, is the ghost. Only the
  exact login `ghost` is that account; `ghost-7` is an account. The answer is decoded by the core's own Schemas.

| GitHub                                               | Change request                                                                   |
| ---------------------------------------------------- | -------------------------------------------------------------------------------- |
| `open`, not merged, `draft: true`                    | `Draft`                                                                          |
| `open`, not merged, `draft: false` or no `draft` key | `Open`                                                                           |
| `closed`, `merged_at` null                           | `Closed` (a closed draft too; a `merge_commit_sha` alone is GitHub's test merge) |
| `closed`, `merged_at` set                            | `Merged`, merged as `merge_commit_sha`                                           |
| `open`, `merged_at` set                              | `HostUnreadable`: GitHub never sends it                                          |

## Reviews and checks

- **Reviews** page through `GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews`. Only `APPROVED` and
  `CHANGES_REQUESTED` count, in the order GitHub sends them, at the commit actually reviewed. A review without a usable
  reviewer or commit is `HostUnreadable`, not dropped.
- **Checks** page through `GET /repos/{owner}/{repo}/commits/{ref}/status`, then
  `GET /repos/{owner}/{repo}/commits/{ref}/check-runs` with `filter=all`. Every status page and run must be for the
  asked commit.

| GitHub                                             | Check state    |
| -------------------------------------------------- | -------------- |
| a pending run, `action_required`, a pending status | `Pending`      |
| `success`                                          | `Passed`       |
| `failure`, `timed_out`, a status `error`           | `Failed`       |
| `neutral`, `skipped`, `cancelled`, `stale`         | `None`         |
| anything else                                      | the read fails |

- All three routes follow GitHub's links and ask for 100 rows a page. `codehost.list.most` counts reviews, or check
  candidates across both check routes before folding by name. Paging stops at one past the limit, and the read fails
  `TooMany`.
- The newest check of a name is picked by a status's update time, a completed run's completion time, or an unfinished
  run's start time. If the newest could have different states, because times are missing or tied, the read fails
  `HostUnreadable`. Equal states among all the possible newest still give an answer.
- GitHub can cap the suites it shows even with `filter=all`, and separate pages and routes are not one view in time.

## Watches

`CodeHost.watch` asks GitHub at once, then again `GitHub.poll` after each answer, while the caller pulls: the interval
is `@kalfa/github`'s setting `github.poll-interval`, 30 seconds unless set. Each read is the same as `get`'s, with the
same requests and the same failures. Through `granted`, each read is checked against the grant first, so a grant that
runs out during a watch fails the next read `HostRefused` `expired` and sends nothing. A watch with a list of pages sends
every page on each read.

On the live client a repeat of a remembered answer is a conditional request: `@kalfa/github`'s live layer sends the REST
`GET` with the ETag it last got and turns GitHub's `304` into the answer it remembered. Such a repeat that finds nothing
changed costs no primary rate limit. Not every repeat is conditional:

- Under `Login.Injected`, a call that brings no token of its own is never remembered. That is every read of `layer` over
  that login; a read through `granted` brings the grant's token.
- An answer dropped past `github.remembered-answers` is asked for in full again.
- The closing read's GraphQL is a `POST` and is never remembered.

See [Remembered answers](../../../github/docs/reference/live.md#remembered-answers) for what is kept.

With `options.deliveries`, a webhook delivery that touches what a watch reads makes it read at once, and the wait starts
again after that read. The interval stays underneath, so a delivery GitHub never sent is caught by the next poll. A
delivery only wakes a read: the answer is always the read's, through the same grant check. Many deliveries before a
read are one read, and nothing is read while the caller does not pull.

| Event                 | Wakes                                                                                        |
| --------------------- | -------------------------------------------------------------------------------------------- |
| `pull_request`        | `changeRequest` of that number; every `changeRequests` and `closingIssues` of the repository |
| `pull_request_review` | `reviews` of that number                                                                     |
| `check_run`           | `checks` of that repository and `check_run.head_sha`                                         |
| `status`              | `checks` of that repository and `sha`                                                        |
| `repository`          | every read of the repository                                                                 |
| `repository_ruleset`  | nothing yet: no read of ref rules exists                                                     |

The repository is matched by `repository.full_name` as exact text, as Code hosting's paths are. A delivery whose name
differs only in letter case wakes nothing, and after a rename only reads of the new name are woken; the poll still
brings both. No delivery's id or payload goes in a span.

## What a delivery describes

`describe(asked, delivery, body)` says what one delivery tells a listener: where to look, and whom to credit if a read
then shows the change. It is never the answer. `asked` is the listener's own spelling of the repository the delivery is
for, `delivery` is what `Webhook.verify` gave, and `body` is the exact bytes it accepted.

- **`touches`** is `{ _tag: "subject", subject }`, a `Subject` to read again, or `{ _tag: "repository", repository }`,
  every subject of the repository.
- **`account`** is GitHub's `sender`, an account or the ghost. A `sender` that is missing or does not decode leaves the
  key out.
- **`shows`** is a few JSON fields. Some object inside `Subject.read`'s answer holds all of them once the answer shows
  the change. A detail that does not decode leaves the key out.

| Event                 | `touches`                            | `shows`                                                                        |
| --------------------- | ------------------------------------ | ------------------------------------------------------------------------------ |
| `pull_request`        | the `changeRequest` of that number   | `{ _tag, newest, title }`                                                      |
| `pull_request_review` | the `reviews` of that number         | `{ _tag, reviewer, commit }` of an approval or an ask for changes; else no key |
| `check_run`           | the `checks` of `check_run.head_sha` | `{ name, state }`, by the table in [Reviews and checks](#reviews-and-checks)   |
| `status`              | the `checks` of `sha`                | `{ name, state }`, by the same table                                           |
| `repository`          | the repository                       | no key                                                                         |
| `repository_ruleset`  | nothing: `describe` gives none       |                                                                                |

A review's state is read in either letter case, since webhooks write it in lower case and the read's route in upper
case. A number or commit id that no `Subject` can hold gives none too.

## Host settings

One `GET /repos/{owner}/{repo}`, with the login or a grant that opens `read` on that exact path. GitHub lists
`Metadata: read` for the route but says viewing merge settings needs `contents: read` and `contents: write`, and its
answer schema promises only the default branch. A 200 with any of the six fields missing or invalid is
`HostUnreadable`. The adapter fills no defaults and asks for no more access.

## Issues

- **One issue** is `GET /repos/{owner}/{repo}/issues/{issue_number}`. GitHub's 404 and 410 are none, and so is an answer
  with the `pull_request` key (a pull request's number), of another number, or whose `repository_url` names another
  repository, letter case aside, under github.com's API or a GitHub Enterprise `/api/v3`: GitHub followed an issue
  moved away.
- **A page** reads `GET /repos/{owner}/{repo}/issues` with `sort=updated`, `direction=asc`, `per_page=100`, `since` one
  second before the page's start, `state` from the filter's states, `labels` when no label name holds a comma, and
  `milestone` by number. Pull requests in the list are dropped. Labels are checked again by exact text, since GitHub's
  filter ignores letter case.
- **Keyset paging.** After each GitHub page it asks page 1 again from the newest time seen, remembering the numbers of
  that second, so an issue edited during the read shifts no other out of sight. It follows
  page numbers only while one second fills a whole GitHub page. It stops at one issue past `codehost.list.most`, or at
  a short GitHub page.
- **What it reads of an issue:** its number, title, state, `state_reason`, labels (text or an object's `name`),
  milestone, assignees and times. A closed issue's `state_reason` of `null`, none or `completed` is `Completed`,
  `not_planned` is `NotPlanned` and `duplicate` is `Duplicate`. Any other word on a closed issue, a closed issue with no
  `closed_at`, or a label with no name is `HostUnreadable`.

## Issue comments

- **A page of a repository's issue comments** reads `GET /repos/{owner}/{repo}/issues/comments` with `sort=updated`,
  `direction=asc`, `per_page=100` and `since` one second early, by the same keyset loop as issues, keyed by comment id.
  Every row moves the loop on, a dropped one too, so a GitHub page of only pull request comments is never read as the
  end.
- **One issue's comments** read `GET /repos/{owner}/{repo}/issues/{issue_number}/comments` with `per_page=100` and
  `since` one second early, every page, since that list takes no sort and is in id order. A comment edited past `since`
  during the read joins the list and shifts the rest down a place, so a page edge can give one twice: the adapter keeps
  one per id, the newest, and sorts them by update time. A 404 or 410 there is no comments.
- **Pull request comments are dropped.** GitHub lists pull request conversation comments in both lists. A row whose
  `html_url` names `/pull/{n}` is dropped, and one naming `/issues/{n}` is an issue's. Either must match the number at
  the end of `issue_url`, else the read fails `HostUnreadable`.
- **What it reads of a comment:** its id, `html_url` as the link, `user` as the author, `body` as the text, and
  `created_at` and `updated_at`. The id is built from the path asked. `user: null` and the `ghost` login are the ghost.
  A row with no `body`, or a blank one, is `HostUnreadable`.
- The read needs `read` under a grant.

## Closing issues

GitHub has them only on GraphQL, as `PullRequest.closingIssuesReferences`: the issues a description names with a
closing word, and the ones a person linked.

- The read pages the same pull list, each row with its `node_id`, and stops one past the limit; past it, it sends no
  GraphQL and the core fails `TooMany`.
- Else it asks `nodes(ids:)` for 100 pull requests a call, 25 references each, and asks `node(id:)` again, 100 at a
  time, for a pull request with more, until done or past the limit.
- Each answer node is matched to its row by id, in any order. An issue of the pull request's own repository, told by
  GitHub's repository id, carries the asked path; any other carries GitHub's `nameWithOwner`.
- Any `null` in the answer, a node that was not asked, a next page with no cursor, and an `errors` envelope are
  `HostUnreadable`.
- Both documents are checked against GitHub's pinned schema in `@kalfa/github`.

## Comments

GitHub has one comment route for both kinds, `POST /repos/{owner}/{repo}/issues/{issue_number}/comments` with
`{ body: text }`, since every pull request is an issue there. So the layer first checks the target is the kind it
names: `GET .../pulls/{pull_number}` for a change request, `GET .../issues/{issue_number}` for an issue. The pulls
route answers 404 for an issue's number, so after that 404 the check reads the issues route too. The check costs one
more request, two on that refusal. The answer's `id` and `html_url` are the comment's id and link.

| Step                      | Client answer                                                                                                | Code hosting                            |
| ------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------- |
| check                     | 2xx, the same number, no `pull_request` on an issue                                                          | go on to post                           |
| check                     | 2xx with `pull_request` (asked an issue)                                                                     | `HostRefused` `kind`, nothing posted    |
| check                     | 2xx of another number                                                                                        | `HostRefused` `moved`, nothing posted   |
| check of a change request | 404, then the issues route answers an issue of the same number                                               | `HostRefused` `kind`, nothing posted    |
| check of a change request | 404, then the issues route answers anything else, a 404 or a 410                                             | `HostRefused` `missing`, nothing posted |
| check                     | a rate limit, `ServerError`, `Unavailable`                                                                   | `HostUnavailable`                       |
| check                     | `ClientError` 401, `Undecodable` input                                                                       | `HostRefused` `login`                   |
| check                     | `ClientError` 404 (of an issue) or 410                                                                       | `HostRefused` `missing`                 |
| check                     | any other `ClientError`                                                                                      | `HostRefused` `denied`                  |
| check                     | `Undecodable` answer                                                                                         | `HostUnreadable`                        |
| post                      | 201 that reads as a `Comment`                                                                                | the comment                             |
| post                      | a rate limit; `Unavailable` that never left                                                                  | `HostUnavailable`                       |
| post                      | `ClientError` 401, `Undecodable` input                                                                       | `HostRefused` `login`                   |
| post                      | any other `ClientError` (403 locked, 404, 410, 422 blank or too long)                                        | `HostRefused` `denied`                  |
| check or post             | `LoginFailed`: nothing was sent                                                                              | as on a read                            |
| post                      | `ServerError`; `Unavailable` that left; `Undecodable` answer; a 201 whose `id` or `html_url` is no comment's | `WriteMayHaveApplied`                   |

## Host commits

A host commit follows [the rule](Write.md#the-host-commit-rule) with GitHub's Git Data routes. On a branch
(`OnBranch`), in order:

1. `GET /repos/{owner}/{repo}/git/commits/{parent}`: the parent and its root folder. A 404 is `NoSuchCommit`.
2. `GET /repos/{owner}/{repo}/git/trees/{sha}`: the root, and each folder along each changed path, each read once and
   whole.
3. Git's edit check (`CommitEdit.check`) over those folders: `NotAFile`, then `PathInTheWay`. Nothing is written yet. A
   submodule (`160000`) is no file, as a link and a folder are not.
4. `POST /repos/{owner}/{repo}/git/blobs`: each new content, as base64.
5. `POST /repos/{owner}/{repo}/git/trees`: each changed folder, deepest first, with its whole entry list. It never sends
   `base_tree` or a `null` sha. A folder whose entries are the ones read keeps its id and is not posted, so an edit that
   changes no file gives the parent's root back: `NoChange`, and nothing more is sent.
6. `POST /repos/{owner}/{repo}/git/commits` with the message, the root folder and `parents: [parent]`. No author or
   committer: GitHub makes the commit as the token's account, at its own clock.
7. `GET /repos/{owner}/{repo}/git/ref/heads/{branch}`, the lease read, the last request before the write. A 404 or
   another commit is `RefMoved`, and nothing moves.
8. `PATCH /repos/{owner}/{repo}/git/refs/heads/{branch}` with `{ sha, force: false }`. `force` can only be false.

For a new branch (`NewBranch`), steps 7 and 8 are `GET /repos/{owner}/{repo}/git/matching-refs/heads/{first part}`,
every page, then `POST /repos/{owner}/{repo}/git/refs`. Of the refs that answer, the branch itself is `RefMoved`, and
the first by code points that is a folder of it or below it is `RefInTheWay`. A name that only starts with the same text
(`bx` beside `b`) is not in the way. `{ref}` is sent as `encodeURIComponent` writes it, slashes included.

| Step                              | Client answer                                                                             | Code hosting                                                                                            |
| --------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| any                               | a rate limit                                                                              | `HostUnavailable`                                                                                       |
| parent read                       | 404                                                                                       | `NoSuchCommit`                                                                                          |
| branch read                       | 404                                                                                       | `RefMoved`                                                                                              |
| any                               | `ClientError` 401, `Undecodable` input                                                    | `HostRefused` `login`                                                                                   |
| a read                            | `ClientError` 404 or 410                                                                  | `HostRefused` `missing`                                                                                 |
| a read                            | any other `ClientError`                                                                   | `HostRefused` `denied`                                                                                  |
| an object post                    | any other `ClientError` (404 included: GitHub's answer for a workflow file)               | `HostRefused` `denied`                                                                                  |
| a read or an object post          | `ServerError`, `Unavailable`                                                              | `HostUnavailable`                                                                                       |
| a read or an object post          | `Undecodable` answer, or an answer this side refuses                                      | `HostUnreadable`                                                                                        |
| ref write                         | 422, read again                                                                           | `RefMoved` or `RefInTheWay` when the read says so, else `HostRefused` `denied` (a rule or a protection) |
| ref write, read again after a 422 | an answer it cannot read                                                                  | `HostUnreadable`                                                                                        |
| ref write                         | any other `ClientError`                                                                   | `HostRefused` `denied`                                                                                  |
| ref write                         | `ServerError`; `Unavailable` that left; `Undecodable` answer; an answer at another commit | `WriteMayHaveApplied`                                                                                   |
| any                               | `LoginFailed`: nothing was sent                                                           | as on a read                                                                                            |
| commit post or ref write          | a 4xx for a file under `.github/workflows/`, with no `workflows` permission               | `HostRefused` `denied`, nothing moved                                                                   |

A failure before the ref write is never `WriteMayHaveApplied`: a blob, folder or commit no ref points at cannot be
reached, and a retry makes the same ones again. An answer this side refuses is a folder GitHub cut (`truncated`), an
entry of a mode git does not write or a name with a `/`, an id that is not 40 hex (a sha256 repository), a branch name
git refuses, or an answer about another commit or ref.

GitHub's REST API has no compare-and-swap on a ref, so a small window stays open between the lease read and the write.
[About the GitHub adapter](../explanation/about-the-github-adapter.md#the-race-that-stays) explains it.

## Open, close and post checks

`layer` and `granted` both give the change request and check writers. Closing a closed pull request sends no update
and posts nothing; a close note is its own write. Posting a check finds the run of that
exact name on that commit and updates it, or creates one. A writer runs one lookup and write at a time; separate writer
layers do not share that order. A confirmed post answers with the run GitHub returned. A later check read can still
fail `HostUnreadable` when an untimed run and a legacy status share a name and disagree.

## Read failures

| Client failure                                                                       | Code hosting error                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `RateLimited`, `ServerError` (5xx), `Unavailable`                                    | `HostUnavailable`                                                                                                                                                                                                                            |
| `ClientError` 401                                                                    | `HostRefused` `login`                                                                                                                                                                                                                        |
| `ClientError` 404                                                                    | none on the one change request read and the one issue read, and no comments on one issue's comment read; `HostRefused` `missing` on every other read, host settings and lists included (a missing repository and a hidden one look the same) |
| `ClientError` 410                                                                    | none on the one issue read, and no comments on one issue's comment read; `HostRefused` `missing` on every other read                                                                                                                         |
| any other `ClientError`                                                              | `HostRefused` `denied`                                                                                                                                                                                                                       |
| `Undecodable` answer                                                                 | `HostUnreadable`                                                                                                                                                                                                                             |
| `Undecodable` input (a token no header can carry)                                    | `HostRefused` `login`                                                                                                                                                                                                                        |
| `LoginFailed` over a `ServerError` or `Unavailable`                                  | `HostUnavailable`                                                                                                                                                                                                                            |
| `LoginFailed` over any other cause (a key that cannot sign, a refused key or App id) | `HostRefused` `login`                                                                                                                                                                                                                        |

Every error the layer makes from a client failure holds that very `GitHubError` or `RateLimited` as its hidden cause.
One made from an answer the core's Schemas refuse holds its `SchemaError`. A check of the core holds none.

## Access grants

`grants` needs a `GitHub` service logged in as the App (`GitHub.Login.App` or `GitHub.Login.Installation`): a plain
token cannot sign as the App, and the first grant over one dies. Each ask sends, in order:

1. `GET /repos/{owner}/{repo}/installation`, as the App: the installation's id and the App's slug. A 404 is
   `HostRefused` `missing`.
2. `POST /app/installations/{installation_id}/access_tokens`, as the App, with the repository's name alone and the
   permissions the asked actions need.
3. `GET /users/<app_slug>[bot]`, with the new token: the account the grant acts as.
4. `DELETE /installation/token`, with the new token, only when the core refused the answer or a step after the token
   failed. GitHub's 401 there counts as ended; any other failure leaves the grant's error as it was.

What each action needs, by GitHub's permission names (a `write` includes the `read`):

| Action                          | GitHub permissions                                                |
| ------------------------------- | ----------------------------------------------------------------- |
| `read`                          | `contents`, `pull_requests`, `issues`, `checks`, `statuses`: read |
| `push`                          | `contents`: write                                                 |
| `open`, `close`                 | `pull_requests`: write                                            |
| `postCheck`                     | `checks`, `statuses`: write                                       |
| `comment`                       | `issues`: write                                                   |
| `putRefRule`, `putHostSettings` | `administration`: write                                           |
| `putRepositoryVariable`         | `variables`: write                                                |

`contents: write` does not open `.github/workflows/`: GitHub asks for `workflows: write` there, which no action names.

`grants.gives` is every action the ask's permissions cover, so some asks give more than they name:

| The ask holds                                                        | GitHub also gives | The app must allow |
| -------------------------------------------------------------------- | ----------------- | ------------------ |
| `open` or `close`, not both                                          | the other         | both               |
| `putRefRule` or `putHostSettings`, not both                          | the other         | both               |
| `push`, `open` or `close`, `comment` and `postCheck`, without `read` | `read`            | `read` too         |

How the answer is read:

| GitHub answers                                                                         | The grant                                                                                |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `token`                                                                                | the secret, Redacted from the first read                                                 |
| `expires_at`                                                                           | the host's expiry                                                                        |
| `permissions`, less `metadata: read`                                                   | the actions, by the table above                                                          |
| `permissions` absent, not a record of GitHub's levels, or a permission no action names | `HostUnreadable`, nothing given                                                          |
| `repositories`                                                                         | each `full_name`, as GitHub wrote it; the core refuses any list but the asked path alone |
| one `full_name` that is the asked path but for letter case                             | `HostRefused` `letter_case`                                                              |
| no `repositories`, `repository_selection: "all"`                                       | `"all"`, which the core refuses                                                          |
| no `repositories`, any other selection                                                 | `HostUnreadable`                                                                         |
| the bot user's `id` and `login`                                                        | the account                                                                              |

A failure at any step reads as a read's does: a 404 (no installation) is `missing`, a 422 (a permission the
installation lacks) and a 403 are `denied`, a 401 is `login`; a rate limit, a 5xx and no answer are `HostUnavailable`.
A 5xx on the token route is `HostUnavailable`, never `WriteMayHaveApplied`: a grant never received opens nothing. A
token answer whose token is not text cannot be revoked and stays live until its hour ends. One whose token reads but
whose other fields do not is `HostUnreadable`, and its token is revoked. An interrupt waits on the token request only.

### Exact grants

`grants(settings, options)` takes three options, each for one narrow ask:

| Option              | The only ask       | The token must hold    |
| ------------------- | ------------------ | ---------------------- |
| `exactComment`      | `comment`          | `issues: write`        |
| `exactPullRequests` | `open` and `close` | `pull_requests: write` |
| `exactPush`         | `push`             | `contents: write`      |

Each needs a 201 answer, selected repositories, no `single_file`, and that permission alone, with only `metadata: read`
beside it. Any other ask is `HostRefused` `grant`, and a token that fails the check is revoked before the caller gets
a grant. An ask of `putRepositoryVariable` must be that action alone, and its token must hold `variables: write` and
`metadata: read` exactly.

## `granted`

`layer` sent with one grant's secret, on every request, pages included. Each call is checked against the grant, as
exact text, at the instant it is asked:

| Call                                        | Needs                |
| ------------------------------------------- | -------------------- |
| a read, issue comments included             | `read`               |
| a host commit                               | `push`               |
| a comment on an issue                       | `comment`            |
| a comment on a change request               | `read` and `comment` |
| opening a change request                    | `open`               |
| closing a change request, or its close note | `close`              |
| a Draft and Open list for one known source  | `open` is enough     |
| posting a check                             | `postCheck`          |

A grant that does not open the call fails `HostRefused` `grant`, and one that has expired `HostRefused` `expired`;
nothing is sent. A list read checks once, before its first page. A grant that ends while later pages are asked gets
GitHub's 401, which is `HostRefused` `login`.

## `repositoryVariables`

Reads, creates and updates a repository variable with a grant that opens `putRepositoryVariable` on that repository.
GitHub's 404 on the read is none. An answer about another name is `HostUnreadable`.
