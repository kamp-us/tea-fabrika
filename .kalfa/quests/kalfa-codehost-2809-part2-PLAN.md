Plancheck-Version: 3

# Plan: @kalfa/codehost, `HostUnreadable` in a host commit's failures (ticket 2809, part 2)

This is the kalfa packages (`kalfa/`), today's tooling: not today's frozen app and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2809. Parts 1 and 3 landed in
https://github.com/kamp-us/tea-fabrika/pull/2823 (plan: `.kalfa/quests/kalfa-codehost-2809-PLAN.md`). This pull request
takes part 2, the last one, so it says `Closes #2809`. The core is free now, so it changes the core (`internal/write.ts`,
`MemoryHost.ts`, the `/test` laws, the README) and `src/github/`. Nothing outside `kalfa/codehost/` but one line of the
root `.oxlintrc.json` (see Size).

```ts
// The whole idea, a sketch.
// internal/write.ts: a commit gets HostUnreadable as its own failure, the way a comment already has it.
readonly commit: { ask: HostCommit.HostCommit; answer: CommitId; failure: HostCommit.Failure | HostUnreadable };
// HostCommit.Failure stays the rule's six. WriteError stays three.
// github/Commit.ts: every failure before the ref write maps the way a read's does, so an unreadable answer is HostUnreadable.
const beforeRef = readError; // in fact: `beforeRef` goes, and each call site uses `readError` from Client.ts
// An answer about something else (another commit, another ref, a cut folder) is HostUnreadable too, not HostUnavailable.
// The ref write itself is unchanged: an answer it cannot read there is still WriteMayHaveApplied.
// /test, /memory: Trouble gains HostUnreadable, so every host can be made to give it, and H8 and W4 hold it on every host.
```

## Doubts, read first

None under 80% but the file split for the line cap (Calls taken, 65%). The lead may take the other way named there; no
law depends on it.

## What changes, in one paragraph

A commit's failure type gains `HostUnreadable`, in `Kinds.commit.failure`, beside the rule's own failures. On GitHub,
every client failure before the ref write maps through `readError`, the mapping reads already use, so an answer the
client cannot decode is `HostUnreadable`; the adapter's own checks of an answer (another commit, another ref, a folder
GitHub cut, a ref outside the asked first part, a branch name git refuses) give `HostUnreadable` too. The ref write's
mapping does not change. The memory host and the `/test` suites learn the new failure: `Trouble` gains `HostUnreadable`
for both kinds of write, so H8 (commits) and W4 (comments) make every host give it and check that nothing changed. On
GitHub the fakes give it as an unreadable answer at the last read before the write: the lease read for a commit, the
target check for a comment.

## Searched first

