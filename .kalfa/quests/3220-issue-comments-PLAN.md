# Plan: ticket 3220, codehost reads issue comments, and a write's answer becomes `Comment.Posted`

Today's tooling: `kalfa/codehost` (a kalfa package, not `next/`). One pull request, about 360 product lines net. Ticket:
[3220](https://github.com/kamp-us/tea-fabrika/issues/3220). Decided design:
[3186's answer](https://github.com/kamp-us/tea-fabrika/issues/3186#issuecomment-7403386704), item 5. Stacked on
[3218](https://github.com/kamp-us/tea-fabrika/issues/3218) (pull request
[3227](https://github.com/kamp-us/tea-fabrika/pull/3227)), whose plan is
[3218-issue-reads-PLAN.md](./3218-issue-reads-PLAN.md). Closing issues on GraphQL (3219) stacks on the same parent beside
this one and is left out.

**Doubt first (four calls under 80%, all mine to make, all reversible in this pull request):**

1. **The full `Comment` carries `on: Comment.Target`, not `issue: IssueId`.** `Read.issueComments` only ever gives
   `OnIssue`, so a narrower field would make the other case unrepresentable. I keep `Target` because the target is
   already the settled word for what a comment is on (`Comment.ts`'s header, the glossary's **Comment**), the memory
   host then holds one list of comments for both kinds (a close note is a comment on a change request), and a later
   change request comment read (3177's need 15, "a PR's comments are a room") needs no second class. The core checks
   every answer is `OnIssue` in the asked repository. **75% sure.**
2. **With `issue` given, the GitHub adapter uses the per-issue route, read whole with `GitHub.pages`.** That route has no
   `sort`: GitHub orders it by comment id and filters it by `since`. An edit moves no comment past another in id order,
   but a comment edited past `since` mid-read joins the list and shifts every later one down a place, so a page edge can
   give one comment twice (found in review). The adapter reads every page since `Since.at` minus one second, keeps one
   comment per id, the newest, then sorts and cuts here. A deletion mid-read can shift one comment past a page edge,
   and a loop over one issue with thousands of comments re-reads them each page. Filtering the repository-wide list by
   issue instead would cost a read of every comment in the repository for a first read of one issue. **75% sure.**
3. **The keyset rule and loop become generic and shared with the parent.** `Issue.Since.admits` and `Issue.Page.cut`
   (parent) and the GitHub `scan` loop (parent, `github/Issues.ts`) move their bodies into `internal/keyset.ts` and
   `github/Keyset.ts`, generic over the tie key (issue number, comment id). Both reads call them, with no change to any
   public signature of the parent. The other way is a 90-line copy for comments. **75% sure**: it touches parent code
   as built, which the build must read first.
4. **The comment write laws W1 to W7 move out of `CodeHostTest.ts` into a new `CommentTest.ts`**, as `ChangeRequestTest.ts`
   and `ReviewCheckTest.ts` already sit beside it. `CodeHostTest.ts` is 992 lines, the parent adds up to 8, 3219 adds
   about 4, and this pull request adds 4: past 1,000. The move frees about 410 lines for good and holds this pull
   request's rename edits. `/test`'s exports stay the same names. **75% sure**: the alternative is trimming lines from the
   header, which buys one pull request.

```ts
// The whole idea (sketch). The board's catch-up and the decision reader run the same loop as the parent's issue read.
const loop = (repository: RepositoryPath, from: Comment.Since, issue?: Issue.IssueNumber) =>
  Effect.gen(function* () {
    const host = yield* CodeHost.CodeHost;
    const seen = new Map<Comment.CommentId, Comment.Comment>();
    let since = Option.some(from);
    while (Option.isSome(since)) {
      const page = yield* host.get(
        Read.issueComments(
          repository,
          new Comment.Filter({ ...(issue ? { issue } : {}), updatedSince: since.value }),
        ),
      );
      for (const each of page.comments) seen.set(each.id, each); // a later one replaces an earlier: keep one by id
      since = page.next;
    }
    return seen;
  });
// page: Comment.Page { comments: [Comment{ id: 9001, on: OnIssue{#4}, author: Account{...}, text, createdAt, updatedAt, link }],
//                      next: Some(Since{ at: 10:00:05, given: [9001] }) }
```

## The answer

- **`Comment.Comment` is the full comment**: `id`, `on`, `link`, `author` (`Author.Author`: an account or the ghost),
  `text`, `createdAt`, `updatedAt`.
- **Today's id-and-link class is `Comment.Posted`.** Every comment write answers it. The new name reuses no field, so
  a call site the rename missed fails to compile: `new Comment.Comment({ id, link })` lacks five fields.
- **`Read.issueComments(repository, Comment.Filter)` gives one `Comment.Page`**: `{ comments, next: Option<Comment.Since> }`,
  oldest update first, at most `codehost.list.most`. Never `TooMany`. `Comment.Filter` is `{ issue?: IssueNumber,
  updatedSince: Comment.Since }`, as the decision writes it.
- **Pull request conversation comments never come back.** GitHub's repository-wide list returns them (a pull request
  is an issue there); the adapter drops them, as the parent drops pull requests from `Read.issues`.
- **The memory host holds full comments.** A comment write stamps the host's account and the clock's time. Two new
  controls, `addComment` and `changeComment`, put a comment by anyone at any time and edit one. The comment part moves to
  `internal/memoryComments.ts`, so `MemoryHost.ts` shrinks.
- **On GitHub:** with no `issue`, `GET /repos/{owner}/{repo}/issues/comments` with `sort=updated&direction=asc&per_page=100`
  through the parent's keyset loop. With `issue`, `GET /repos/{owner}/{repo}/issues/{issue_number}/comments`, read whole.

## How others do it

- **GitHub's own lists.** The repository-wide list takes `sort` (`created`, `updated`), `direction` and `since`, and
  "by default, issue comments are ordered by ascending ID". The per-issue list takes `since` only: "Issue comments are
  ordered by ascending ID". Both say they list "comments on issues and pull requests" and `since` means "last updated
  after the given time" (the `@octokit/openapi-types` 29.0.1 in `pnpm-lock.yaml`, `issues/list-comments-for-repo` and
  `issues/list-comments`; [docs](https://docs.github.com/en/rest/issues/comments?apiVersion=2022-11-28#list-issue-comments-for-a-repository);
  the [research note](../research/codehost-watch-and-issue-catch-up.md), "REST: issue comments"). A comment row has no
  `pull_request` key; its `html_url` path names `/pull/{n}` or `/issues/{n}`.
- **Keyset paging** (the parent's "How others do it"): remember the last sort key and ask after it, never skip a count
  ([use-the-index-luke, "No offset"](https://use-the-index-luke.com/no-offset)). An id order that never changes is
  already a keyset order: that is why the per-issue route can use page numbers against edits.
- **Elm and Erlang/OTP** have no paging story; the nearest shape is a cursor the caller owns and hands back, as the
  parent says.
- **Our base.** The parent's `Issue.Since`, `Issue.Page.cut`, keyset `scan` and `IssueTest.ts` suite are the shape to
  follow; `Author` (`Account | Ghost`) and `Pull.ts`'s `authorOf` already read GitHub's two ways of saying a deleted
  account. The decision reader's sketch in [3177's needs table](https://github.com/kamp-us/tea-fabrika/issues/3177#issuecomment-7401886399)
  keys a ledger entry by comment id, so "keep one by id" is what it needs.

## The shape

### `kalfa/codehost/src/Comment.ts` (sketch, about +110 lines)

```ts
import { DateTime, Schema } from "effect";

import * as Author from "./Author.ts";
// Text, CommentId, Link, OnChangeRequest, OnIssue, Target stay as they are.

/** What a comment write gets back: the posted comment's id and link. Two are equal when their fields are. */
export class Posted extends Schema.Class<Posted, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CommentPosted",
)({
  id: CommentId,
  link: Link,
}) {}

/** A comment as the host shows it: on what, by whom, its text, when it was posted and last edited. Two are equal when their fields are. */
export class Comment extends Schema.Class<Comment, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Comment",
)({
  id: CommentId,
  on: Target,
  link: Link,
  author: Author.Author, // the ghost when the host no longer has the account
  text: Text,
  createdAt: Schema.DateTimeUtc,
  updatedAt: Schema.DateTimeUtc, // equal to createdAt until an edit
}) {}

/** Where a comment read starts: comments updated after `at`, and those updated exactly at `at` whose ids are not in `given`. */
export class Since extends Schema.Class<Since, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CommentSince",
)({
  at: Schema.DateTimeUtc,
  given: Schema.UniqueArray(CommentId), // ascending
}) {
  static from(at: DateTime.Utc): Since; // given: []
  admits(comment: Comment): boolean; // keyset.admits(this, comment.updatedAt, comment.id)
}

export class Filter extends Schema.Class<Filter, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CommentFilter",
)({
  issue: Schema.optionalKey(Issue.IssueNumber), // a number: the repository is the read's own, so they cannot disagree
  updatedSince: Since,
}) {
  /** It is on an issue, that issue when one is named, and `updatedSince` admits it. The repository is the core's check. */
  matches(comment: Comment): boolean;
}

/** One page of a comment read, oldest update first, and where to read from next: none when the read reached the end. */
export class Page extends Schema.Class<Page, { readonly brand: unique symbol }>(
  "@kalfa/codehost/CommentPage",
)({
  comments: Schema.Array(Comment),
  next: Schema.OptionFromNullOr(Since),
}) {
  static cut(from: Since, sorted: ReadonlyArray<Comment>, most: number): Page; // keyset.cut, keyed by id
}
```

The module header gains one sentence: "A comment write answers a posted comment, its id and link; a read answers the
whole comment."

### `kalfa/codehost/src/internal/keyset.ts` (new, about 45 lines, most moved from the parent's `Issue.ts`)

```ts
/** Where a read starts: a time and the keys already given at that time. */
export interface From { readonly at: DateTime.Utc; readonly given: ReadonlyArray<number> }
export const admits = (from: From, at: DateTime.Utc, key: number): boolean;
/** The first `most` of `sorted`, and the next start only when one more was there; `given` joins the old one when the time did not move. */
export const cut = <A>(
  from: From | undefined, sorted: ReadonlyArray<A>, most: number,
  stamp: (each: A) => { readonly at: DateTime.Utc; readonly key: number },
): { readonly taken: ReadonlyArray<A>; readonly next: Option.Option<From> };
```

`Issue.Since.admits` and `Issue.Page.cut` keep their signatures and call these. IV1 and IV2 (parent) stay green over the
move; CV1 and CV2 (below) run the same rule keyed by comment id.

### `kalfa/codehost/src/Read.ts` (about +45 lines, additive)

```ts
export type Name = /* the parent's seven */ | "issueComments";

export interface Reads {
  // ...
  /** Comments on the repository's issues that `filter` passes, oldest update first, at most `most + 1`. */
  readonly issueComments: (
    repository: RepositoryPath,
    filter: Comment.Filter,
    most: Settings.Most,
  ) => Effect.Effect<ReadonlyArray<Comment.Comment>, ReadError>;
}

/**
 * Reads one page of comments on a repository's issues, or on one issue. A comment on a change request, of another
 * repository, or one the filter does not pass fails `HostUnreadable`. The core sorts by `updatedAt` (stable), then cuts
 * with `Comment.Page.cut`. Never `TooMany`.
 */
static issueComments(repository: RepositoryPath, filter: Comment.Filter): Read<Comment.Page>;
// span: kalfa.codehost.repository, kalfa.codehost.issue.id (only when filter.issue); then kalfa.codehost.count and kalfa.codehost.more
```

No text, author name or link goes on a span or an event.

### The rename

`Comment.Comment` (id, link) becomes `Comment.Posted` at every call site `git grep -n "Comment\.Comment\b"` lists in
`kalfa/codehost`: `internal/write.ts` (the `comment` kind's answer, `CommentWrite.answered`), `MemoryHost.ts`,
`github/CodeHostGitHub.ts` (the decode after `PostComment`), `CodeHostTest.ts` (moving to `CommentTest.ts`),
`Comment.test-support.ts`, `CodeHost.test.ts`, `CodeHost.types.test.ts`, `Values.test.ts`, `Write.test.ts`,
`github/CodeHostGitHub.types.test.ts`, `github/Frozen.test.ts`, and the README's comment example. `fabrikalfa/src/Comment.ts`
reads only `link` from the answer and names no class, so it changes not a byte; the end typecheck proves it. Old plan
files under `.kalfa/quests/` keep the old name: they are history.

### The memory host

`internal/memoryComments.ts` (new, about 100 lines) takes `refusal`, `linkOf` and `comment` out of `MemoryHost.ts`, over a
structural type as `internal/memoryRead.ts` does (no import of `MemoryHost.ts`, so no cycle):

```ts
interface HeldComments {
  readonly access: { readonly account: HostAccount.HostAccount };
  readonly issues: HashMap.HashMap<Issue.IssueId, Issue.Issue>; // the parent's map
  readonly changeRequests: HashMap.HashMap<ChangeRequest.ChangeRequestId, ChangeRequest.ChangeRequest>;
  readonly comments: ReadonlyArray<Comment.Comment>; // in the order posted or added
}
/** Posts by the rule, as today; the comment is by the host's account, at `at`, with an id one past the largest held. */
export const comment: <H extends HeldComments>(host: H, on: Comment.Target, text: Comment.Text, at: DateTime.Utc)
  => Result.Result<readonly [H, Comment.Posted], HostRefused>;
/** A comment as a person posts one: "held" when its id is held, "not held" when its target is not held as that kind. */
export const addComment: <H extends HeldComments>(host: H, comment: Comment.Comment) => Result.Result<H, BadHost>;
/** A person edits a comment: "not held" when no comment of that id is held on that target. */
export const changeComment: <H extends HeldComments>(host: H, comment: Comment.Comment) => Result.Result<H, BadHost>;
/** The read: held comments on issues of the repository that filter.matches, by updatedAt, ties by id descending, first most + 1. */
export const issueComments: (host: HeldComments, repository: RepositoryPath, filter: Comment.Filter, most: number)
  => ReadonlyArray<Comment.Comment>;
```

`BadHost` moves with them if the build finds it simpler; `MemoryHost.ts` re-exports all four by name. In `MemoryHost.ts`:
`HeldComment` goes (a `Comment.Comment` holds its `id`, `on` and `text`, so every test that maps `host.comments` still reads
the same fields); `Host.comments` becomes `ReadonlyArray<Comment.Comment>`; the comment writer and the close writer read
`DateTime.now` and hand `at` in (`closeRequest` gains `at`); `readsFrom` gains `issueComments` behind
`answering("issueComments", ...)`. Ties by id descending differ from the GitHub fake on purpose, as the parent's do. A
comment does not change its issue's `updatedAt` here, as the parent says.

### The laws suite: `kalfa/codehost/src/IssueCommentTest.ts` (new, exported through `/test`)

```ts
export interface IssueCommentHeld {
  readonly issues: ReadonlyArray<Issue.Issue>; // the parent's classes
  readonly changeRequests: ReadonlyArray<ChangeRequest.ChangeRequest>; // numbers never shared with an issue: one list, as on GitHub
  readonly comments: ReadonlyArray<Comment.Comment>; // on both kinds
}
export interface IssueCommentSubject<R> {
  readonly host: (
    held: IssueCommentHeld,
    settings: Settings.Values,
  ) => Layer.Layer<CodeHost.CodeHost | R>;
  /** A person posts a comment (a new id) or edits one (a held id, a later updatedAt). */
  readonly change: (comment: Comment.Comment) => Effect.Effect<void, never, R>;
  readonly fail: (error: Option.Option<Errors.ReadError>) => Effect.Effect<void, never, R>;
}
export const ISSUE_COMMENT_LAWS = ["IC1", "IC2", "IC3", "IC4", "IC5", "IC6", "IC7"] as const;
```

`CodeHostTest.ts` gains `issueComments(name, subject, options)` and re-exports `ISSUE_COMMENT_LAWS` and the two types,
as it does for `reviewChecks` (4 lines), and loses W1 to W7 to `CommentTest.ts` (doubt 4). It re-exports
`comments`, `COMMENT_LAWS`, `CommentSubject` from there, so no runner changes an import.

### On GitHub

`Routes.ts` (about +35, additive):

```ts
/** A comment row, only the fields read. `user` is null for a deleted account; `body` is absent under other media types. */
const CommentRow = Schema.Struct({
  id: Schema.Int,
  html_url: Schema.String, // .../issues/{n}#issuecomment-{id} on an issue, .../pull/{n}#issuecomment-{id} on a pull request
  issue_url: Schema.String, // https://api.github.com/repos/{owner}/{repo}/issues/{n} for both kinds
  body: Schema.optionalKey(Schema.String),
  user: Schema.NullOr(Account),
  created_at: Schema.String,
  updated_at: Schema.String,
});
export const ListRepoComments = GitHub.route("GET /repos/{owner}/{repo}/issues/comments", {
  successStatus: 200,
  query: {
    sort: Schema.Literal("updated"),
    direction: Schema.Literal("asc"),
    per_page: Schema.Int,
    page: Schema.optionalKey(Schema.Int),
    since: Schema.optionalKey(Schema.String),
  },
  success: Schema.Array(CommentRow),
});
export const ListIssueComments = GitHub.route(
  "GET /repos/{owner}/{repo}/issues/{issue_number}/comments",
  {
    successStatus: 200,
    query: {
      per_page: Schema.Int,
      page: Schema.optionalKey(Schema.Int),
      since: Schema.optionalKey(Schema.String),
    },
    success: Schema.Array(CommentRow),
  },
);
```

`github/IssueComments.ts` (new, about 130 lines):

- `comment(asked, row)`: `Option<Comment>` in the core's encoded form, decoded by `Comment.Comment`. The kind and number
  come from `html_url`'s path tail: `/pull/{n}` is none (dropped), `/issues/{n}` is `OnIssue` in the asked repository
  (asked spelling, as `Pull.ts` does), anything else is `HostUnreadable`. `issue_url`'s last number must equal `n`, else
  `HostUnreadable`. The author is `authorOf(row.user)`, exported from `Pull.ts` (null or `ghost` is the ghost). An absent
  or blank `body` is `HostUnreadable` (GitHub refuses a blank comment, so none can be there).
- `repository(asked, filter, most)`: the parent's keyset loop, now `github/Keyset.ts`'s `scan`, over `ListRepoComments`
  with `since` one second before `Since.at`. Every row advances the loop's start, a dropped pull request row too (its
  `updated_at` and `id` are known), so a GitHub page of only pull request comments moves on.
- `issue(asked, number, filter, most)`: `GitHub.pages(ListIssueComments, { since: at minus one second, per_page: 100 })`
  read whole, translated, admitted, sorted by `updatedAt` then id, first `most + 1`. A 404 or 410 is an empty list (no
  such issue: no comments on it). A pull request's number gives only `/pull/` rows, all dropped: an empty list.

`github/Keyset.ts` (new, about 60 lines, moved from the parent's `github/Issues.ts`): `scan` generic over the row, its
stamp (`updated_at`, key), its translation and its request; `Issues.ts` keeps its signature and calls it.

`CodeHostGitHub.ts` (about +15) gains `issueComments` behind `guard(repository, ["read"])`; `read` already asks `issues:
read` and `pull_requests: read` (`Permissions.ts`), which either list needs.

## One value, traced

`most = 2`. Repository `acme/board` holds issue #4 and pull request #5. Comments, by `updatedAt`: 9001 on #4 at
10:00:00; 9002 on #5 and 9003, 9004 on #4 at 10:00:05; 9005 on #4 at 10:00:09.

1. Read 1, `Filter({ updatedSince: Since.from(09:00:00) })`. The adapter asks `ListRepoComments` with
   `since=08:59:59Z&page=1`. GitHub answers 9001, 9004, 9002, 9003, 9005 (ties in any order). 9002's `html_url` is
   `.../pull/5#issuecomment-9002`: dropped. Kept, stopping at 3: 9001, 9004, 9003. The core checks each is `OnIssue` in
   `acme/board`, sorts (stable): 9001, 9004, 9003. `cut` gives page [9001, 9004] and `next = Since{ at: 10:00:05,
   given: [9004] }`.
2. Read 2 from `next`. Asks `since=10:00:04Z&page=1`. GitHub answers 9003, 9002, 9004, 9005. `admits` drops 9004; 9002
   dropped. Kept: 9003, 9005. Page [9003, 9005], `next` none. The loop holds 9001, 9003, 9004, 9005, each once.
3. A person edits 9001 at 11:00:00. A catch-up from `Since.from(10:00:09)` gives 9005 and 9001 in its new form.
4. The decision reader asks `Filter({ issue: 4, updatedSince: Since.from(epoch) })`. The adapter reads
   `ListIssueComments` for #4 (id order: 9001, 9003, 9004, 9005), sorts by `updatedAt`, gives the first 2 and a `next`.

## Laws

Every law runs in CI and on the laptop: no signal, no `launchctl`, no Electron, no real GitHub. Seed 119120, 100 runs, as
the other codehost suites.

| Law | Kind         | File                           | Holds                                                                                                                                                                                                                     | Inputs             | Plant (product code that turns it red)                                                                                                                                                    |
| --- | ------------ | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| CV1 | test         | `Comment.test.ts`              | `Comment.Since.admits` gives a comment iff `updatedAt > at`, or `= at` and its id is not in `given`.                                                                                                                      | (c), (g)           | `admits` as `updatedAt >= at` (g); `keyset.admits` compares `given` to the wrong key, the issue number (c)                                                                                |
| CV2 | test         | `Comment.test.ts`              | `Comment.Page.cut`: the first `most`; `next` none iff at most `most`; reading the admitted list again from `next` gives exactly those after the page.                                                                     | (c), (h)           | `given` not joined when the time did not move (c); `next` from the `most + 1`th (h)                                                                                                       |
| CV3 | test         | `Comment.test.ts`              | `Comment.Filter.matches`: `OnIssue` only; that issue's number when one is named; `updatedSince` admits.                                                                                                                   | (d), (e), (g)      | `matches` lets `OnChangeRequest` through (d); `issue` ignored (e)                                                                                                                         |
| CV4 | type         | `Read.types.test.ts`           | `Read.issueComments` is `Read<Comment.Page>`; `Write.comment`'s answer is `Comment.Posted`, which is not assignable to `Comment.Comment`; a `Filter` with no `updatedSince` does not compile.                             | n/a                | the comment write answers the full `Comment`; `updatedSince` made optional                                                                                                                |
| IC1 | test, shared | `IssueCommentTest.ts`          | Each page: at most `most`, sorted by `updatedAt`, every comment `OnIssue` in the asked repository, passing the filter. No comment on a change request ever comes back, the repository-wide read included.                 | (b), (c), (d)      | memory `issueComments` ignores the repository (b); the GitHub drop of `/pull/` rows removed (d); the core skips its `OnIssue` check (d, with a stand-in adapter answer in `Read.test.ts`) |
| IC2 | test, shared | `IssueCommentTest.ts`          | The loop from before all, until `next` is none, keeping the last per id, gives exactly the held issue comments (all, or one issue's when named), each field equal, within `ceil(n / most) + 2` reads.                     | (a), (c), (e), (h) | `next` from the `most + 1`th (h: one missed); a ghost read as an account (a); the per-issue read sends no `since` and the core's admit dropped (e)                                        |
| IC3 | test, shared | `IssueCommentTest.ts`          | Catch-up: after a full loop, `change` edits some and adds some; a loop from `Since.from(t)`, `t` the earliest new time, gives exactly those, in their new form, plus any held at or after `t`.                            | (f), (g)           | memory `changeComment` keeps the old `updatedAt` (f); `admits` with `>` (g: a comment at exactly `t` missed)                                                                              |
| IC4 | test, shared | `IssueCommentTest.ts`          | Edits between pages: a comment already given edited later, one not yet given edited past the page, one posted mid-read; the loop still ends with each once, in its newest form.                                           | (f)                | `next` taken as the newest time held rather than the page's last (f: an unread comment skipped)                                                                                           |
| IC5 | test, shared | `IssueCommentTest.ts`          | More held than `most` never fails `TooMany`, `most` from 1 to 4.                                                                                                                                                          | (c), (h)           | `Read.issueComments` reuses `changeRequests`'s `TooMany` check                                                                                                                            |
| IC6 | test, shared | `IssueCommentTest.ts`          | Each of `HostUnavailable`, `HostRefused`, `HostUnreadable` fails the read with it, never an empty page; after none, it answers.                                                                                           | `hostErrors`       | memory `issueComments` ignores `failing`; GitHub's 503 on the per-issue route mapped to an empty page                                                                                     |
| IC7 | test, shared | `IssueCommentTest.ts`          | One `codehost.get` span per read with the read's name, repository, the issue number only when named, count and `more`; no span, attribute or event holds a text, author name or link.                                     | (a), (e)           | the core annotates the author's name or the link                                                                                                                                          |
| MC1 | test         | `MemoryIssueComment.test.ts`   | A comment write's `Posted` comes back from the read: same id and link, the text, `OnIssue`, the host's account, `createdAt = updatedAt =` the clock's time. Ids stay unique after `addComment` seeds high ids.            | (a)                | the write stamps no author; the next id is one past the count (collides with a seeded id)                                                                                                 |
| MC2 | test         | `MemoryIssueComment.test.ts`   | `addComment` refuses a held id ("held") and an unheld target ("not held"); `changeComment` refuses an unknown id or a moved target ("not held"); the runner ran every `ISSUE_COMMENT_LAWS` id (`lawsRun`).                | (d), (e)           | `addComment` overwrites a held id                                                                                                                                                         |
| GC1 | test         | `github/IssueComments.test.ts` | Pull request comments never come back on either route, a GitHub page of only pull request comments included; `issue` naming a pull request's number gives an empty page.                                                  | (d), (i)           | a page of only dropped rows read as the end of the list, the start not advanced past dropped rows (i)                                                                                     |
| GC2 | test         | `github/IssueComments.test.ts` | Each wire row reads as listed under `comment(asked, row)` or fails `HostUnreadable`.                                                                                                                                      | (m)                | `user: null` read as unreadable (m); `issue_url` not checked against `html_url` (m); an absent `body` read as empty text (m)                                                              |
| GC3 | test         | `github/IssueComments.test.ts` | The query sent: repository-wide `sort=updated`, `direction=asc`, `per_page=100`, `since` one second early; per-issue `per_page=100`, `since` one second early, no `sort`. Under both `since` modes the shared IC2 passes. | (j)                | `since` sent as `Since.at` (with (j) strict: the rest of a second missed)                                                                                                                 |
| GC4 | test         | `github/IssueComments.test.ts` | The repository-wide read over several GitHub pages, with an edit to a served comment between two requests, still gives every comment. The per-issue read under the same edit does too.                                    | (k), (l)           | the repository-wide read built on `GitHub.pages`, link pages over an `updated` order (l, with (k) reordering ties)                                                                        |
| GC5 | test         | `github/IssueComments.test.ts` | The per-issue route: 404 and 410 give an empty page; 5xx is `HostUnavailable`.                                                                                                                                            | (n)                | 410 left as `HostRefused` (n)                                                                                                                                                             |
| GC6 | test         | `github/IssueComments.test.ts` | Under `granted`, a grant without `read`, or an expired one, fails the read `HostRefused` and sends nothing.                                                                                                               | (o)                | `issueComments` not behind `guard` (o)                                                                                                                                                    |

The GitHub runner runs the shared suite twice, once per mode of (j), each with (i), (k) and (l) on. A builder checks every
`ISSUE_COMMENT_LAWS` id ran on both runners, as `MemoryReviewCheck.test.ts` does with `lawsRun`. The rename itself
needs no law past CV4: the compiler finds every missed call site.

## Generators

In `kalfa/codehost/src/IssueComment.test-support.ts` unless named, reusing the parent's `Issue.test-support.ts` for
issues and `Comment.test-support.ts` for texts. Times are whole seconds, from a small window so ties are common.

- **(a)** Comment fields: an account author and the ghost; texts of each class `Comment.test-support.ts` draws (every
  character width, white space past ASCII inside); never edited (`updatedAt = createdAt`) and edited.
- **(b)** Two repositories holding the same issue numbers, each with comments.
- **(c)** A run of comments sharing one second, longer than `most` (`most` 1 to 4): at the start of a read and inside
  it.
- **(d)** Comments on change requests (pull request conversation comments), in the same seconds as issue comments.
  Issue and change request numbers never repeat within a repository, as on GitHub.
- **(e)** The `issue` filter: comments on the named issue and on others; a named number held as a change request; a
  named number held as nothing.
- **(f)** Changes between pages: an edit to a comment already given, an edit past the current page, a new comment, at
  least one landing in the same second as another.
- **(g)** Start points: before every comment, exactly at a tie second, after every comment (empty page, `next` none).
- **(h)** Exactly `most` comments left (`next` none) and `most + 1` (`next` some).
- **(i)** GitHub fake only (`github/IssueComments.test-support.ts`, over the parent's fake): more than 100 pull
  request comments in a row, so a GitHub page holds no issue comment.
- **(j)** GitHub fake only: `since` as strict "after", and as "at or after".
- **(k)** GitHub fake only: ties listed in a new order on each request (the parent's reversal).
- **(l)** GitHub fake only: an edit applied between two requests of one read, to a comment on a page already served.
- **(m)** GitHub rows: `user: null`, login `ghost`, a login starting with `ghost`; `body` absent, empty, white space
  only; `html_url` with `/issues/`, `/pull/`, and neither; `issue_url` whose number differs from `html_url`'s; a time
  that is not ISO 8601.
- **(n)** Per-issue answers: 404, 410, 503.
- **(o)** Grants: one opening only `comment`, one expired.

## Files

| File                                                                                                                                                                                                | Change                                                                                                                                                                                                                                                            | Product lines expected |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| `kalfa/codehost/src/Comment.ts` (80)                                                                                                                                                                | `Posted`, the full `Comment`, `Since`, `Filter`, `Page`, header                                                                                                                                                                                                   | +110                   |
| `kalfa/codehost/src/internal/keyset.ts` (new)                                                                                                                                                       | `admits`, `cut`, moved from the parent's `Issue.ts`                                                                                                                                                                                                               | +45                    |
| `kalfa/codehost/src/Issue.ts` (parent's)                                                                                                                                                            | `Since.admits`, `Page.cut` call `keyset`                                                                                                                                                                                                                          | −25                    |
| `kalfa/codehost/src/Read.ts`                                                                                                                                                                        | `Name`, `Reads.issueComments`, `Read.issueComments`                                                                                                                                                                                                               | +45                    |
| `kalfa/codehost/src/internal/write.ts` (385)                                                                                                                                                        | `Comment.Posted` in the `comment` kind                                                                                                                                                                                                                            | 0                      |
| `kalfa/codehost/src/internal/memoryComments.ts` (new)                                                                                                                                               | `comment`, `addComment`, `changeComment`, `issueComments`, `refusal`, `linkOf`                                                                                                                                                                                    | +100                   |
| `kalfa/codehost/src/MemoryHost.ts` (998, parent ±0)                                                                                                                                                 | `HeldComment` gone, comment code moved out, re-exports, `at` into the two writers, the read wired                                                                                                                                                                 | −50                    |
| `kalfa/codehost/src/github/Routes.ts`                                                                                                                                                               | `CommentRow`, `ListRepoComments`, `ListIssueComments`                                                                                                                                                                                                             | +35                    |
| `kalfa/codehost/src/github/IssueComments.ts` (new)                                                                                                                                                  | `comment`, the two reads                                                                                                                                                                                                                                          | +130                   |
| `kalfa/codehost/src/github/Keyset.ts` (new)                                                                                                                                                         | generic `scan`, moved from the parent's `github/Issues.ts`                                                                                                                                                                                                        | +60                    |
| `kalfa/codehost/src/github/Issues.ts` (parent's)                                                                                                                                                    | `scan` calls `Keyset.scan`                                                                                                                                                                                                                                        | −50                    |
| `kalfa/codehost/src/github/Pull.ts` (68)                                                                                                                                                            | export `authorOf`                                                                                                                                                                                                                                                 | 0                      |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`                                                                                                                                                       | `issueComments`, `Comment.Posted`                                                                                                                                                                                                                                 | +15                    |
| `kalfa/codehost/src/index.ts`                                                                                                                                                                       | `Comment`'s one-line doc                                                                                                                                                                                                                                          | +1                     |
| `kalfa/codehost/src/IssueCommentTest.ts` (new)                                                                                                                                                      | IC1 to IC7                                                                                                                                                                                                                                                        | 0 (about +330)         |
| `kalfa/codehost/src/CommentTest.ts` (new)                                                                                                                                                           | W1 to W7, moved from `CodeHostTest.ts`, renamed                                                                                                                                                                                                                   | 0 (about +420 moved)   |
| `kalfa/codehost/src/CodeHostTest.ts` (992)                                                                                                                                                          | W suite out, re-exports in                                                                                                                                                                                                                                        | 0 (about −405)         |
| `kalfa/codehost/src/IssueComment.test-support.ts` (new)                                                                                                                                             | (a) to (h)                                                                                                                                                                                                                                                        | 0 (about +200)         |
| `kalfa/codehost/src/Comment.test.ts` (new)                                                                                                                                                          | CV1 to CV3                                                                                                                                                                                                                                                        | 0 (about +130)         |
| `kalfa/codehost/src/Read.types.test.ts`, `Read.test.ts`                                                                                                                                             | CV4; IC1's stand-in adapter answer                                                                                                                                                                                                                                | 0 (about +35)          |
| `kalfa/codehost/src/MemoryIssueComment.test.ts` (new)                                                                                                                                               | runs IC1 to IC7, MC1, MC2                                                                                                                                                                                                                                         | 0 (about +110)         |
| `kalfa/codehost/src/github/IssueComments.test-support.ts` (new)                                                                                                                                     | the fake's comment rows and two routes, (i) to (n)                                                                                                                                                                                                                | 0 (about +220)         |
| `kalfa/codehost/src/github/IssueComments.test.ts` (new)                                                                                                                                             | runs IC1 to IC7 twice, GC1 to GC6                                                                                                                                                                                                                                 | 0 (about +330)         |
| The rename's test files: `Comment.test-support.ts`, `CodeHost.test.ts`, `CodeHost.types.test.ts`, `Values.test.ts`, `Write.test.ts`, `github/CodeHostGitHub.types.test.ts`, `github/Frozen.test.ts` | `Comment.Posted`                                                                                                                                                                                                                                                  | 0 (about ±0)           |
| `kalfa/codehost/README.md`                                                                                                                                                                          | Read (issue comments, the loop), the comment write's `Comment.Posted` and "read a comment back" line, memory host (`addComment`, `changeComment`, author and time), laws (`IssueCommentSubject`), On GitHub (two routes, `/pull/` dropped, per-issue in id order) | 0 (about +55)          |
| `kalfa/codehost/GLOSSARY.md`                                                                                                                                                                        | the words below                                                                                                                                                                                                                                                   | 0 (about +14)          |
| `.changeset/codehost-issue-comments.md` (new)                                                                                                                                                       | `"@kalfa/codehost": minor`, one paragraph naming the rename                                                                                                                                                                                                       | 0 (+6)                 |

About 360 product lines net, 470 written. No file goes past 1,000: `MemoryHost.ts` ends near 950, `CodeHostTest.ts` near
590, `CodeHostGitHub.test.ts` (999) is not touched. `fabrikalfa/` changes nothing.

## Size

1. **The rename.** `Comment.Comment` to `Comment.Posted` at every call site, the README example. Lands whole: the full
   class does not exist yet, so the old name simply goes.
2. **The words.** The full `Comment`, `Since`, `Filter`, `Page`, `internal/keyset.ts` with the parent's `Issue.ts` calling
   it, CV1 to CV3, (a) to (h), the glossary. Lands whole: nothing reads the new types yet; IV1 and IV2 guard the move.
3. **The memory host holds full comments.** `internal/memoryComments.ts`, `MemoryHost.ts`, the W suite's move to
   `CommentTest.ts`. Lands whole: W1 to W7 and the change request laws stay green.
4. **The read, on both hosts.** `Read.ts`, the memory read, `Routes.ts`, `github/Keyset.ts`, `github/IssueComments.ts`,
   `CodeHostGitHub.ts`, `IssueCommentTest.ts`, `CodeHostTest.ts`'s re-export, both runners, the fake, CV4, IC1 to IC7,
   MC1, MC2, GC1 to GC6. One slice: `Reads` grows a member, so both hosts fill it in one commit to compile.
5. **The docs.** The README and the Changesets note.

About 6 agent hours, most in the fake and GC4.

## What this depends on from the parent (3218)

Planned names, not on this branch yet. When the parent lands, the build checks each against the code as built and
adjusts this plan's sketches to match:

- `Issue.Issue`, `Issue.Open`, `Issue.IssueNumber`; `Issue.Since` (`at`, `given`, `from`, `admits`); `Issue.Page.cut`.
- `Read.Name` holding `"issue" | "issues"`; `Reads.issue`, `Reads.issues`.
- `internal/memoryIssues.ts`: `Host.issues` as `HashMap<IssueId, Issue>`, `file`, `changeIssue`; the comment check
  (`refusal`) already reading the map.
- `IssueTest.ts`'s shape (`IssueSubject`, `ISSUE_LAWS`, `issueReads`), `lawsRun`.
- `Issue.test-support.ts` (`openIssue(id)`); `github/Issues.ts`'s `scan` and `github/Issues.test-support.ts`'s fake
  (tie reversal, the two `since` modes, mid-read edits); `Routes.ts`'s `Account`.

## Words

For `kalfa/codehost/GLOSSARY.md`, in `### Comments` (the parent's `### Issues` beside it):

- **Comment** (changed): Text a host account posts on a change request or an issue, which the host shows under it with
  its author, its own id and link, and when it was posted and last edited. Posting the same text again posts a second
  comment. _Avoid_: reply (Conversation's), message (Conversation's), note, post, remark
- **Posted comment** (new): What a comment write gets back: the new comment's id and link, and nothing else. A read gives
  the whole comment. _Avoid_: receipt, comment ref, comment handle, comment result
- **Issue comment** (new): A comment on an issue. A comment on a change request is not one, though GitHub lists both
  under "issue comments". _Avoid_: PR comment, conversation comment, review comment (Reviews')
- **Comment page** (new): One page of a comment read: at most the list limit of comments, oldest update first, with where
  to read from next, or nothing when the read reached the end. _Avoid_: batch, chunk, thread, comment list (a list is
  whole)
- **Since** (the parent's, widened): "Where an issue read or a comment read starts: a time, and the items updated
  exactly then that an earlier page already gave."

## What this plan cannot tell us

- Whether `html_url`'s `/pull/` path is the only way GitHub marks a pull request conversation comment in these lists.
  The OpenAPI types give no other key; a GitHub Enterprise path shape that differs would fail `HostUnreadable`, loudly.
- Whether a deleted comment is ever seen: no list returns it, so a catch-up never learns a comment is gone. The board
  and the decision reader keep a deleted comment until a full read.
- Cost of a per-issue loop on an issue with thousands of comments: each page re-reads the whole issue since `at`.
  Ten pages of 100 at `most = 100` is about 100 GitHub requests. No numbers from real use.
- Whether a comment edit bumps the issue's `updated_at`. The parent leaves it open; this read does not need it.
- The deletion race on the per-issue route (a comment deleted mid-read shifts one comment past a page edge). Not
  tested against GitHub; the fake does not model it, since it is accepted.

## Findings

- **`fabrikalfa/src/Comment.ts` needs no edit.** It reads only `link` from the write's answer and names no class, so the
  rename passes it by; the end typecheck shows it. No fix needed.
- **`kalfa/codehost/src/github/CodeHostGitHub.test.ts` is 999 of 1,000 lines.** The next law added there fails
  `max-lines`. This plan puts its GitHub laws in a new file; the big file still needs a split some day. No fix here.
- **The README says "nothing in this package can read a comment back yet"** after `WriteMayHaveApplied`
  (`kalfa/codehost/README.md`, "Write: a comment"). After this ticket the comment read can, so the line changes in this
  pull request; fabrikalfa's `CommentWritten` still records `write_may_have_applied` with no read-back. A follow-up
  ticket could settle an unclear comment by reading the issue's comments since just before the write. Not filed here.
- **Changesets is not set up yet** (no `.changeset/` on this branch; [3198](https://github.com/kamp-us/tea-fabrika/issues/3198)
  adds it). The note is written as the parent's is, plain Markdown nothing reads until 3198 lands.

## Calls taken (mine, with how sure)

- The full `Comment` keeps `on: Comment.Target`: 75%. Why under "Doubt first".
- Per-issue route read whole with `GitHub.pages`, kept one per id since an edit past `since` shifts its pages: 75%.
- The keyset rule and loop shared with the parent, generic over the key: 75%.
- W1 to W7 move to `CommentTest.ts` to keep `CodeHostTest.ts` under 1,000 for good: 75%.
- Pull request conversation comments are dropped, not tagged or returned: 80%. The read is named for issues, the
  parent's issue read drops pull requests too (decision item 3), and `on: Target` leaves room for a change request
  comment read later without a new class.
- A pull request comment is told by `html_url`'s `/pull/{n}` path, cross-checked with `issue_url`'s number: 80%. No row
  key says it, and asking the pulls route per comment would cost a request each.
- `updatedSince` is required, as the decision writes `{ issue?, updatedSince }`: 80%. A first read is `Since.from` a
  time before any comment.
- `issue` is an `IssueNumber`, not an `IssueId`, so it cannot name another repository: 90%.
- A per-issue read of a missing (404), deleted (410) or pull request number gives an empty page, as the parent's
  `Read.issue` gives none: 80%.
- An absent or blank `body` is `HostUnreadable`, as `Pull.ts` refuses an answer that cannot be: 75%. The other way,
  reading it as empty text, would need `Comment.Text` to allow blank, which the write's rule forbids.
- The repository of a comment is the asked one; `html_url`'s owner and repository are not compared, so a renamed
  repository does not fail every read: 75%.
- A memory comment write is by the host's account at the clock's time, and its id is one past the largest held: 90%.
- `.changeset` bump `minor`, as the parent's; the package is `0.0.0` and private: 85%.

## Open questions

None for the owner. Lead may overrule:

- `on: Target` vs `issue: IssueId` on the full comment?
- Per-issue route vs repo-wide list filtered by issue?
- Share keyset code with parent vs copy?
