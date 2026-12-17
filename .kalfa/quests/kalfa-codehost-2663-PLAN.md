Approved by the lead agent
Plancheck-Version: 3

# Plan: @kalfa/codehost, comment on a change request or an issue (ticket 2663)

This is the kalfa packages (`kalfa/`), new work: not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2663, part of the map https://github.com/kamp-us/tea-fabrika/issues/2659,
so the pull request says `Closes #2663`. One pull request: the core, `/memory`, `/test` and `/github` of
`kalfa/codehost`. Job 1's use is `fabrikalfa[bot]` commenting on https://github.com/kamp-us/tea-fabrika/issues/2411, a
plain issue, through `/github`.

```ts
// The whole idea, a sketch. A comment is a write, as a host commit is. Which kinds of write a host offers is in the
// program's requirements, so a host that does not offer one does not compile, and every write still goes through
// the one Writer the app wraps to record it.
import { CodeHost, Comment, Issue, Write } from "@kalfa/codehost";

const program = Effect.gen(function* () {
  const writer = yield* CodeHost.Writer;
  const on = new Comment.OnIssue({ id: new Issue.IssueId({ repository, number }) }); // or OnChangeRequest({ id })
  return yield* writer.write(Write.Write.comment(on, text)); // Comment { id, link }
}); // Effect<Comment.Comment, HostUnreadable | WriteError, CodeHost.Writer | Write.Comments>

CodeHostGitHub.layer(values); // Layer<CodeHost | Writer | Comments, never, GitHub>: no Commits until 2665
MemoryHost.layer(host, values); // Layer<CodeHost | Writer | Commits | Comments | MemoryHost>
```

## The main call: how a host offers write kinds that land at different times

**Call, 75%: each kind of write is its own adapter service in the write's requirements (`Write<A, E, R>`), and
`Writer` stays the one service every write goes through.** This replaces 2680's one total `Writes` record. It
assumes **2680 merges first** (most likely); this pull request then rebases on it with plain git and reshapes four
of its files.

The clash. Open PR https://github.com/kamp-us/tea-fabrika/pull/2680 (ticket 2664) makes `Writes` one total record
that `writer(writes)` wraps. Once it holds `commit` and `comment`, `/github` must fill `commit` to give any `Writer`,
and GitHub's commit is ticket 2665 (not started). Whichever of 2663 and 2665 lands GitHub's writer first faces a hole,
and a stub is forbidden.

The fix, in Effect's own terms: a requirement a program has and no layer meets is a compile error. So each kind of
write names the adapter service it needs in its `R`, and an adapter's layer provides the kinds it fills:

```ts
// Sketch. src/internal/write.ts: not an entry point, so product code cannot import any of it.
export const run: unique symbol = Symbol("@kalfa/codehost/Write/run"); // not Symbol.for: no one else can make it

export class Commits extends Context.Service<
  Commits,
  {
    readonly commit: (
      ask: HostCommit.HostCommit,
    ) => Effect.Effect<CommitId, HostCommit.Failure | WriteError>;
  }
>()("@kalfa/codehost/Commits") {}

export class Comments extends Context.Service<
  Comments,
  {
    readonly comment: (
      on: Comment.Target,
      text: Comment.Text,
    ) => Effect.Effect<Comment.Comment, HostUnreadable | WriteError>;
  }
>()("@kalfa/codehost/Comments") {}
```

```ts
// Sketch. src/Write.ts after this pull request.
export type Name = "commit" | "comment";
export type Attributes = Readonly<Record<string, string | number | boolean>>;
export type { Comments, Commits } from "./internal/write.ts"; // types only: a program can name them, never call them

export class Write<A, out E, out R> {
  readonly #to: Effect.Effect<A, E | WriteError, R>;
  readonly #answered: (answer: A) => Attributes;
  readonly name: Name;
  readonly attributes: Attributes;
  private constructor(name: Name, attributes: Attributes, to: ..., answered: ...) { ... }

  /** What a record and the span keep of an answer: no text, path or content. */
  answered(answer: A): Attributes { return this.#answered(answer); }

  /** Only `Writer` holds `run`, so only `Writer.write` carries a write out. */
  [run](): Effect.Effect<A, E | WriteError, R> { return this.#to; }

  static commit(ask: HostCommit.HostCommit): Write<CommitId, HostCommit.Failure, Commits>;        // 2680's, rewired
  static comment(on: Comment.Target, text: Comment.Text): Write<Comment.Comment, HostUnreadable, Comments>; // new
}
```

```ts
// Sketch. src/CodeHost.ts after this pull request.
export class Writer extends Context.Service<
  Writer,
  { readonly write: <A, E, R>(write: Write.Write<A, E, R>) => Effect.Effect<A, E | WriteError, R> }
>()("@kalfa/codehost/Writer") {}

/** The one way a write is carried out: one span `codehost.<name>`, the answer's attributes on it only on success. */
export const writer: Writer["Service"] = {
  write: (write) =>
    write[run]().pipe(
      Effect.tap((answer) => Effect.annotateCurrentSpan(write.answered(answer))),
      Effect.withSpan(`codehost.${write.name}`, { attributes: write.attributes }),
    ),
};
```

What this gives:

- **Type-safe, additive.** `/github` provides `Writer | Comments` now. 2665 adds `Commits` to the same layer, and
  nothing else moves. A program that commits over `/github` before 2665 still needs `Commits`, so it does not compile
  (law T6). 1963's open and close add their own kinds the same way. No adapter ever fills a kind it lacks.