- The ticket (no comments), 2809's parts 1 and 3 plan, 2665's plan (its failure table, "An unreadable answer is
  `HostUnavailable`, 70%" and its Findings, which raised this part), 2663's plan ("A comment adds one failure of its
  own, `HostUnreadable`, 70%", lines 143-147), pull requests 2823 and 2828 (frozen writes, `/memory` lint).
- `rg -il` over `.kalfa/decisions`, `.kalfa/glossary`, `.kalfa/patterns`, `.kalfa/runbooks` for "HostUnreadable",
  "unreadable", "WriteError", "cannot read": no decision or pattern. The words live in `kalfa/codehost/README.md` and
  the plans above. `kalfa/codehost/GLOSSARY.md` has no failure words.
- Code on main at ef66ef1: `Errors.ts`, `HostCommit.ts`, `internal/write.ts`, `Write.ts`, `MemoryHost.ts`,
  `CodeHostTest.ts`, `HostCommit.test-support.ts`, `Comment.test-support.ts`, `CodeHost.test.ts` (G3),
  `CodeHost.types.test.ts` (T4, T5), `github/Commit.ts`, `github/Client.ts`, `github/CodeHostGitHub.ts` (the comment's
  `check`), `github/GitData.test-support.ts`, `github/GitDataWorld.test-support.ts`, `github/Commit.test.ts` (GC0 to
  GC10), `github/CodeHostGitHub.test-support.ts` (the comment fake, `stepFailures`), `github/CodeHostGitHub.types.test.ts`
  (H9), the README's commit, memory, laws and GitHub sections, the root `.oxlintrc.json` caps.
- Consumers: `rg "HostCommit.Failure|CommitWriter|WriteError"` outside `kalfa/codehost` finds no user of a commit's
  failure type (`kalfa/transport`'s `WriteError` is its own). So the widened type breaks no caller outside this package.
- Installed versions (`pnpm-lock.yaml`): `effect` 4.1.3 (patched), `@effect/vitest` 4.1.3.

## How others do it

- **gRPC status codes** (`grpc/grpc` `doc/statuscodes.md`, read this session): `UNAVAILABLE` is "most likely a transient
  condition, which can be corrected by retrying with a backoff". A response the client cannot parse is not that: the
  library's own row "Error parsing response proto" gives `INTERNAL`, "some invariants expected by the underlying system
  have been broken". So a broken answer and a host that is down are two codes, and only the second says "retry".
- **Effect 4.1.3** (`effect/src/http/HttpClientError.ts:324,411`): a response error is `StatusCodeError | DecodeError |
  EmptyBodyError`; a body that does not decode is its own reason, apart from the transport's. `@kalfa/github` keeps the
  same split (`Undecodable { side: "answer" }` beside `Unavailable` and `ServerError`).
- **This package already does it** for every other operation: a read (`readError`, `Client.ts:59-76`), a grant
  (`GrantError` holds `HostUnreadable`) and a comment (`Kinds.comment.failure: HostUnreadable`, 2663's call: "Calling
  that `HostUnavailable` would say 'retry may help' for a broken answer"). The commit is the one place that says
  `HostUnavailable` for it, and only because its type had no room (`Commit.ts:74`, 2665's Calls). A stated principle
  covers every case it fits, so this is not a question for the owner.
- **Elm and Erlang/OTP** have no say: no process and no update loop here. Elm's `Http.Error` does keep `BadBody` apart
  from `NetworkError` and `Timeout`, the same split.

## The shape

### Core

```ts
// internal/write.ts
interface Kinds {
  readonly commit: {
    readonly ask: HostCommit.HostCommit;
    readonly answer: CommitId;
    readonly failure: HostCommit.Failure | HostUnreadable; // was HostCommit.Failure
  };
  readonly comment: {
    readonly ask: CommentAsk;
    readonly answer: Comment.Comment;
    readonly failure: HostUnreadable;
  };
}
// CommitWrite's doc gains the line CommentWrite has: "`HostUnreadable` means an answer of the host before the branch
// moved could not be read, or was about something else, and nothing changed."
```

Why here, and not in the two other places it could go:

- **Not in `HostCommit.Failure`.** That type is "every failure of a host commit of its own, in the order of the rule";
  `HostUnreadable` is no step of the rule, and the memory host's rule can never give it. T5 pins it stays six.
- **Not in `WriteError`.** That is "every failure any write shares", and `WriteError` means "one of these, and only
  `WriteMayHaveApplied` may have changed something". A write kind with no read before its one request could never give
  `HostUnreadable`, and its type would claim it could. The comment's precedent puts it in the kind. T5 pins `WriteError`
  stays three.

`HostCommit.ts`'s file doc, after "A failure in steps 1 to 4 changes nothing.", gains one sentence: "A host may also fail
`HostUnavailable`, `HostRefused` or `HostUnreadable`, each changing nothing, or `WriteMayHaveApplied`." `Errors.ts` does
not change: `HostUnreadable`'s doc ("an answer this package cannot read, or one that is not about what was asked")
already fits.

### Memory host

```ts
// MemoryHost.ts
export type Trouble = HostUnavailable | HostRefused | HostUnreadable | Unclear; // was without HostUnreadable

// step: a trouble that is down, says no, or answers what cannot be read fails first and changes nothing.
Match.valueTags(trouble, {
  HostUnavailable: kept,
  HostRefused: kept,
  HostUnreadable: kept,
  Unclear: ({ applies }) => /* as today */,
});
// Its type widens so `kept` takes it: the sketch is Step<A, E | HostUnreadable>; the build picks the spelling that
// type-checks. Each kind's Failure already holds HostUnreadable, so both writers take it.
```

It holds for `"comment"` as for `"commit"`, as the README says of `trouble` now. The memory host's rule still never gives
`HostUnreadable` on its own; only a trouble does.

### `/test`

```ts
// HostCommit.test-support.ts
export type Trouble =
  | Errors.HostUnavailable
  | Errors.HostRefused
  | Errors.HostUnreadable // new
  | { readonly _tag: "Unclear"; readonly applies: boolean };
// CommitWorld.troubles: ReadonlyArray<Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable>
troubles: [new Errors.HostUnavailable({}), new Errors.HostRefused({}), new Errors.HostUnreadable({})],

// Comment.test-support.ts: CommentWorld.troubles gets the same third member.

// CodeHostTest.ts
type Answer = Result.Result<CommitId, Write.Failure<"commit"> | Errors.WriteError>; // was HostCommit.Failure | …
```

H8, H10 and W4 already loop over `world.troubles`, so they reach the new trouble with no new loop. H8's and W4's titles
say "HostUnavailable, HostRefused and HostUnreadable".

### GitHub

```ts
// github/Client.ts: readError's doc widens: "Every failure of the client on a read, or on a post nothing can reach yet
// (a blob, a folder or a commit no ref points at), …". Its rule does not change.

// github/Commit.ts
// `beforeRef` and its comment at :60-79 go. Each of its six call sites (parentTree, folder, blob, writeFolders,
// postCommit, branchAt, inTheWay's Stream.mapError) uses `readError`. The two rules differ only at
// `Undecodable { side: "answer" }`: HostUnavailable before, HostUnreadable now.
// The adapter's own checks of an answer, each `new HostUnavailable({})` today, become `new HostUnreadable({})`:
//   parentTree  :101  an answer for another commit
//   folder      :111  an answer of another id, or `truncated`
//   branchAt    :276  an answer about another ref
//   inTheWay    :360  a ref outside the asked first part
//   inTheWay    :373  a ref name `Ref.BranchName` refuses
// refWrite's `again` widens to HostUnavailable | HostRefused | HostUnreadable: after a 422 nothing moved, so an
// unreadable read again is HostUnreadable, never WriteMayHaveApplied.
// Unchanged: `writeError` at the ref write (an unreadable answer there may have applied) and `pointsAt`.
export const commit = (ask: HostCommit.HostCommit)
  : Effect.Effect<CommitId, HostCommit.Failure | HostUnreadable | WriteError, GitHub.GitHub>;
```

These guards hold no cause: no client failure is under them, as the README says of the core's guards. An `Undecodable`
answer holds the `GitHubError` as its cause, as every mapped error does now.

A folder GitHub cut is `HostUnreadable`, not `HostUnavailable`: GitHub cuts a folder past its own size limit, so a
retry gets the same cut answer. A read of a cut list is already `HostUnreadable` (H3: "every answer GitHub cannot fully
describe").

### The fakes

- **Commit fake** (`GitData.test-support.ts`): `trouble` is `HostUnreadable` → the lease read answers 200 with a body
  that is no JSON (`raw(route, 200, "{ not json")`, already imported): `GET git/ref/heads/{branch}` for `OnBranch`,
  `GET git/matching-refs/…` for `NewBranch`. The ref writes then are never sent. Its field doc becomes "On the two ref
  writes, and for `HostUnreadable` on the read right before each, so an ask that fails its own rule fails with its own
  failure." Why that read: the trouble must reach an ask that passes every earlier step, and an unreadable answer at the
  write itself is `WriteMayHaveApplied` by the table.
- **Comment fake** (`respond` of the comment subject): `trouble` is `HostUnreadable` → `GET …/pulls/{n}` and `GET
  …/issues/{n}`, the target check, answer 200 with a body that is no JSON; the post is never sent. The post's
  `Match.valueTags` gets a `HostUnreadable` arm only for exhaustiveness.

## One value traced: H8 on GitHub, world (a), trouble `HostUnreadable`

1. Seed: `Ab<r>/<r>` holds `c0` and its child `c1`; branch `x` is at `c1`. The fake's `trouble` is
   `Some(HostUnreadable)`.
2. The ask: `OnBranch { x, parent: c1 }`, changes `{ «w»doc.md → main bytes }` (`world.asks.a`). The writer hands it to
   `Commit.commit` once, inside the `codehost.commit` span.
3. `GET git/commits/c1` answers `c1` and its tree; the root folder is read; `CommitEdit.check` passes; the blob, the
   root folder and commit `N` are posted. Nothing points at `N`.
4. `GET git/ref/heads/x`: the fake answers `200 "{ not json"`. `@kalfa/github` fails
   `GitHubError { operation: "GET /repos/{owner}/{repo}/git/ref/{ref}", reason: Undecodable { side: "answer" } }`.
5. `branchAt` maps it with `readError`: `HostUnreadable { cause: Redacted(that GitHubError) }`. Today's `beforeRef` gives
   `HostUnavailable` here, so H8 is red on main.
6. No PATCH is sent. The writer fails `HostUnreadable`; the span ends with no `vcs.ref.head.revision` (H10).
7. H8 reads the branches: `x` still at `c1`. `trouble(none)`, the same ask again: a commit `N'`, `x` at `N'`.

On the memory host the same law takes one step: `step` finds the trouble, fails `HostUnreadable` before the rule, and
keeps the host as it was.

## Generators

Every class extends a drawn world that exists; letters are kept.

- **(t) commit troubles** (`HostCommit.test-support.ts`, `reachedCommits`): reached when `world.troubles` holds
  `HostUnavailable`, `HostRefused` and `HostUnreadable`. `COMMIT_REACHED` keeps its text.
- **(f) comment troubles** (`Comment.test-support.ts`, new class in `reachedComments`): reached when `world.troubles`
  holds the same three. `COMMENT_REACHED` gains `f`, in the order the function lists it. Today no class guards this list.
- **(c2) each client failure at each step** (`GitDataWorld.test-support.ts:212-224`): the line `const before =
  failure.check === "HostUnreadable" ? "HostUnavailable" : failure.check` becomes `const before = failure.check`. The
  three `(e7) Undecodable answer` failures at each read and object step now expect `HostUnreadable`; at the two ref
  writes they still expect `WriteMayHaveApplied` (`failure.post`). Count unchanged.
- **(c3) the race** gains two cases, one per ask: a person pushes a child of the parent right before the PATCH (or makes
  the asked branch right before the POST), and the read again after GitHub's 422 answers `200 "{ not json"`. Expected
  `HostUnreadable`, the person's ref kept, no other ref moved. Reached when the races' tags include `HostUnreadable` too
  (the list at `:472`).
- **(c4) answers refused on this side**: every `expected: "HostUnavailable"` becomes `"HostUnreadable"`, and the type at
  `:69` becomes `"HostUnreadable" | "WriteMayHaveApplied"`. Same nine cases.

`GIT_DATA_REACHED` keeps its text.

## Laws

| Law                                                                                                                                                                                                                                                                                                       | Kind                                      | Inputs                                                              | Plant (the wrong rule that turns it red)                                                                                                                                                                                                                  | File                                                                                      |
| --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| T5 (changed) `Write.Failure<"commit">` is exactly `HostCommit.Failure \| HostUnreadable`; the commit writer's `write` gives `HostCommit.Failure \| HostUnreadable \| WriteError`; `HostCommit.Failure` is still the six; `WriteError` is still three                                                      | type                                      | none: types                                                         | leave `HostUnreadable` out of `Kinds.commit.failure` (the two commit lines fail); put it in `WriteError` (the three-class line fails); put it in `HostCommit.Failure` (the six line fails)                                                                | src/CodeHost.types.test.ts                                                                |
| T4 (changed) `CommitWriter["Service"]`'s `write` gives `HostCommit.Failure \| HostUnreadable \| WriteError`; T8's composed commit line the same                                                                                                                                                           | type                                      | none: types                                                         | as T5's first plant                                                                                                                                                                                                                                       | src/CodeHost.types.test.ts                                                                |
| H9 type (changed, `/github`) a commit over the layer fails with `HostCommit.Failure \| HostUnreadable \| WriteError`                                                                                                                                                                                      | type                                      | none: types                                                         | type `Commit.commit` without `HostUnreadable` and let `writerOf` infer it narrower                                                                                                                                                                        | src/github/CodeHostGitHub.types.test.ts                                                   |
| G3 (changed) the core passes a stand-in's `HostUnreadable` through unchanged, the very value, once                                                                                                                                                                                                        | test                                      | Effect Arbitrary: `commitScene`, as today; one more stand-in answer | the writer maps `HostUnreadable` to `HostUnavailable`                                                                                                                                                                                                     | src/CodeHost.test.ts                                                                      |
| H8 (changed) each of `HostUnavailable`, `HostRefused` and `HostUnreadable` set on commit writes fails the write with that error and moves nothing, and after none the same ask makes its commit                                                                                                           | test, `/test` suite, on memory and GitHub | `commitScene` (t), as today                                         | `/memory`'s `step` maps the `HostUnreadable` trouble to `HostUnavailable`, or runs the rule first (t); on GitHub, keep `beforeRef`'s `Undecodable` answer → `HostUnavailable` (t, red on main today)                                                      | src/CodeHostTest.ts (run by src/MemoryHost.test.ts and src/github/Commit.test.ts)         |
| H10 (unchanged text) the span ends once, with no new commit, under each trouble, `HostUnreadable` included                                                                                                                                                                                                | test, `/test` suite                       | `commitScene` (t)                                                   | annotate the new commit before the lease read, so the `HostUnreadable` case carries one (t)                                                                                                                                                               | src/CodeHostTest.ts                                                                       |
| W4 (changed) each of `HostUnavailable`, `HostRefused` and `HostUnreadable` set on comment writes fails a comment on (a) and (b) with that error and posts nothing, and after none it posts                                                                                                                | test, `/test` suite, on memory and GitHub | `commentScene` (f)                                                  | `/memory` posts before it checks the trouble, or maps `HostUnreadable` to `HostRefused` (f); on GitHub, the comment's `check` maps with `writeError` in place of `readError` (f, `WriteMayHaveApplied`)                                                   | src/CodeHostTest.ts (run by src/MemoryHost.test.ts and src/github/CodeHostGitHub.test.ts) |
| GC5 (changed) each client failure at each read and object step gives the table's error, now `HostUnreadable` for an `Undecodable` answer, never `WriteMayHaveApplied` there, and the error holds that very failure as its cause, `HostUnreadable` included                                                | test                                      | `gitDataScene` (c2), 25 runs                                        | keep `beforeRef`'s `HostUnavailable` for an `Undecodable` answer (c2); use `writeError` at the blob post (c2, `WriteMayHaveApplied`); drop the cause from `readError`'s `HostUnreadable` (add `"HostUnreadable"` to the cause check's tag list at `:365`) | src/github/Commit.test.ts                                                                 |
| GC4 (changed) the race, plus: an unreadable read again after a 422 gives `HostUnreadable`, keeps the person's ref and moves no other                                                                                                                                                                      | test                                      | `gitDataScene` (c3), 100 runs                                       | `refWrite` maps a failed read again to `WriteMayHaveApplied`; `branchAt` or `inTheWay` maps an unreadable answer to `HostUnavailable` (c3)                                                                                                                | src/github/Commit.test.ts                                                                 |
| GC6 (changed) every answer refused on this side (a mode git does not write, a cut folder, a name with a `/`, a sha256 id, another commit, another branch, a ref outside the first part) gives `HostUnreadable` and sends no ref write; a ref write answered at another commit stays `WriteMayHaveApplied` | test                                      | `gitDataScene` (c4), 100 runs                                       | keep `new HostUnavailable({})` in `parentTree`, `folder`, `branchAt` or `inTheWay` (each its own c4 case red); map `pointsAt` to `HostUnreadable` (the two ref cases red)                                                                                 | src/github/Commit.test.ts                                                                 |

Lint, type or test: the failure type is a type law, the behavior over drawn worlds is tests. No shape rule is new. GC6's
"no ref write" check is guarded today by `each.expected === "HostUnavailable"`; it becomes `"HostUnreadable"`.

## Files

| File                                                     | Owner | Product lines expected | Change                                                                                                              |
| -------------------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------- |
| kalfa/codehost/src/internal/write.ts                     | build | 3                      | `Kinds.commit.failure`; `CommitWrite`'s doc line                                                                    |
| kalfa/codehost/src/HostCommit.ts                         | build | 1 (doc)                | the host's own failures, one sentence                                                                               |
| kalfa/codehost/src/MemoryHost.ts                         | build | 4                      | `Trouble`, its doc, `step`'s arm and type                                                                           |
| kalfa/codehost/src/github/Commit.ts                      | build | about -15              | `beforeRef` goes, `readError` in its place, five guards, `refWrite`'s `again`, `commit`'s type, file doc line 18-19 |
| kalfa/codehost/src/github/Client.ts                      | build | 2 (doc)                | `readError`'s doc covers posts nothing can reach                                                                    |
| kalfa/codehost/README.md                                 | build | docs, about 10         | below                                                                                                               |
| kalfa/codehost/src/CodeHostTest.ts                       | tests | 0 net                  | `Answer`, H8 and W4 titles and plant comments; capped, may not grow                                                 |
| kalfa/codehost/src/HostCommit.test-support.ts            | tests | about 3                | `Trouble`, `troubles`, (t)                                                                                          |
| kalfa/codehost/src/Comment.test-support.ts               | tests | about 4                | `troubles`, class (f), `COMMENT_REACHED`                                                                            |
| kalfa/codehost/src/CodeHost.test.ts                      | tests | about 3                | G3's `HostUnreadable` case                                                                                          |
| kalfa/codehost/src/CodeHost.types.test.ts                | tests | about 4                | T4, T5, T8 lines                                                                                                    |
| kalfa/codehost/src/github/CodeHostGitHub.types.test.ts   | tests | 1                      | H9's commit line                                                                                                    |
| kalfa/codehost/src/github/GitData.test-support.ts        | tests | about 10               | `HostUnreadable` trouble at the lease reads                                                                         |
| kalfa/codehost/src/github/GitDataWorld.test-support.ts   | tests | about 30               | (c2) line, (c3) two races, (c4) expected and type                                                                   |
| kalfa/codehost/src/github/Commit.test.ts                 | tests | about 4                | GC4 to GC6 titles, plants, GC5's tag list, GC6's guard                                                              |
| kalfa/codehost/src/github/CodeHostGitHub.test-support.ts | tests | about -140             | the comment subject moves out (below); capped at 1,158                                                              |
| kalfa/codehost/src/github/CommentSubject.test-support.ts | tests | about 150, new         | the comment subject, with the `HostUnreadable` trouble                                                              |
| kalfa/codehost/src/github/CodeHostGitHub.test.ts         | tests | about 2                | imports `commentSubject` from the new file                                                                          |
| .oxlintrc.json                                           | tests | 1                      | lower or delete `CodeHostGitHub.test-support.ts`'s cap to its new size                                              |
| kalfa/codehost/GLOSSARY.md, Errors.ts, `kalfa/github/*`  | none  | 0                      | no change                                                                                                           |

README, in order:

- `## Write: a host commit`: the code block's last comment line gains `HostUnreadable`; the "Failures every write
  shares" bullet gains "and one of a commit's own, `HostUnreadable`: an answer of the host before the branch moved
  could not be read, and nothing changed", as the comment's bullet says it.
- `## An adapter's side` (line 271): `/* Effect<CommitId, HostCommit.Failure | HostUnreadable | WriteError> */`.
- `## The memory host`: `trouble` lists `HostUnreadable` beside `HostUnavailable` and `HostRefused`.
- `## On GitHub`, the commit table: the row "a read or an object post | `ServerError`, `Unavailable`, `Undecodable`
  answer, or an answer this side refuses | `HostUnavailable`" splits into `ServerError`, `Unavailable` →
  `HostUnavailable`, and `Undecodable` answer, or an answer this side refuses → `HostUnreadable`. One row: "ref write,
  read again after a 422 | an answer it cannot read | `HostUnreadable`".
- The paragraph under it: "An answer it cannot read before the ref write is `HostUnavailable`, since a commit's
  failures hold no `HostUnreadable`" becomes "An answer it cannot read before the ref write, or one about something
  else, is `HostUnreadable`: nothing moved, and a retry gets the same answer."

Every file stays at or under its cap. `CodeHostTest.ts` is capped at exactly 1,416 (`.oxlintrc.json:92`) and its
changes are words on lines that exist. `CodeHostGitHub.test-support.ts` is capped at exactly 1,158 (`:93-96`) and the
comment fake's new arms add lines, hence the move.

### The move

`github/CommentSubject.test-support.ts` takes the comment subject whole from `CodeHostGitHub.test-support.ts` (the block
"The comment subject: a fake GitHub over a cell of change requests, issues and comments", about lines 770-885):
`Commented`, `Commenting`, `Response`, `respond`, `fromComments`, `commentSubject`, and `Posted` and `FIRST_COMMENT` if
nothing else uses them. It imports what it needs from `CodeHostGitHub.test-support.ts` (`OnePull`, `OneIssue`,
`PostAComment`, `raw`, `pullAsIssue`, `toPull`, `asked`, `POLL`, `NEVER_WAIT`, adding `export` to those that are
private). `OneIssue`, `PostAComment`, `pullAsIssue`, `anyTarget`, `linkOf`, `stepFailures`, `wrongChecks` stay: other
files use them. No cycle: the new file imports the old, never the other way. Then the old file's cap entry drops to its
new size, or goes if it is under 1,000.

## Size

About 0 net product lines (Commit.ts shrinks, the core grows by about 8), about 10 README lines, about 60 test lines
changed and about 150 moved, in 19 files. About 2 agent hours.

1. **The comment subject's move.** No behavior change; every law green before and after. Lands whole.
2. **The core, memory and GitHub together.** Everything else. It cannot split further: the shared `Trouble` gains a
   member, so both GitHub fakes need their new arm to type-check, and GitHub's H8 then stays red until `Commit.ts`
   maps with `readError`.

One pull request; the two are its commits in order. The laws-and-build step writes the laws first (red), then the build.

## New names

None for the glossary. `HostUnreadable` is the core's word already, and the README's.

## Calls taken

- **`HostUnreadable` goes in the commit's kind, not in `HostCommit.Failure` or `WriteError`, 85%.** The comment's
  precedent (2663) and the two type docs; reasons under "Core". T5 pins all three.
- **Before the ref write, a commit maps client failures as a read does (`readError`), 85%.** The object posts are
  writes on the wire, but nothing anyone can reach changes, which is what `readError`'s errors promise. One mapping, not
  two that differ in one arm.
- **The adapter's own answer checks give `HostUnreadable`, a cut folder included, 80%.** `HostUnreadable`'s doc names
  "one that is not about what was asked". A cut folder repeats on retry, so "retry may help" is false. The comment's
  check gives `HostRefused` for a target of another number; that case means "this target is not there", a no, which
  none of the commit's checks mean.
- **The memory and test hosts can give it, for both kinds, 85%.** A test host that cannot give a failure the type
  names leaves a caller's branch for it untestable. `Trouble` is one type for both kinds, and the comment already has
  this failure, so W4 takes it too.
- **On GitHub the trouble is an unreadable lease read (commit) or target check (comment), 85%.** It must pass every
  earlier step and must not be at the write itself, where an unreadable answer may have applied.
- **The comment subject moves to its own file for the line cap, 65%.** The rule says a capped file never grows, and
  2563 and the cap list's own comment say split when touched. The other way: find about 7 lines inside
  `CodeHostGitHub.test-support.ts`. I did not take it: it would squeeze unrelated code for room, and the next change hits
  the same wall. If the lead prefers the squeeze, drop the new file and its import line; nothing else changes.

## Validation

`pnpm format`, `pnpm lint`, then by path: `nice -n 15 pnpm exec vitest run kalfa/codehost/src/github/Commit.test.ts
kalfa/codehost/src/MemoryHost.test.ts kalfa/codehost/src/CodeHost.test.ts
kalfa/codehost/src/github/CodeHostGitHub.test.ts`, then `nice -n 15 pnpm exec turbo run test typecheck
--filter=@kalfa/codehost`, then `--affected` and `pnpm check`, as `AGENTS.md` says. No real GitHub call: every law runs
on the fakes, and no try step changes.

## What this cannot tell us

- Whether GitHub ever sends an unreadable answer at these steps. The client's own laws cover what "unreadable" is; this
  only says what a commit then gives.
- Whether a cut folder is truly the same on retry for every repository: GitHub's limit is documented as a size, so I
  take it as fixed. If GitHub ever cut a folder for load, `HostUnreadable` would under-say "retry may help".
- Nothing here was run: the plan step writes no code.

## Open questions

None.

## Findings

- **A stale cap entry.** `.oxlintrc.json:97` caps `kalfa/codehost/src/github/CodeHostGitHub.test.ts` at 1,526, but the
  file is 974 lines on ef66ef1 (`wc -l`). The list's rule ("Delete an entry when its file is split") was missed when it
  shrank, so that file may grow past 1,000 unnoticed. Deleting the entry fixes it.
- **The comment's check gives `HostRefused` for an answer about another number.** `CodeHostGitHub.ts:104-120`: a pull
  or issue answer whose `number` is not the one asked fails `HostRefused({})`. By `HostUnreadable`'s doc ("one that is
  not about what was asked") that is `HostUnreadable`, as this plan makes the commit's same check. The README calls it
  "a guard of the core" and 2663 chose it on purpose ("a transfer GitHub followed"), so it may be right as a no; named
  here so the two stay told apart on purpose, not by chance.
