# The laws, and an adapter's side

`@kalfa/codehost/test` holds the laws every host adapter passes. It is for an adapter's author, not meant for outside
use, and will leave the published entry points before the first release. To test your own code, use
[the memory host](memory.md) as the fake.

## `@kalfa/codehost/test`

It loads `@effect/vitest`, an optional peer. Each suite takes a name, a subject that says how to build and change a
host, and `{ runs, timeout }`. The suites write to one tally: `lawsRun(name)` names every law that ran under that name.

| Suite | Subject | Laws | What it holds |
|---|---|---|---|
| `suite` | `Subject`: `{ host, change, fail }` | C1 to C7 (`LAWS`) | One change request and a list, the limit, filters, failures, a change and the span, on every class of change request. |
| `hostCommits` | `CommitSubject`: `{ host, branch, commit, point, trouble }` | H1 to H11 (`COMMIT_LAWS`) | Commits of every kind of edit, the lease on stale and new branches, each path git refuses, the earlier rule when an ask breaks two, host failures, an unclear write and its retry, the span, and a frozen writer. |
| `comments` | `CommentSubject`: `{ host, comments, trouble }` | W1 to W7 (`COMMENT_LAWS`) | Every kind of text on each target kind, the same text twice, refusals by kind and place, host failures, an unclear comment, the span, and a frozen writer. |
| `changeRequests` | `ChangeRequestSubject`: `{ host, branch, comments, trouble }` | `CHANGE_REQUEST_LAWS` | Opening, finding and closing change requests. |
| `accessGrants` | `GrantSubject`: `{ host, fail, secrets, revoked }` | N0 to N7 and N9 (`GRANT_LAWS`) | What the host gives, grants of one, several and every action, wider and narrower answers, the expiry, host failures, no secret in any span, log, error or text in any common encoding, the span, and one revoke of each refused answer with its very secret. |
| `reviewChecks` | `ReviewCheckSubject`: `{ host, addReview, dismissReview, setCheck, fail }` | RC1 to RC6 (`REVIEW_CHECK_LAWS`) | Review and check reads, through `CodeHost` only. |
| `postChecks` | `PostCheckSubject`: `{ host, stored, trouble }` | `POST_CHECK_LAWS` | Posting checks, against the raw check rows. |
| `issueReads` | `IssueSubject`: `{ host, change, fail }` | I1 to I8 (`ISSUE_LAWS`) | Every class of issue, each page's limit, order, repository and filter, the whole loop and a catch-up from every start, edits between pages, never `TooMany`, failures and the span. |
| `issueComments` | `IssueCommentSubject`: `{ host, change, fail }` | IC1 to IC7 (`ISSUE_COMMENT_LAWS`) | A host holding issues, change requests and comments on both (an `IssueCommentHeld`): each page's limit, order, repository and filter, never a change request's comment, the whole loop and a catch-up, comments posted or edited between pages, never `TooMany`, failures and the span. |
| `hostSettings` | `HostSettingsSubject`: `{ host, set, fail }` | `HOST_SETTINGS_LAWS` | Exact repository reads and replacement, failures and recovery, and a span with no answer in it. |
| `closingIssues` | `ClosingSubject`: `{ host, close, fail }` | CI1 to CI6 (`CLOSING_LAWS`) | The whole answer for every filter, an issue of another repository with the same number, edits between reads, both limits, host failures and the span. |
| `watches` | `WatchSubject` | `WATCH_LAWS` | A watch, for a runner that can give one and change the host on cue. |

`Seed`, `Held`, `Trouble`, `CommentSeed`, `HeldComment`, `IssueCommentHeld`, `GrantSeed`, `GrantTrouble`, `ClosingSeed` and the other
seeds are plain types of `/test`, so a runner needs no `/memory`.

## An adapter's side

An adapter is an entry point of this package, such as `/memory` and `/github`, since `writerOf`, which makes a writer,
lives in a file no entry point exports. A program can write only through the writers its context holds.

An adapter:

- fills `Read.Reads`, one typed function for each kind of read, and hands it to `CodeHost.make(reads, settings)`, which
  adds the span, the limit and the core's checks;
- gives one writer for each kind of write it offers, made by `writerOf(kind, adapterFunction)`, which adds the span and
  never retries; it runs git's `CommitEdit.check` on a commit's edit, so every host refuses the same paths;
- maps a host answer that came after the branch may have moved, such as a timeout on the ref step, to
  `WriteMayHaveApplied`;
- for grants, fills `AccessGrant.Give` and `Gives` and hands them to `AccessGrant.make`.

A host that does not offer a kind leaves its writer out. A new kind is one more entry of the kind table in the internal
write file, one more constructor of `Write` and one more writer service.

## How the two hosts pass them

The memory host runs every suite in this package's own tests. The GitHub host runs them over fakes, since no law reads
the real GitHub: CI's test runs carry no token.

- `Grants.test.ts` runs N0 to N7 and N9 on `grants` over a fake GitHub. P1 pins `grants.gives` to the test's own copy
  of the permission table, and P6 holds the revoke: sent with the very token, once, on a refusal and on each failure
  after the token step, never before it.
- `Commit.test.ts` runs H1 to H11 on `layer` over a fake Git Data API that holds blobs, folders, commits and refs per
  repository, gives a blob or folder one id per content as GitHub does, and refuses a `PATCH` that is not a
  fast-forward. GC1 to GC10 pin what a commit sends and how each step fails, a refused workflow file among them.
- `ContextMap.test.ts` holds F8, the law on what a write to the context's map can and cannot do.

## The owner's try against real GitHub

`CodeHostGitHub.try.integration.test.ts`, in the package's source, asks three grants and makes commits on a throwaway
branch with a GitHub App's key, then deletes the branch. It skips with no key set, and nothing in CI runs it. From the
source repository's root:

```sh
KALFA_TRY_APP_ID=<the App's id> \
KALFA_TRY_APP_KEY="$(cat <path to the App's PKCS#8 key file>)" \
KALFA_TRY_REPOSITORY=<owner>/<repository> \
  pnpm exec vitest run kalfa/codehost/src/github/CodeHostGitHub.try.integration.test.ts
```

It writes one JSON summary with Vitest's `annotate`: actions, outcomes, commit ids, branch and file names, the account
name and true or false. It never writes a token, a key or an expiry time.