- **One place the app wraps.** Every write runs through `Writer.write`. The app records by providing a `Writer` built
  over the adapter's one (law T6's sketch below). Product code cannot go around it: `run` is a symbol from
  `src/internal/`, which no entry point exports, and the kind services are exported as types only.
- **Recordable without a cast.** `name` and `attributes` say what was asked, and `answered(answer)` says what came back,
  so a generic recorder that sees `A` only as a type variable still records the result (map decision 4: who, what,
  result). An error is a Schema value: its `_tag` and fields record as they are, and a `cause` encodes as
  `<redacted>`.
- **What it costs 2680's files.** `Write.ts` (the `R` parameter, `answered`, `run`, the kind services move to
  internal), `CodeHost.ts` (`writer` takes nothing; the span tap moves here from `Write.commit`), `MemoryHost.ts` (its
  layer adds `Commits` beside `Writer`), and in tests T4, T5, G3 and the `CommitSubject`'s layer type. `HostCommit`,
  the memory commit rule, H1 to H10 and every glossary line of 2680 stay as they are.

Why 75% and not more. The plain alternatives each lose something named:

| Shape                                                    | What it loses                                                                                                 |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| 2680 as it is, `Writes` total                            | `/github` cannot give a `Writer` until it has every kind: a hole or a stub.                                   |
| `Writes` with optional fields                            | A missing kind is found at run time, as a die or a made-up error.                                             |
| One `Writer` service per kind (`Commenter`, `Committer`) | The app wraps each one: a new kind can be missed in the record.                                               |
| 2663 and 2665 as one pull request                        | Puts the Git Data API's open problems (2680's Findings: `force: false` is no lease) in job 1's first comment. |
| Kind services exported as values                         | Product code could call `Comments` directly and skip the record.                                              |

The doubt: it is the one shape here that reaches into another lane's files. If the lead prefers, 2680's lane could
take the `Write<A, E, R>` reshape before it merges (its `Writes` record becomes `Commits`), and this pull request then
only adds `comment`. Either order ends in the same code.

**If 2663 must land before 2680.** Not planned. Then this pull request would carry `WriteMayHaveApplied`, `WriteError`,
`Write` and `Writer` itself, and 2680 rebases onto them. The lead re-plans if 2680 stalls.

## Other calls

- **A comment checks its target's kind before it posts, on GitHub, 75%.** GitHub has one number list for issues and
  pull requests, and its comment route takes either ("Every pull request is an issue, but not every issue is a pull
  request", `@octokit/openapi-types` 29.0.1, `issues/create-comment`). GitLab has two lists (`CreateIssueNote` and
  `CreateMergeRequestNote` in its Go client), so the core's target says which kind (`OnChangeRequest`, `OnIssue`), and
  `/github` must make that true: it reads `GET /repos/{owner}/{repo}/pulls/{pull_number}` for a change request, or
  `GET /repos/{owner}/{repo}/issues/{issue_number}` for an issue (refused when the answer has `pull_request`, or another
  number), then posts. Without it, `OnIssue(5)` on a pull request #5 posts on the pull request. Cost: one more request
  per comment, and the read permission for it on the access grant (Findings).
- **A comment adds one failure of its own, `HostUnreadable`, 70%.** The ticket says a write fails with the three
  `WriteError`s. The check above can get an answer this package cannot read, before anything is posted. Calling that
  `HostUnavailable` would say "retry may help" for a broken answer, so `Write.comment` is
  `Write<Comment, HostUnreadable, Comments>`: `HostUnreadable` there always means nothing was posted. `/memory` never
  gives it. An unreadable answer to the post itself is `WriteMayHaveApplied`, since the comment may be up.
- **The three host errors and `WriteMayHaveApplied` get `cause: Schema.optional(Hidden.Cause)`, 90%.** The ticket's
  comment asks for the three; `WriteMayHaveApplied` wraps a client failure on GitHub too, and the pattern
  (`.kalfa/patterns/effect-errors-keep-their-cause.md`, "Keep the cause") covers every case it fits. `TooMany` wraps
  nothing and gets none. `/github` fills each with `Redacted.make(clientError)`, on reads and on the comment. This adds
  the edge Code hosting to Diagnostics (`@kalfa/diagnostics/Hidden`); Diagnostics ranks below Configuration, which Code
  hosting already imports, so no cycle.
- **A comment's text has a character that is not white space, 80%.** `Comment.Text` refuses `""` and white space only,
  which GitHub refuses with a 422 ("cannot be blank", not checked against the live API). Every other text is kept byte
  for byte. GitHub's length limit is GitHub's: a 422 is `HostRefused`, and the core sets no limit.
- **A retry may post twice, and nothing reads back yet.** A comment has no lease and no key. `Writer` never retries. The
  README says that after `WriteMayHaveApplied` a comment cannot be read back here yet. Job 1's app records the unclear
  result and does not retry (2668). A read of comments is its own ticket (Findings).

## Searched first

- The ticket and its one comment; the map 2659 and its settled comment (decisions 2 and 4, the lean "the app records;
  the packages do not"); 1963 (the write errors), 2664, 2665, 2668 and 2182 (Conversation's reply, parked).
- PR 2680's branch (`git show origin/fabrikalfa/codehost-commit:<path>`): its plan
  `.kalfa/quests/kalfa-codehost-2664-PLAN.md` (Doubts and Findings), `Write.ts`, `CodeHost.ts`, `Errors.ts`,
  `MemoryHost.ts`, `CodeHostTest.ts` (H1 to H10), `HostCommit.test-support.ts` (`Trouble`, `countingWrites`), the T4,
  T5, G3 and M3 laws, its README and glossary. The PR is a draft and GitHub calls it `dirty` against main (it has to
  rebase over 1969).
- Main at 49f5b32: `kalfa/codehost/README.md`, `GLOSSARY.md`, all of `kalfa/codehost/src` (the `/github` entry point
  from https://github.com/kamp-us/tea-fabrika/pull/2676 and its plan `.kalfa/quests/codehost-github-read-PLAN.md`);
  `kalfa/github/README.md` and `src/GitHub.ts` (`ClientError`, `ServerError.mayHaveApplied`, `Unavailable`,
  `Undecodable`, `RateLimited`, `internal/wire.ts` `mayHaveApplied = left && method !== "GET"`), `src/TestGitHub.ts`
  (`answer` with `{ status: 201 }`, `refuse`, `layer`); `kalfa/diagnostics/README.md` and `src/Hidden.ts`;
  `kalfa/AGENTS.md` (import ranks); `.kalfa/glossary/GLOSSARY-MAP.md`; `kalfa/chat/GLOSSARY.md` (Message avoids
  "comment", Reply avoids "post").
- `rg -il` for "comment", "reply", "issue", "Hidden.Cause", "write kind" over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`: no decision on comments; the cause pattern above; nothing on write kinds.
- Installed: `effect` 4.1.3 (`Context.Service`, `Schema.isPattern`, `Schema.TaggedClass`, `Effect.withSpan`,
  `Effect.annotateCurrentSpan`), `@octokit/openapi-types` 29.0.1.

## How others do it

- **Erlang/OTP.** A behaviour may mark callbacks `-optional_callbacks`, and the caller asks
  `erlang:function_exported/3` at run time. Same need (an implementation offers some operations), checked late. Effect
  lets us check it at compile time instead.
- **Effect.** A service a program needs sits in its `R`, and a program with a requirement left cannot run
  (`node_modules/effect/AGENTS.md`, "Context.Service"). One service per capability is how Effect code splits what a
  provider offers; this plan uses that and nothing new.
- **Octokit and GitHub.** `octokit.rest.issues.createComment` is the comment on both kinds;
  `POST /repos/{owner}/{repo}/issues/{issue_number}/comments` with `{ body }`, answered 201 with an `issue-comment`
  (`id: number | bigint`, `html_url`, `issue_url`, `user`, `created_at`), and 403, 404, 410 and 422 as errors. Gitea
  has the same route. GitLab splits the two (issue notes, merge request notes).
- **Elm** has no say: no update loop here.

## The shape

### Errors.ts (changes)

```ts
import * as Hidden from "@kalfa/diagnostics/Hidden";

export class HostUnavailable extends Schema.TaggedError<
  HostUnavailable,
  { readonly brand: unique symbol }
>()("HostUnavailable", { cause: Schema.optional(Hidden.Cause) }) {}
// HostRefused, HostUnreadable and WriteMayHaveApplied the same. TooMany unchanged. ReadError, WriteError unchanged.
```

### Issue.ts (new)

```ts
/** The number the host gave an issue in its repository: a whole number above 0. Not a ChangeNumber. */
export const IssueNumber = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/IssueNumber"),
);
export type IssueNumber = typeof IssueNumber.Type;

/** This package's own id of an issue: the repository path and the number. */
export class IssueId extends Schema.Class<IssueId, { readonly brand: unique symbol }>(
  "@kalfa/codehost/IssueId",
)({
  repository: RepositoryPath,
  number: IssueNumber,
}) {}
```

### Comment.ts (new)

```ts
/** A comment's text: Markdown, kept byte for byte, with a character that is not white space. */
export const Text = Schema.String.check(Schema.isPattern(/\S/u)).pipe(
  Schema.brand("@kalfa/codehost/CommentText"),
);
export type Text = typeof Text.Type;

/** The host's own number of a comment: a whole number above 0. */
export const CommentId = Schema.Int.check(Schema.isGreaterThan(0)).pipe(
  Schema.brand("@kalfa/codehost/CommentId"),
);
export type CommentId = typeof CommentId.Type;

/** Where a person opens the comment: an https address. */
export const Link = Schema.String.check(Schema.isPattern(/^https:\/\/\S+$/u)).pipe(
  Schema.brand("@kalfa/codehost/CommentLink"),
);

export class OnChangeRequest extends Schema.TaggedClass<
  OnChangeRequest,
  { readonly brand: unique symbol }
>()("OnChangeRequest", { id: ChangeRequest.ChangeRequestId }) {}
export class OnIssue extends Schema.TaggedClass<OnIssue, { readonly brand: unique symbol }>()(
  "OnIssue",
  { id: Issue.IssueId },
) {}
export const Target = Schema.Union([OnChangeRequest, OnIssue]);
export type Target = OnChangeRequest | OnIssue;

/** A comment the host posted: its id and its link. */
export class Comment extends Schema.Class<Comment, { readonly brand: unique symbol }>(
  "@kalfa/codehost/Comment",
)({
  id: CommentId,
  link: Link,
}) {}
```

### Write.comment (new, in Write.ts)

```ts
// Sketch.
static comment(on: Comment.Target, text: Comment.Text): Write<Comment.Comment, HostUnreadable, Comments> {
  return new Write(
    "comment",
    {
      "kalfa.codehost.repository": on.id.repository,
      "kalfa.codehost.target": on._tag === "OnIssue" ? "issue" : "change_request",
      ...(on._tag === "OnIssue" ? { "kalfa.codehost.issue.id": on.id.number } : { "vcs.change.id": String(on.id.number) }),
      "kalfa.codehost.comment.length": [...text].length, // code points; never the text
    },
    Comments.use((comments) => comments.comment(on, text)),
    (comment) => ({ "kalfa.codehost.comment.id": comment.id, "kalfa.codehost.comment.link": comment.link }),
  );
}
```

`Write.commit` keeps 2680's attributes and gives `answered: (id) => ({ "vcs.ref.head.revision": id })`, so its span is
the same as in H10.

### /memory (adds)

```ts
// Sketch, beside 2680's Host fields.
export interface HeldComment { readonly id: Comment.CommentId; readonly on: Comment.Target; readonly text: Comment.Text }

export interface Host {
  // ...2680's fields
  readonly issues: HashSet.HashSet<Issue.IssueId>;
  readonly comments: ReadonlyArray<HeldComment>; // in the order posted
}

export const file = (host: Host, id: Issue.IssueId): Result.Result<Host, BadHost>; // a person files an issue; `held` if held
export const comment = (host: Host, on: Comment.Target, text: Comment.Text)
  : Result.Result<readonly [Host, Comment.Comment], HostRefused>; // the rule, pure
```

The rule, the same on every host: the target is held as the kind it names, in its repository (a change request id in
`changeRequests`, an issue id in `issues`), else `HostRefused` and nothing posted. Then the comment is held with id
`comments.length + 1` and link `https://memory.invalid/<repository>/<issues|change-requests>/<number>#comment-<id>`.
Issues and change requests are two number lists in memory, as on GitLab; a law never needs the same number in both.

Troubles reuse 2680's `troubles` map under the name `"comment"`, in 2680's order: `HostUnavailable` and `HostRefused`
fail first and post nothing; `Unclear({ applies })` gives the rule's own `HostRefused` when the target is wrong, and
else fails `WriteMayHaveApplied`, keeping the comment only if `applies`. The layer adds `Context.add(Comments, ...)`
and `Context.add(Commits, ...)` (2680's commit function, unchanged) beside `Writer`.

### /github (adds)

```ts
// Sketch. Routes.ts. Only the fields read.
export const PullNumber = GitHub.route("GET /repos/{owner}/{repo}/pulls/{pull_number}", {
  success: Schema.Struct({ number: Schema.Int }),
});
export const GetIssue = GitHub.route("GET /repos/{owner}/{repo}/issues/{issue_number}", {
  success: Schema.Struct({
    number: Schema.Int,
    pull_request: Schema.optionalKey(Schema.Struct({})),
  }),
});
export const PostComment = GitHub.route(
  "POST /repos/{owner}/{repo}/issues/{issue_number}/comments",
  {
    payload: Schema.Struct({ body: Schema.String }),
    success: Schema.Struct({ id: Schema.Int, html_url: Schema.String }),
  },
);
```

`PullNumber` is a second, thinner declaration of the route `GetPull` already declares, so a pull with odd fields still
counts as there. If `route` refuses `Schema.Struct({})` for `pull_request`, use the narrowest field GitHub always sends
in it (`url`, nullable). The layer provides `CodeHost | Writer | Comments` and still exports only `layer`.

| Step  | Client answer                                                                                                             | Code hosting                                                                 |
| ----- | ------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| check | 2xx, same number, no `pull_request` on an issue                                                                           | go on to post                                                                |
| check | 2xx with `pull_request` (asked an issue), or another number (a transfer GitHub followed)                                  | `HostRefused`, nothing posted                                                |
| check | `ClientError` 404, 410, other 4xx                                                                                         | `HostRefused`                                                                |
| check | rate limit (`RateLimited`, 429, 403 with the rate text), `ServerError`, `Unavailable`                                     | `HostUnavailable`                                                            |
| check | `Undecodable` answer                                                                                                      | `HostUnreadable` (comment's own failure)                                     |
| post  | 201 that decodes to a `Comment`                                                                                           | the `Comment`: `id`, `html_url` as `link`                                    |
| post  | rate limit (as above)                                                                                                     | `HostUnavailable`                                                            |
| post  | any other `ClientError` (403 locked, 404, 410, 422 blank or too long)                                                     | `HostRefused`                                                                |
| post  | `ServerError` (5xx); `Unavailable` with `mayHaveApplied: true`                                                            | `WriteMayHaveApplied`                                                        |
| post  | `Unavailable` with `mayHaveApplied: false`                                                                                | `HostUnavailable`                                                            |
| post  | `Undecodable` input                                                                                                       | `HostRefused`                                                                |
| post  | `Undecodable` answer (a 201 it cannot read, a status it does not read), or a 201 whose `id` or `html_url` fails `Comment` | `WriteMayHaveApplied`                                                        |
| any   |                                                                                                                           | `cause: Redacted.make(clientError)`, the very `GitHubError` or `RateLimited` |

The read errors of 1969 get the same `cause` from `readError`, and a decode failure in `changeRequest` keeps its
`SchemaError` as cause. A guard of the core (another id, a filter it fails, a deleted fork) has no failure under it and
no cause.

## One value, traced

1. The app holds `on = OnIssue({ id: IssueId({ repository: "kamp-us/tea-fabrika", number: 2411 }) })` and a `Text`
   decoded from what it was asked to post.
2. `Write.Write.comment(on, text)` is a value: `name: "comment"`, attributes `{ kalfa.codehost.repository,
   kalfa.codehost.target: "issue", kalfa.codehost.issue.id: 2411, kalfa.codehost.comment.length: 64 }`. Nothing ran.
3. The app's recording `Writer` calls the inner `writer.write`: span `codehost.comment` opens with those attributes,
   and `write[run]()` asks `Comments` for its `comment`.
4. `/github`: `GET /repos/kamp-us/tea-fabrika/issues/2411` answers `{ number: 2411 }` with no `pull_request`: a plain
   issue, go on.
5. `POST /repos/kamp-us/tea-fabrika/issues/2411/comments` with `{ body: text }` answers 201 `{ id: 7300000001,
   html_url: "https://github.com/kamp-us/tea-fabrika/issues/2411#issuecomment-7300000001", ... }`; the rest is dropped.
6. It decodes to `Comment({ id: 7300000001, link: ... })`. `writer` writes `answered(comment)` on the span: the id and
   the link, never the text. The span ends.
7. The recorder writes: who asked (from its token), `write.name`, `write.attributes`, `write.answered(comment)`.
8. Had step 5 answered 502: `ServerError { mayHaveApplied: true }`, so `WriteMayHaveApplied({ cause: Redacted(the
   GitHubError) })`. The span fails with no id; the record says `_tag: "WriteMayHaveApplied"` and encodes the cause as
   `<redacted>`. Nothing retries.

The app's recorder, so the plan shows decision 4 can be met (sketch, the app's code, not this package's):

```ts
const recording = Layer.effect(
  CodeHost.Writer,
  Effect.gen(function* () {
    const inner = yield* CodeHost.Writer;
    const ledger = yield* Ledger; // captured at build, so `write` keeps its own R
    return {
      write: (write) =>
        inner.write(write).pipe(Effect.onExit((exit) => record(ledger, write, exit))),
    };
  }),
);
```

## Generators

Targets, drawn in a seed of two repositories, `X` and its look-alike `Y`:

- `(a)` a change request of each state, `Draft`, `Open`, `Merged`, `Closed`, held in `X`.
- `(b)` an issue held in `X`.
- `(c)` a number held as an issue in `X` and as a change request in `Y` (and the other way round): the asked one only.
- `(w)` a number held in `X` only as the other kind: `OnIssue(n)` where `n` is a change request, `OnChangeRequest(n)`
  where `n` is an issue. Passes "the number is there" and reaches the kind check.
- `(m)` a number held in `Y` only, asked in `X`. Passes "some repository holds it" and reaches the repository check.
- `(n)` a number held nowhere.
- `(g)` GitHub only: an issue answer of another number (a transfer). Passes the 2xx and `pull_request` checks and
  reaches the number check.

Texts (each holds the run's mark, a drawn word, for the span checks):

- `(t1)` one plain line; `(t2)` Markdown over lines, a code fence, a table, a `#123` and an `@word`;
  `(t3)` non-ASCII: astral emoji, combining marks, right-to-left text; `(t4)` leading and trailing white space, CRLF and
  a lone CR; `(t5)` a long text, 10 000 to 20 000 code points.
- Blank, for `Comment.Text`'s check: `(k1)` the empty text; `(k2)` spaces, tabs and newlines only; `(k3)` other white
  space only (NBSP, U+2028, U+3000). And `(k4)` white space around one visible character, which passes.

Troubles: `(u)` `HostUnavailable`, `(r)` `HostRefused`, `(y)` `Unclear({ applies: true })`,
`(z)` `Unclear({ applies: false })`.

GitHub's client failures, at each step (check, post): `(e1)` `RateLimited` primary and secondary; `(e2)` 429 and 403
with each rate text; `(e3)` 403 plain, 404, 410, 422; `(e4)` 500, 502, 503; `(e5)` `Unavailable` with
`mayHaveApplied` true and false; `(e6)` `Undecodable` input; `(e7)` `Undecodable` answer; `(e8)` a 201 with no `id`,
a 0 id, and an `http:` link.

## Laws

All tests run in memory on every pull request, with `@effect/vitest` property runs (100, the package's `SEED`) unless
said. Law ids are new letters, since `/github` already uses H1 to H9 and 2680's suite uses H1 to H10 (Findings).

| Id     | Kind                         | What holds                                                                                                                                                                                                                                                                                                                                                                                                                               | Inputs                                                                                               | Plant (product code wrong, law red)                                                                                                                |
| ------ | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| W1     | test, `/test` suite          | A comment on each target of `(a)`, `(b)`, `(c)` answers a `Comment`; the host then holds one more comment, on that target only, with the very text; two comments give two ids                                                                                                                                                                                                                                                            | `(a)` to `(c)` × `(t1)` to `(t5)`                                                                    | trim the text in `/github`'s payload `(t4)`; post on `Y`'s target `(c)`; give every comment id 1                                                   |
| W2     | test, `/test` suite          | The same target and text twice posts twice: two held comments, two ids. A comment is never deduplicated                                                                                                                                                                                                                                                                                                                                  | `(b)` × `(t1)`                                                                                       | `/memory` keeps one comment per target and text                                                                                                    |
| W3     | test, `/test` suite          | A target not held as its kind in its repository fails `HostRefused` and posts nothing anywhere                                                                                                                                                                                                                                                                                                                                           | `(w)`, `(m)`, `(n)`, under no trouble and under `(y)`                                                | `/github` skips the check (`(w)` red); `/memory` looks a number up in every repository (`(m)` red); `Unclear` hides the rule's failure (`(y)` red) |
| W4     | test, `/test` suite          | `(u)` and `(r)` fail the comment with that error and post nothing; after the trouble is cleared, the same ask posts                                                                                                                                                                                                                                                                                                                      | `(a)`, `(b)` × `(u)`, `(r)`                                                                          | `/memory` posts before it checks the trouble                                                                                                       |
| W5     | test, `/test` suite          | `(y)` and `(z)` fail `WriteMayHaveApplied`; read back, the host holds the comment exactly when it applied                                                                                                                                                                                                                                                                                                                                | `(a)`, `(b)` × `(y)`, `(z)`                                                                          | map `Unclear` to `HostUnavailable`; keep the comment on `(z)`                                                                                      |
| W6     | test, `/test` suite          | Each comment ends one span `codehost.comment` with the repository, the target's kind and number, the text's length, and the comment's id and link only on success; no span name, attribute or event holds the text                                                                                                                                                                                                                       | every class above, every trouble                                                                     | annotate the text; annotate the id before the answer                                                                                               |
| G4     | test, core                   | `writer.write(Write.comment(...))` hands a stand-in `Comments` the very target and text once, gives its answer or failure unchanged, never retries, and writes `answered(a)` on the span only on success                                                                                                                                                                                                                                 | `(a)`, `(b)`; stand-in answers a comment, `HostUnavailable`, `WriteMayHaveApplied`, `HostUnreadable` | wrap the call in `Effect.retry`; tap `answered` before the answer                                                                                  |
| G3     | test, core (2680's, rewired) | As 2680 states it, with the stand-in given as a `Commits` service                                                                                                                                                                                                                                                                                                                                                                        | 2680's                                                                                               | 2680's                                                                                                                                             |
| T6     | type                         | `Write.comment` is `Write<Comment, HostUnreadable, Comments>`; `writer.write` of it is `Effect<Comment, HostUnreadable \| WriteError, Comments>`; a program that commits, provided a layer of only `Writer \| Comments`, still needs `Commits` (`@ts-expect-error` on running it); the root's `Write` has no `Comments`, `Commits` or `run` value; a plain string is no `Text`, a `ChangeNumber` no `IssueNumber`, a bare id no `Target` | none: types                                                                                          | export `Comments` as a value; give `Write.commit` `R = never`; brand `IssueNumber` as `ChangeNumber`                                               |
| T4, T5 | type (2680's, updated)       | `Writer["Service"]` is exactly `write: <A, E, R>(...)`; `writer` is a `Writer["Service"]`; the memory layer is `Layer<CodeHost \| Writer \| Commits \| Comments \| MemoryHost>`; the rest of T5 as 2680 has it, with `R`                                                                                                                                                                                                                 | none: types                                                                                          | leave `Comments` out of the memory layer                                                                                                           |
| V8     | test, values                 | `Comment.Text` refuses `(k1)` to `(k3)` and keeps `(k4)` and `(t1)` to `(t5)` byte for byte through JSON; `IssueNumber` and `CommentId` take only whole numbers above 0; `Link` only `https://`; `Target` decodes by `_tag`; `Comment`, `IssueId` round trip and are equal by fields                                                                                                                                                     | `(k1)` to `(k4)`, `(t1)` to `(t5)`, drawn numbers with 0, negatives, fractions                       | `Text` as `Schema.NonEmptyString` (`(k2)`, `(k3)` red); `Text` trims (`(k4)` red)                                                                  |
| E1     | test, values                 | Each of `HostUnavailable`, `HostRefused`, `HostUnreadable`, `WriteMayHaveApplied` takes a hidden cause or none; JSON writes `cause: "<redacted>"` or no key; a raw `Error` as cause does not decode                                                                                                                                                                                                                                      | drawn causes holding the mark                                                                        | `cause: Schema.optional(Schema.Defect())` (mark in JSON, red)                                                                                      |
| M4     | test, `/memory`              | `file` and `comment` leave the host they were given as it was; `file` of a held id fails `BadHost` `held`; a comment id is never one already held; the controls work for `"comment"` as for `"commit"`                                                                                                                                                                                                                                   | `(a)` to `(n)` seeds                                                                                 | change `comments` in place; give ids from `made`                                                                                                   |
| M2     | scenario, `/memory`          | The tally names every law of all three suites (C, H, W) on `/memory`                                                                                                                                                                                                                                                                                                                                                                     | the suites' own tally; no input says which laws ran                                                  | leave the `comments` suite call out                                                                                                                |
| J1     | test, `/github`              | A comment sends one check (`GET .../pulls/{n}` for a change request, `GET .../issues/{n}` for an issue) and then one `POST /repos/{owner}/{repo}/issues/{n}/comments` whose payload is exactly `{ body: text }`, owner and repo split as the reads split them; the answer's `id` and `html_url` are the `Comment`                                                                                                                        | `(a)`, `(b)` × `(t1)` to `(t5)`, paths with dots, dashes and nested parts                            | send `body: text.trim()` `(t4)`; check a change request with the issue route; split the path at the last `/`                                       |
| J2     | test, `/github`              | Each client failure at each step gives the error the table above says, and posts nothing unless it is `WriteMayHaveApplied`; `(g)` is `HostRefused` with no post                                                                                                                                                                                                                                                                         | `(e1)` to `(e8)` × check, post; `(g)`                                                                | map a post's `ServerError` to `HostUnavailable`; map a post's `Undecodable` answer to `HostUnreadable`; drop the number check `(g)`                |
| J3     | test, `/github`              | Every error `/github` makes from a client failure, on a read and on a comment, holds that very client error as its hidden cause (`Redacted.value`); its JSON has `cause: "<redacted>"`; no span's text or failure render holds GitHub's `message` mark                                                                                                                                                                                   | `(e1)` to `(e7)` with a drawn mark in GitHub's `message`                                             | drop the cause in `readError`; hold it as `Schema.Defect()`                                                                                        |
| J4     | scenario, `/github`          | The tally names every law of the read and comment suites on `/github`, and H1 still passes                                                                                                                                                                                                                                                                                                                                               | the tally                                                                                            | leave the `comments` suite call out                                                                                                                |
| H9     | type, `/github` (updated)    | The layer is `Layer<CodeHost \| Writer \| Comments, never, GitHub>`; the entry point still exports only `layer`; a comment over it fails with `HostUnreadable \| WriteError`                                                                                                                                                                                                                                                             | none: types                                                                                          | let `GitHubError` into the comment's error type                                                                                                    |
| K1, K2 | scenario, package (updated)  | K1: the dependencies are Source control, Configuration and Diagnostics, nothing else of the repo; K2: the root gives `Comment` and `Issue`, the very modules                                                                                                                                                                                                                                                                             | the manifest at head                                                                                 | drop `@kalfa/diagnostics` and import it anyway (the typecheck fails first); export a copy of `Comment`                                             |
| L      | lint                         | `pnpm lint` on every file, as for any change                                                                                                                                                                                                                                                                                                                                                                                             |                                                                                                      |                                                                                                                                                    |

No law reads the real GitHub: CI's test legs carry no token. The first real comment is 2668's, with a real grant.

## Files

| File                                                       | Change                                                                                                                                                                                                                                                                                     | Product lines expected |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------- |
| `kalfa/codehost/package.json`                              | `@kalfa/diagnostics` dependency (and the lockfile from `pnpm install`)                                                                                                                                                                                                                     | 1                      |
| `kalfa/codehost/src/Errors.ts`                             | `cause` on four errors                                                                                                                                                                                                                                                                     | 10                     |
| `kalfa/codehost/src/Issue.ts`                              | new: `IssueNumber`, `IssueId`                                                                                                                                                                                                                                                              | 25                     |
| `kalfa/codehost/src/Comment.ts`                            | new: `Text`, `CommentId`, `Link`, `OnChangeRequest`, `OnIssue`, `Target`, `Comment`                                                                                                                                                                                                        | 60                     |
| `kalfa/codehost/src/internal/write.ts`                     | new: `run`, `Commits`, `Comments`                                                                                                                                                                                                                                                          | 35                     |
| `kalfa/codehost/src/Write.ts`                              | `Write<A, E, R>`, `answered`, `[run]`, `comment`, `commit` rewired, type exports                                                                                                                                                                                                           | 45 changed             |
| `kalfa/codehost/src/CodeHost.ts`                           | `Writer` with `R`; `writer` a value with the `answered` tap                                                                                                                                                                                                                                | 12 changed             |
| `kalfa/codehost/src/index.ts`                              | `Comment`, `Issue`                                                                                                                                                                                                                                                                         | 14                     |
| `kalfa/codehost/src/MemoryHost.ts`                         | issues, comments, `file`, `comment`, the `Comments` and `Commits` services                                                                                                                                                                                                                 | 90                     |
| `kalfa/codehost/src/github/Routes.ts`                      | `PullNumber`, `GetIssue`, `PostComment`                                                                                                                                                                                                                                                    | 30                     |
| `kalfa/codehost/src/github/CodeHostGitHub.ts`              | causes, the check, the post, `writeError`, the layer                                                                                                                                                                                                                                       | 100                    |
| `kalfa/codehost/src/CodeHostTest.ts`                       | `CommentSubject`, `comments` suite W1 to W6, `COMMENT_LAWS`; `CommitSubject`'s layer type                                                                                                                                                                                                  | test                   |
| `kalfa/codehost/src/Comment.test-support.ts`               | new: the generators above, `countingComments`                                                                                                                                                                                                                                              | test                   |
| `kalfa/codehost/src/HostCommit.test-support.ts`            | `countingWrites` becomes a `Commits` service                                                                                                                                                                                                                                               | test                   |
| `kalfa/codehost/src/CodeHost.test.ts`                      | G3 rewired, G4                                                                                                                                                                                                                                                                             | test                   |
| `kalfa/codehost/src/CodeHost.types.test.ts`                | T4, T5 updated, T6                                                                                                                                                                                                                                                                         | test                   |
| `kalfa/codehost/src/Values.test.ts`                        | V8, E1                                                                                                                                                                                                                                                                                     | test                   |
| `kalfa/codehost/src/MemoryHost.test.ts`                    | M4, the `comments` suite call, M2's tally                                                                                                                                                                                                                                                  | test                   |
| `kalfa/codehost/src/Package.test.ts`                       | K1, K2                                                                                                                                                                                                                                                                                     | test                   |
| `kalfa/codehost/src/github/CodeHostGitHub.test-support.ts` | the comment subject over the fake, failure classes `(e1)` to `(e8)`, `(g)`                                                                                                                                                                                                                 | test                   |
| `kalfa/codehost/src/github/CodeHostGitHub.test.ts`         | the `comments` suite call, J1 to J4                                                                                                                                                                                                                                                        | test                   |
| `kalfa/codehost/src/github/CodeHostGitHub.types.test.ts`   | H9 updated                                                                                                                                                                                                                                                                                 | test                   |
| `kalfa/codehost/README.md`                                 | "Write: a comment"; "Recording a write" with `answered` and the recorder; the adapter's side with kind services; `/memory`'s issue and comment controls; the `comments` suite; "On GitHub": the comment route, the check, the table, and the causes (drop "The errors carry no cause yet") | prose                  |
| `kalfa/codehost/GLOSSARY.md`                               | "Comment" and "Issue" under a new "### Comments", and "Write" says "a host commit or a comment"                                                                                                                                                                                            | prose                  |
| `.kalfa/glossary/GLOSSARY-MAP.md`                          | the comment vs reply line                                                                                                                                                                                                                                                                  | prose                  |
| `kalfa/AGENTS.md`                                          | Code hosting imports Diagnostics too                                                                                                                                                                                                                                                       | prose                  |

### Glossary words

**Issue**:
A numbered item on a repository where people track work, that is not a change request. Some hosts number issues and
change requests in one list; these words never assume so.
_Avoid_: ticket (Tracker's), task, bug, GitHub issue

**Comment**:
Text a host account posts on a change request or an issue, which the host shows under it with its own id and link.
Posting the same text again posts a second comment.
_Avoid_: reply (Conversation's), message (Conversation's), note, post, remark

GLOSSARY-MAP, under the relations:

- **Comment vs reply:** a comment is Code hosting's: text posted on a change request or an issue, one write with no
  marker, which the app records. A reply is Conversation's: a message we post into a room or a thread, recorded on the
  Ledger before it is sent and known again by its reply id. How a reply reaches GitHub is
  https://github.com/kamp-us/tea-fabrika/issues/2182, parked.

## Size

Built on 2680's head once 2680 has rebased over main (it must: 1969 merged). Each slice lands whole, with its laws.

1. **The causes.** `Errors.ts`, the Diagnostics dependency, `readError` and `changeRequest` in `/github` fill causes;
   E1, J3 (reads half), K1, `kalfa/AGENTS.md`. Can start on main before 2680 rebases, at the cost of a small conflict
   in `Errors.ts`. About 1 agent hour.
2. **Write kinds as services.** `internal/write.ts`, `Write.ts`, `CodeHost.ts`, `MemoryHost.ts`'s layer, G3, T4, T5,
   the `CommitSubject` type; H1 to H10 stay green unchanged. About 1.5 agent hours.
3. **The comment, core and memory.** `Issue.ts`, `Comment.ts`, `Write.comment`, `/memory`'s issues and comments,
   `CodeHostTest`'s `comments` suite, V8, G4, T6, M4, M2, K2, glossary, map line, README core parts. About 3 agent
   hours.
4. **The comment on GitHub.** Routes, the check, the post, the comment subject over the fake, J1, J2, J3 (comment
   half), J4, H9, README "On GitHub". About 2.5 agent hours.

About 400 product lines and 1 200 test lines in all.

## What this plan cannot tell

- Whether GitHub refuses a white space only body as blank, and its exact length limit: read from no live call. The core
  is stricter than or equal to GitHub on blank, and leaves length to GitHub.
- Whether `@kalfa/github`'s redirect following re-sends a POST to a moved repository. The check catches a transferred
  issue only when its new number differs.
- A comment id past 2^53: JSON reads it as a rounded number. GitHub's ids are near 7.3 × 10^9 today.
- Whether `route` takes `Schema.Struct({})` under `pull_request`; the fallback is named above.

## Open questions

None for the owner. The calls at the top are the lead's to take or send back: the write kinds (75%), the check before
posting (75%), `HostUnreadable` as the comment's own failure (70%).

## Findings

- **Law ids clash.** `kalfa/codehost/src/github/CodeHostGitHub.test.ts` names its laws H1 to H9, and 2680's shared
  suite in `CodeHostTest.ts` names its host commit laws H1 to H10, so "H2" means two laws. This plan uses new letters.
  A rename is its own small change. https://github.com/kamp-us/tea-fabrika/pull/2680
- **The comment's access grant needs a read too.** The check reads the issue or the pull request before posting, so
  the grant 2662 and 2667 ask for "comment" must open GitHub's issue read (and pull request read, for a change
  request), not only the write. Not checked against GitHub's permission docs from this session.
  https://github.com/kamp-us/tea-fabrika/issues/2662, https://github.com/kamp-us/tea-fabrika/issues/2667
- **No read of comments.** After `WriteMayHaveApplied` on a comment, nothing in Code hosting can read back, and a retry
  may post twice. Conversation's reply id (2182) solves this for replies with a hidden marker; Code hosting's comment
  needs either a `Read.comments(target)` or the same marker idea, in its own ticket.
  https://github.com/kamp-us/tea-fabrika/issues/2182
- **2680 and the map say `Write.comment` on `CodeHost.Writer`;** this plan keeps that, and its `R` parameter changes
  2680's `Write<A, E>` to `Write<A, E, R>`. 2665's body should say it adds `Commits` to `/github`'s layer.
  https://github.com/kamp-us/tea-fabrika/issues/2665
- **1963's close note is a comment.** 1963 posts "the note beside" a closed change request; with this plan that is
  `Write.comment` on `OnChangeRequest`, and 1963's body could say so. https://github.com/kamp-us/tea-fabrika/issues/1963
