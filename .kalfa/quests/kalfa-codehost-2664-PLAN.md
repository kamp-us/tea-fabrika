Approved by the lead agent
Plancheck-Version: 3

# Plan: @kalfa/codehost, make a commit on a branch through the host (ticket 2664)

This is the kalfa packages (`kalfa/`), new work. It is not today's frozen version and not `next/`. The ticket is
https://github.com/kamp-us/tea-fabrika/issues/2664, part of the map https://github.com/kamp-us/tea-fabrika/issues/2659,
so the pull request says `Closes #2664`. One pull request, one slice. It touches the core, `/memory` and `/test` of
`kalfa/codehost`, and adds one export to `@kalfa/git/CommitEdit`. It never touches `/github` (ticket 1969's lane, then 2665) and never touches `@kalfa/git`'s process store.

```ts
// The whole idea, a sketch. A write is a value, as a read is. The host makes the commit and moves the branch,
// only if the branch is where the caller saw it.
import { CodeHost, HostCommit, Write } from "@kalfa/codehost";

const program = Effect.gen(function* () {
  const writer = yield* CodeHost.Writer;
  const ask = new HostCommit.HostCommit({
    repository, // RepositoryPath
    on: new HostCommit.OnBranch({ branch, parent: seen }), // the branch is at `seen` now
    changes: new Map([
      [readme, bytes],
      [old, "absent"],
    ]), // git's Edit: new bytes, or absent
    message: "Update the readme\n",
  });
  return yield* writer.write(Write.commit(ask)); // CommitId of the new commit
}); // Effect<CommitId, HostCommit.Failure | WriteError, CodeHost.Writer>
// A second write of the same ask fails RefMoved, and the branch keeps the first write's commit.
// NewBranch({ branch, parent }) makes a branch that does not exist yet, at the new commit.
```

## Doubts, read first

Three calls are under 80%. Each lean is taken, so the build can start; each stays here so the lead sees it.

- **Writes get their own service, `CodeHost.Writer`, beside `CodeHost`, 70%.** The ticket says "the write is on
  `CodeHost`". That cannot land beside ticket 1969 without a stub. `/github` (1969) calls `CodeHost.make(reads,
  values)`. If `CodeHost` gains a write, every adapter must give one. Then whichever of 1969 and this ticket lands
  second breaks `/github`: either 1969 must build GitHub's commit (that is 2665, which needs 1969's entry point
  first), or this pull request must edit `/github`, which the brief forbids. A second service keeps `CodeHost` and
  `make` exactly as they are, so 1969's rebase is only `package.json` and `src/index.ts`, as the brief expects. It
  also means a program that only reads (Reconciliation's `check`, the board) cannot write, by type. The other choice:
  `write` on `CodeHost`, `make(reads, writes, settings)`, and this ticket waits for 1969 and fills `/github`'s commit
  too (2664 and 2665 as one). Switching is about 30 lines in `CodeHost.ts`, `MemoryHost.ts` and the T laws; `Write`,
  `HostCommit`, the memory model and every H law stay as they are.
- **The commit's errors are Source control's own classes, 75%.** `NoSuchCommit`, `NotAFile`, `PathInTheWay`,
  `RefMoved` and `RefInTheWay` from `@kalfa/git/Repository`, and `NoChange` from `@kalfa/git/CommitEdit`. Each says
  exactly what the host commit means (an edit that changes nothing, a ref not where the caller said), and the brief
  says to use Source control's words and values. The other choice is six copies in `Errors.ts` with the same tags.
  The lease error is `RefMoved`, the one the ticket calls "a named lease error".
- **The edit rule is git's, exported once, 75%.** Which paths an edit may change (no folder, no link, nothing below a
  file) is `check` in `kalfa/git/src/internal/lookup.ts`, which both git adapters use. This plan exports it as
  `CommitEdit.check` (with its `At` and `Kind` types), so `/memory` here and `/github` in 2665 refuse the same paths
  git does. The other choice is a copy in Code hosting, about 40 lines that can drift.

## What changes, in one paragraph

Code hosting gets its first write. `Errors.ts` gains `WriteMayHaveApplied` and `WriteError` (`HostUnavailable |
HostRefused | WriteMayHaveApplied`), as https://github.com/kamp-us/tea-fabrika/issues/1963 sets for every write.
`HostCommit.ts` is the ask: a repository, the branch with where the caller saw it (`OnBranch` or `NewBranch`), git's
`Edit` and a message, as one Schema class. `Write.ts` is the write as a value, `Write<A, E>`, with one constructor,
`Write.commit`, and `Writes`, the typed functions an adapter fills, the same shape as `Read.ts`. `CodeHost.ts` gains
the service `Writer` with one call, `write`, and `writer(writes)`, which wraps an adapter's writes in one span each.
`/memory` holds repositories of commits and branches, makes the commit by git's edit rule, and gains controls to seed
commits, move a branch as a person would, and make a write fail or be unclear. `/test` gains a second suite,
`hostCommits`, with laws H1 to H10. Out of scope: GitHub (2665), comment (2663), open and close (1963), a read of a
branch or a file through `CodeHost` (no ticket asks; see "After WriteMayHaveApplied"), the ledger record (the app's,
2670), and a size limit on files.

## Searched first

- The ticket, the map https://github.com/kamp-us/tea-fabrika/issues/2659 ("Decisions so far", above all 2 and 4, and
  the lean "the app records; the packages do not"), https://github.com/kamp-us/tea-fabrika/issues/1963 (the write
  errors: "Only `WriteMayHaveApplied` means the write may have applied, so read back before a retry; every other error
  means nothing changed. A read can never fail with it."), 1969, 2663, 2665 and 2670. None has comments.
- Decisions 0017 (one protocol, every user a client), 1712 (usable alone), 1715 (an adapter is an entry point), 1746,
  1799 (no merge call: this write is a commit, never a merge), 2626.
- `rg -il "codehost|code host|lease|host commit|WriteMayHaveApplied"` over `.kalfa/decisions`, `.kalfa/glossary`,
  `.kalfa/patterns`, `.kalfa/runbooks`, `.kalfa/research`. `WriteMayHaveApplied` is in no file. The quest plans
  `kalfa-codehost-1950-PLAN.md` (the read shape this mirrors) and `kalfa-git-edit-PLAN.md` (the `Edit` rules this
  reuses).
- Code on main: `kalfa/codehost/src/*` (all of it), `kalfa/git/src/{CommitEdit,Repository,Ref,Tree,Commit,CommitId}.ts`,
  `kalfa/git/src/internal/lookup.ts`, `kalfa/git/src/MemoryRepository.ts` (`editTree`), `kalfa/github/README.md`
  (`ServerError.mayHaveApplied`), `kalfa/AGENTS.md`. Lint is plain oxlint now (#2639), so the import laws L2 and L3 of
  the 1950 plan no longer exist; the imports below are held by review and `Package.test.ts`.
- Installed versions: `effect` 4.1.3 (`Schema.ReadonlyMap`, `Schema.Uint8Array`, `Context.Service`, `Effect.fn`,
  `Effect.withSpan` all present), `@effect/vitest` from the catalog. GitHub's REST description
  `@octokit/openapi-types` 29.0.1 for the Git Data routes (read for the mapping only).

## How others do it

- **git itself.** `git push --force-with-lease=<ref>:<expect>` moves a ref only if it is at `<expect>`, and an empty
  `<expect>` means the ref must not exist (git-push(1)). `@kalfa/git`'s own `moveRef` is the same rule: `from:
  Option<CommitId>`, none for "must not exist", `RefMoved` otherwise. The host commit takes that rule whole.
- **GitHub's Git Data API** (`@octokit/openapi-types` 29.0.1): create blobs, `POST /git/trees` with `base_tree` (an
  entry with `sha: null` deletes its path), `POST /git/commits` with `parents`, then `PATCH /git/refs/{ref}` with
  `force: false` ("make sure the update is a fast-forward update"), or `POST /git/refs` for a new ref, which answers 422
  when it exists. Nothing reachable changes before the ref step, so only that step can leave a write unclear. The shape
  here maps one to one: `OnBranch` is the PATCH, `NewBranch` the POST. See Findings for the gap in `force: false`.
- **GitHub's GraphQL `createCommitOnBranch`** takes `expectedHeadOid` and file additions and deletions: the same ask
  as this one (branch, expected commit, edit, message). It cannot make a branch and `@kalfa/github` is REST only, so it
  is the model of the ask, not the route.
- **Effect and the industry.** Effect services are records of Effects; this package already chose a read as a value
  so `get` cannot be told a made-up type. A write as a value (`Write<A, E>`) keeps that one shape and gives the app
  one place to record every write (decision 4: the app wraps `Writer.write` once, and a new kind of write cannot be
  missed). Stripe's idempotent writes and "unknown outcome, read back" are where `WriteMayHaveApplied` comes from; the
  lease makes a retry of this write safe without a key (see the trace).
- **Elm and Erlang/OTP** have no say here: no process, no update loop.

## The shape

### Errors.ts (adds)

```ts
/** The host may have carried the write out before it failed: read back before a retry. A read never fails with it. */
export class WriteMayHaveApplied extends Schema.TaggedError<
  WriteMayHaveApplied,
  { readonly brand: unique symbol }
>()("WriteMayHaveApplied", {}) {}

/** Every failure any write shares. Only WriteMayHaveApplied means something may have changed. */
export type WriteError = HostUnavailable | HostRefused | WriteMayHaveApplied;
```

`HostRefused`'s doc says "the read or the write is not allowed". `ReadError` is unchanged (T2 still pins its four).

### HostCommit.ts (new)

```ts
import { CommitId } from "@kalfa/git/CommitId";
import type { NoChange } from "@kalfa/git/CommitEdit";
import * as Ref from "@kalfa/git/Ref";
import type { NoSuchCommit, NotAFile, PathInTheWay, RefInTheWay, RefMoved } from "@kalfa/git/Repository";
import { Path } from "@kalfa/git/Tree";

/** The branch is at `parent` now, and moves to the new commit. */
export class OnBranch extends Schema.TaggedClass<OnBranch, { readonly brand: unique symbol }>()("OnBranch", {
  branch: Ref.BranchName,
  parent: CommitId,
}) {}

/** The branch does not exist yet, and is made at the new commit, whose parent is `parent`. */
export class NewBranch extends Schema.TaggedClass<NewBranch, { readonly brand: unique symbol }>()("NewBranch", {
  branch: Ref.BranchName,
  parent: CommitId,
}) {}

export const Branch = Schema.Union([OnBranch, NewBranch]);

/** git's Edit as a Schema: each path, new bytes or "absent". Its Type is exactly `Repository.Edit` (T5). */
export const Changes = Schema.ReadonlyMap(Path, Schema.Union([Schema.Uint8Array, Schema.Literal("absent")]));

/** A commit message: not empty and no NUL, which git's commit format cannot hold. Kept byte for byte, never trimmed. */
export const Message = Schema.String.check(/* not empty */, /* no "\0" */);

/** A host commit to make: one commit on `on.parent` with the edit applied, and the branch moved to it. */
export class HostCommit extends Schema.Class<HostCommit, { readonly brand: unique symbol }>("@kalfa/codehost/HostCommit")({
  repository: RepositoryPath,
  on: Branch,
  changes: Changes,
  message: Message,
}) {}

/** Every failure of a host commit of its own. Each means nothing changed. */
export type Failure = NoSuchCommit | NotAFile | PathInTheWay | NoChange | RefMoved | RefInTheWay;
```

No author, committer or time: the host makes the commit as the host account that holds the grant, at its own clock
(on GitHub, `fabrikalfa[bot]`, which 2670 wants). Calls taken, below.

### The rule a host commit follows

Each adapter does exactly this, and the H laws pin it:

1. `on.parent` is not a commit of `repository`: `NoSuchCommit { id }`. A commit held only in another repository is not
   one.
2. `CommitEdit.check(changes, at)` over `on.parent`'s files: `NotAFile` (a folder, a link, or a path through a link,
   removal included), then `PathInTheWay`, each naming the first path by UTF-8 bytes, as git's `editTree` does.
3. The files after the edit are the parent's files with each change applied: a replaced file keeps its mode, a new
   file is `100644`, a folder left with no file goes, `"absent"` on a path that holds nothing is no change. The same
   files as the parent's: `NoChange`. An empty edit is `NoChange`.
4. The branch: for `OnBranch`, the branch must be at `parent`, else `RefMoved { ref: refs/heads/<branch> }` (it is at
   another commit, or it does not exist). For `NewBranch`, the branch must not exist, else `RefMoved`; a branch in the
   way (`a` exists and the ask makes `a/b`, or the other way) is `RefInTheWay { ref, other }`.
5. One new commit: one parent, `parent`; the files of step 3; the message byte for byte. The branch points at it, and
   the write answers its id.

Any failure in steps 1 to 4 changes no branch in any repository. `HostUnavailable` and `HostRefused` change nothing.
`WriteMayHaveApplied` means step 5 may or may not have happened.

### Write.ts (new), the same shape as Read.ts

```ts
export type Name = "commit";

/** What an adapter fills: one typed function for each kind of write. */
export interface Writes {
  readonly commit: (
    ask: HostCommit.HostCommit,
  ) => Effect.Effect<CommitId, HostCommit.Failure | WriteError>;
}

export class Write<out A, out E> {
  readonly #to: (writes: Writes) => Effect.Effect<A, E | WriteError>; // `#`: no hand-made object is a Write
  readonly name: Name;
  readonly attributes: Readonly<Record<string, string | number | boolean>>; // known before the answer; safe to record
  private constructor(
    name: Name,
    attributes: Write<A, E>["attributes"],
    to: (writes: Writes) => Effect.Effect<A, E | WriteError>,
  );
  to(writes: Writes): Effect.Effect<A, E | WriteError>;

  /** Makes a host commit. On success it annotates `vcs.ref.head.revision` with the new commit. */
  static commit(ask: HostCommit.HostCommit): Write<CommitId, HostCommit.Failure>;
}
```

`Write.commit`'s attributes: `kalfa.codehost.repository`, `vcs.ref.head.name` (the branch), `vcs.ref.base.revision`
(the parent), `kalfa.codehost.branch.new` (`true` for `NewBranch`) and `kalfa.codehost.changes` (how many paths). No
path, no message and no file bytes, ever.

### CodeHost.ts (adds; `CodeHost` and `make` unchanged)

```ts
/** The service that writes to a code host. */
export class Writer extends Context.Service<
  Writer,
  { readonly write: <A, E>(write: Write.Write<A, E>) => Effect.Effect<A, E | WriteError> }
>()("@kalfa/codehost/Writer") {}

/** Wraps an adapter's writes: one span `codehost.<name>` per write with the write's attributes. It never retries. */
export const writer = (writes: Write.Writes): Writer["Service"] => ({
  write: (write) =>
    write
      .to(writes)
      .pipe(Effect.withSpan(`codehost.${write.name}`, { attributes: write.attributes })),
});
```

The span is `codehost.commit`, so 2663's `codehost.comment` and 1963's "own span for each call" hold as written.

### MemoryHost.ts (adds)

```ts
/** A file as the memory host holds it: its mode and its bytes. */
export interface File { readonly mode: Tree.Mode; readonly bytes: Uint8Array }
/** A commit the memory host holds. */
export interface HeldCommit {
  readonly parents: ReadonlyArray<CommitId>;
  readonly message: string;
  readonly files: ReadonlyMap<Path, File>;
}
/** One repository: its commits and its branches. */
export interface Store {
  readonly commits: HashMap.HashMap<CommitId, HeldCommit>;
  readonly branches: HashMap.HashMap<Ref.BranchName, CommitId>;
}
/** A test-only failure of a write: the write is unclear, and it applies or not. Never on `CodeHost` or `Writer`. */
export class Unclear extends Data.TaggedClass("Unclear")<{ readonly applies: boolean }> {}
export type Trouble = HostUnavailable | HostRefused | Unclear;

export interface Host {
  readonly changeRequests: …;                                       // as now
  readonly failing: ReadonlyMap<Read.Name, ReadError>;              // as now
  readonly repositories: HashMap.HashMap<RepositoryPath, Store>;
  readonly troubles: ReadonlyMap<Write.Name, Trouble>;
  readonly made: number;                                            // how many commits this host made, for the next id
}

export const hold: (host: Host, repository: RepositoryPath, id: CommitId, commit: HeldCommit) => Result<Host, BadHost>;
//   "held" when the id is held in that repository; "not held" when a parent is not.
export const point: (host: Host, repository: RepositoryPath, branch: Ref.BranchName, to: Option<CommitId>) => Result<Host, BadHost>;
//   moves, makes or removes a branch as a person's push would, with no lease; "not held" when `to` is not held there.
export const trouble: (host: Host, name: Write.Name, trouble: Trouble) => Host;
export const clear: (host: Host, name: Write.Name) => Host;
export const commit: (host: Host, ask: HostCommit.HostCommit) => Result<readonly [Host, CommitId], HostCommit.Failure>;
//   the rule above as a pure function; the layer runs it inside `Ref.modify` and applies `troubles` around it.
```

`layer(host, settings)` becomes `Layer<CodeHost | Writer | MemoryHost>`. Its `writes.commit`:

- no trouble: run `commit`; a failure changes nothing; a success keeps the new host.
- `HostUnavailable` or `HostRefused`: fail with it; nothing changes.
- `Unclear { applies }`: run `commit`. If it fails with its own failure, give that failure (the host answered
  clearly before the ref step). If it succeeds, keep the new host only when `applies`, and fail
  `WriteMayHaveApplied` either way.

A trouble lasts until `clear`, as a failing read lasts until `answer`. A new commit's id is the 40-hex text of
`made + 1`, skipping any id the host already holds in any repository, so it is never a seeded one.

### CommitEdit.ts in @kalfa/git (adds, about 20 lines)

```ts
/** What a tree holds at one path, and the lookup each adapter gives. */
export type Kind = Lookup.Kind;
export type At = Lookup.At;
/** Checks an edit against a base tree the way `editTree` does: NotAFile, then PathInTheWay. For other packages' adapters. */
export const check: (
  changes: Repository.Edit,
  at: At,
) => Result.Result<void, Repository.NotAFile | Repository.PathInTheWay> = Lookup.check;
```

`internal/lookup.ts` is unchanged and stays internal; the doc of `check` there points to the export.

### /test: the second suite

```ts
export interface CommitSubject<R> {
  /** A new host whose repositories hold these commits and branches. */
  readonly host: (seed: Seed) => Layer.Layer<CodeHost.Writer | R>;
  /** Where a branch is now, read as a test reads the host, never through product code. */
  readonly branch: (repository: RepositoryPath, name: Ref.BranchName) => Effect.Effect<Option.Option<CommitId>, never, R>;
  /** A commit the host holds, with its parents, message and files (with modes), or none. */
  readonly commit: (repository: RepositoryPath, id: CommitId) => Effect.Effect<Option.Option<Held>, never, R>;
  /** A person moves, makes or removes a branch, with no lease. */
  readonly point: (repository: RepositoryPath, name: Ref.BranchName, to: Option.Option<CommitId>) => Effect.Effect<void, never, R>;
  /** The next commit writes fail with this trouble, or answer again with none. */
  readonly trouble: (trouble: Option.Option<Trouble>) => Effect.Effect<void, never, R>;
}

export const hostCommits = <R>(name: string, subject: CommitSubject<R>, options: SuiteOptions): void;
export const COMMIT_LAWS: ReadonlyArray<string>; // H1 to H10
```

`Seed`, `Held` and `Trouble` are plain test types in `/test` (`Trouble` here is `HostUnavailable | HostRefused |
{ _tag: "Unclear", applies }`), so 2665's runner can seed its GitHub stand-in without `/memory`. `suite`, `Subject`
and `LAWS` stay exactly as they are, so 1969's runner compiles unchanged. Both suites write to the one tally, so
`lawsRun("memory")` is C1 to C7 and H1 to H10.

## One value traced: a commit, then the same commit again

1. The seed: `kamp-us/tea-fabrika` holds `c0` (files `README.md` 100644, `run.sh` 100755) and `c1` (parent `c0`, plus
   `old.txt`), and branch `try/x` at `c1`. `kamp-us/fork` holds branch `try/x` at `c0`.
2. `Write.commit(new HostCommit({ repository: kamp-us/tea-fabrika, on: OnBranch{ try/x, parent: c1 }, changes:
   { README.md → "hi\n", old.txt → absent }, message: "Tidy\n" }))` gives a `Write<CommitId, Failure>` with
   attributes `{ repository, vcs.ref.head.name: "try/x", vcs.ref.base.revision: c1, kalfa.codehost.branch.new: false,
   kalfa.codehost.changes: 2 }`.
3. `writer.write(it)` opens span `codehost.commit` and calls `writes.commit(ask)` once.
4. `/memory`, inside `Ref.modify`: no trouble. Step 1: `c1` is held in this repository. Step 2: `check` passes (both
   paths are files at `c1`). Step 3: files `{ README.md 100644 "hi\n", run.sh 100755 }`, not `c1`'s. Step 4: `try/x` is
   at `c1`. Step 5: id `000…01` (`made` 0 plus 1, not held), held with parents `[c1]` and message `"Tidy\n"`; `try/x`
   points at it; `made` is 1.
5. `Write.commit` annotates `vcs.ref.head.revision: 000…01`; the span ends; the caller gets `000…01`.
6. The same ask again: steps 1 to 3 pass (`c1` still has those files), step 4 finds `try/x` at `000…01`, not `c1`:
   `RefMoved { ref: "refs/heads/try/x" }`. The host is unchanged; `try/x` keeps `000…01`; `kamp-us/fork`'s `try/x` is
   still at `c0`.

### After WriteMayHaveApplied

Say step 3 hit `Unclear { applies: true }`: the branch moved, the caller got `WriteMayHaveApplied`. A retry of the
same ask gives `RefMoved`, so the lease makes a retry harmless: it can never put two commits on the branch. The
caller that must know which happened reads the branch. No read of a branch exists on `CodeHost` yet, and adding one
would change `Reads`, which 1969 fills in parallel; job 1 (2670) records "may have applied" and stops, which needs no
read. So a branch read is left for its own ticket (Findings).

## What fact is lost if not recorded now

Code hosting still records nothing (the map's lean: the app records). What the app needs to record each write is
plain: `write.name`, `write.attributes`, and the result, a `CommitId` or an error whose `_tag` and fields are Schema
values. No content, path or message is in any of them. Nothing is lost by this pull request: 2670 writes the record.

## Generators

Laws use `it.effect.prop` from `@effect/vitest` with Effect's `Arbitrary`, seed `SEED`, as the C laws do. One
generator, `commitScene`, in the new `kalfa/codehost/src/HostCommit.test-support.ts`, draws a world: two repositories
(the second a fork-like path), a base commit `c0` with a regular file, an executable, a link, a folder with files, a
child `c1`, branches, and one ask per class. `reachedCommits(world)` reads each class off the drawn value, as
`reached` does for C, so a class dropped fails loudly.

- (a) `OnBranch` at the branch's own commit, replacing a held file with new bytes: a commit.
- (b) replacing the executable: the new file keeps `100755`.
- (c) a new file at a path not held, top level and in a new folder two deep: `100644`.
- (d) `"absent"` on a held file, and on the last file of a folder: the file goes, and the empty folder goes.
- (e) `"absent"` on a path that holds nothing beside one real change: a commit; alone: `NoChange`.
- (f) bytes that are empty, hold a NUL, or are not UTF-8: kept exactly.
- (g) messages with wide characters, inner line breaks, a trailing newline and a leading space: kept byte for byte.
- (h) paths with a space, a leading `-` and wide characters.
- (i) `NoChange`: the empty edit; a file replaced with its own bytes.
- (j) stale `OnBranch`: the branch is at a newer commit (the ticket's second write); at an older one (a person moved
  it back to the parent's parent, see Findings); removed.
- (k) `NewBranch` on a branch that is missing: made at the new commit.
- (l) `NewBranch` on a branch that exists, at the parent and elsewhere: `RefMoved`.
- (m) `NewBranch` with a branch in the way: `try` exists and the ask makes `try/y`; `try/x/z` against `try/x`.
- (n) the parent is a commit held only in the other repository: `NoSuchCommit`. It passes the Schema and reaches the
  per-repository check.
- (o) the same branch name in both repositories: the write moves the one asked, never the other.
- (p) a change at a folder, replace and remove: `NotAFile { holds: "folder" }`.
- (q) a change at a link, replace and remove, and a path through a link: `NotAFile { holds: "link" }`.
- (r) a new file below a kept file, and two new files where one is below the other: `PathInTheWay`; a file removed
  and a file added below it (a file made a folder): a commit.
- (s) asks that hit two rules: unknown parent and stale; `NotAFile` and stale; `NoChange` and stale. The earlier rule
  wins.
- (t) `HostUnavailable` and `HostRefused` set on commit writes.
- (u) `Unclear { applies: true }` and `Unclear { applies: false }`, each with an ask that would succeed and one that
  would fail `RefMoved`.
- (v) messages and asks refused by the Schema: empty message, a NUL in it; a key that is no git `Path` (`.git/x`, `a//b`).
- (w) marked text: every path, message and file content holds `«…»`, so the span law can search for it.

## Laws

| Law                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | Kind (lint, type or test?) | Generator                                                 | Plant                                                                                                                                                                                                             | Where                                     |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| V7, the ask: `HostCommit` decodes what it encodes, keeps the tag of `OnBranch` and `NewBranch`, keeps bytes and message exactly, and refuses each of (v). 200 runs                                                                                                                                                                                                                                                                                                      | test                       | Effect Arbitrary: commitScene (f)(g)(v)                   | drop the NUL check from `Message`, (v) red; trim the message, (g) red; key `Changes` by `Schema.String`, (v) red                                                                                                  | kalfa/codehost/src/Values.test.ts         |
| T5, the write's types: `Write.commit(ask)` is `Write<CommitId, HostCommit.Failure>`; `writer.write(Write.commit(ask))` is `Effect<CommitId, HostCommit.Failure \| WriteError>`; `WriteError` is exactly the three classes; `ReadError` does not hold `WriteMayHaveApplied`; `HostCommit["changes"]` and `@kalfa/git`'s `Repository.Edit` are each other's type; an object literal shaped like a `Write` does not compile; `OnBranch` with no `parent` does not compile  | type                       | type                                                      | make `Write`'s constructor public: red; add `WriteMayHaveApplied` to `ReadError`: red; type `changes` as `ReadonlyMap<string, …>`: red; type `write` as `(w: Write<unknown, unknown>) => Effect<unknown, …>`: red | kalfa/codehost/src/CodeHost.types.test.ts |
| T4 (changed), the services: `CodeHost` is exactly `{ get }`, `Writer` exactly `{ write }`, and `MemoryHost.layer` is `Layer<CodeHost \| Writer \| MemoryHost>` with no error and no requirement                                                                                                                                                                                                                                                                         | type                       | type                                                      | put `write` on `CodeHost`: red; put `trouble` on `Writer`: red                                                                                                                                                    | kalfa/codehost/src/CodeHost.types.test.ts |
| T6, git's export: `CommitEdit.check` takes `(Repository.Edit, At)` and gives `Result<void, NotAFile \| PathInTheWay>`, and is the very function `internal/lookup.ts` gives                                                                                                                                                                                                                                                                                              | type and test              | type; scenario: identity of the export                    | export a copy that skips links: identity red                                                                                                                                                                      | kalfa/git/src/Repository.types.test.ts    |
| H1, a commit: for (a) to (h), the write answers an id; the branch is at it; the host holds it with one parent, `on.parent`, the ask's message, and the files the rule gives, modes included; the other repository's branch is where it was. 100 runs                                                                                                                                                                                                                    | test                       | Effect Arbitrary: commitScene (a)(b)(c)(d)(e)(f)(g)(h)(o) | give a replaced file `100644`, (b) red; keep an empty folder, (d) red; key branches by name only, (o) red; trim the message, (g) red; give the commit no parent: red                                              | kalfa/codehost/src/CodeHostTest.ts        |
| H2, the lease: each stale `OnBranch` of (j), and each `NewBranch` of (l), fails `RefMoved` naming `refs/heads/<branch>`; the branch is where it was; a second write from the same old commit fails so, and the branch keeps the first write's commit. 100 runs                                                                                                                                                                                                          | test                       | Effect Arbitrary: commitScene (j)(l)                      | move the branch when the new commit is a fast-forward of where it is, (j) red; let `NewBranch` move an existing branch at its parent, (l) red                                                                     | kalfa/codehost/src/CodeHostTest.ts        |
| H3, a new branch: (k) makes the branch at the new commit, whose parent is `on.parent`; (m) fails `RefInTheWay` with `ref` and `other`, and no branch is made. 100 runs                                                                                                                                                                                                                                                                                                  | test                       | Effect Arbitrary: commitScene (k)(m)                      | make the branch at the parent and not the new commit, (k) red; skip the in-the-way check, (m) red                                                                                                                 | kalfa/codehost/src/CodeHostTest.ts        |
| H4, no change: each ask of (i), and (e) alone, fails `NoChange`; no branch in either repository moved. 100 runs                                                                                                                                                                                                                                                                                                                                                         | test                       | Effect Arbitrary: commitScene (e)(i)                      | compare paths only, not bytes, (i) red; count `"absent"` on nothing as a change, (e) red                                                                                                                          | kalfa/codehost/src/CodeHostTest.ts        |
| H5, paths refused: (p) and (q) fail `NotAFile` with the path and what it holds, (r) fails `PathInTheWay` with `path` and `other`, a file made a folder is a commit, and nothing moved on a failure. 100 runs                                                                                                                                                                                                                                                            | test                       | Effect Arbitrary: commitScene (p)(q)(r)                   | let `"absent"` remove a folder, (p) red; replace a link, (q) red; refuse a file made a folder, (r) red                                                                                                            | kalfa/codehost/src/CodeHostTest.ts        |
| H6, an unknown parent: (n) fails `NoSuchCommit { id }`, though the other repository holds that id. 100 runs                                                                                                                                                                                                                                                                                                                                                             | test                       | Effect Arbitrary: commitScene (n)                         | look the parent up in every repository, (n) red                                                                                                                                                                   | kalfa/codehost/src/CodeHostTest.ts        |
| H7, which failure: each ask of (s) fails with the earlier rule: `NoSuchCommit`, then `NotAFile` and `PathInTheWay`, then `NoChange`, then `RefMoved`. 100 runs                                                                                                                                                                                                                                                                                                          | test                       | Effect Arbitrary: commitScene (s)                         | check the branch before the edit, (s) red                                                                                                                                                                         | kalfa/codehost/src/CodeHostTest.ts        |
| H8, host failures: each of (t) fails the write with that error and moves nothing; after `trouble(none)` the same ask makes its commit. 100 runs                                                                                                                                                                                                                                                                                                                         | test                       | Effect Arbitrary: commitScene (t)                         | apply the commit and then fail: red; keep failing after none: red                                                                                                                                                 | kalfa/codehost/src/CodeHostTest.ts        |
| H9, unclear: with (u), an ask that would succeed fails `WriteMayHaveApplied`; the branch is then at the old commit (`applies: false`) or at a new commit whose one parent is the old (`applies: true`); with the trouble cleared, a retry of the same ask makes the commit when it had not applied and fails `RefMoved` when it had, so the branch never holds two new commits; an ask that would fail `RefMoved` fails `RefMoved`, not `WriteMayHaveApplied`. 100 runs | test                       | Effect Arbitrary: commitScene (u)                         | answer `WriteMayHaveApplied` for an ask that fails its own rule, (u) red; keep the commit when `applies` is false, (u) red                                                                                        | kalfa/codehost/src/CodeHostTest.ts        |
| H10, the span: each write ends one span `codehost.commit` with `kalfa.codehost.repository`, `vcs.ref.head.name`, `vcs.ref.base.revision`, `kalfa.codehost.branch.new`, `kalfa.codehost.changes` and, only on success, `vcs.ref.head.revision`; on success and on every failure of (j)(p)(t), no span, attribute or event holds a path, a message or file content. 100 runs                                                                                              | test                       | Effect Arbitrary: commitScene (a)(j)(p)(t)(w)             | annotate the message, (w) red; annotate the paths, (w) red; name the span `codehost.write`: red; annotate the new commit before the answer, so a failure carries one: red                                         | kalfa/codehost/src/CodeHostTest.ts        |
| G3, the core writes once: on a stand-in `Writes` that counts its calls and answers `HostUnavailable`, an id, or `WriteMayHaveApplied`, `writer(writes).write` calls it exactly once and gives its answer unchanged. 100 runs                                                                                                                                                                                                                                            | test                       | Effect Arbitrary: commitScene (a)(t)(u)                   | wrap the adapter's call in `Effect.retry`: red; map `WriteMayHaveApplied` to `HostUnavailable`: red                                                                                                               | kalfa/codehost/src/CodeHost.test.ts       |
| M3, the memory host's commits: `commit`, `hold`, `point`, `trouble` and `clear` leave the `Host` they were given as it was; `hold` of a held id fails `BadHost` held and of a commit whose parent is not held fails not held; `point` to a commit not held fails not held; a failed write leaves the number of held commits as it was; a new id is never a seeded one. 100 runs                                                                                         | test                       | Effect Arbitrary: commitScene                             | change the branches map in place: red; give the first new id `000…01` while a seed holds it: red                                                                                                                  | kalfa/codehost/src/MemoryHost.test.ts     |
| M2 (changed), `/memory` passes both suites: `suite("memory", …)` and `hostCommits("memory", …)`, and `lawsRun("memory")` is `[...LAWS, ...COMMIT_LAWS]`                                                                                                                                                                                                                                                                                                                 | test                       | scenario: the suites' own tally                           | leave the `hostCommits` call out: no H law runs, red                                                                                                                                                              | kalfa/codehost/src/MemoryHost.test.ts     |
| K2 (changed), the root entry: it gives `Write` and `HostCommit` too, the very modules their files make                                                                                                                                                                                                                                                                                                                                                                  | test                       | scenario: the root entry point at head                    | leave `Write` out of `index.ts`: red                                                                                                                                                                              | kalfa/codehost/src/Package.test.ts        |

K1 is unchanged: the dependencies are still `@kalfa/git` and `@kalfa/config`. No law is host-only, and there is no
`.integration.` file: nothing here touches a machine resource. Every law runs in memory on every pull request.
2665 runs `hostCommits` on `@kalfa/github/test`; class (j)'s backward move is the one GitHub's `force: false` alone
does not hold.

## Files

| File                                          | Owner | Product lines expected | Change                                                                                                                                                                                                                                                             |
| --------------------------------------------- | ----- | ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| kalfa/codehost/src/Errors.ts                  | build | 20                     | `WriteMayHaveApplied`, `WriteError`; `HostRefused`'s doc covers writes                                                                                                                                                                                             |
| kalfa/codehost/src/HostCommit.ts              | build | 90                     | new: `OnBranch`, `NewBranch`, `Branch`, `Changes`, `Message`, `HostCommit`, `Failure`, and the rule in its doc                                                                                                                                                     |
| kalfa/codehost/src/Write.ts                   | build | 80                     | new: `Name`, `Writes`, `Write` with `commit` and its attributes                                                                                                                                                                                                    |
| kalfa/codehost/src/CodeHost.ts                | build | 25                     | `Writer`, `writer`; the file doc names both services                                                                                                                                                                                                               |
| kalfa/codehost/src/MemoryHost.ts              | build | 190                    | `File`, `HeldCommit`, `Store`, `Unclear`, `Trouble`, the new `Host` fields and `empty`, `hold`, `point`, `trouble`, `clear`, `commit`, the layer's `writes` and `Writer`                                                                                           |
| kalfa/codehost/src/index.ts                   | build | 12                     | `Write` and `HostCommit` modules                                                                                                                                                                                                                                   |
| kalfa/git/src/CommitEdit.ts                   | build | 20                     | `Kind`, `At`, `check`, re-exported from `internal/lookup.ts` with a doc                                                                                                                                                                                            |
| kalfa/git/src/internal/lookup.ts              | build | 1                      | doc line: `CommitEdit.check` is its public face                                                                                                                                                                                                                    |
| kalfa/codehost/README.md                      | build | docs                   | intro (reads and the first write); a "Write" section; the adapter's `Writes` and `writer`; `/memory`'s new controls; `hostCommits`; recording a write in the app (a sketch, no ledger import); imports line (`@kalfa/git`'s values, errors and `CommitEdit.check`) |
| kalfa/codehost/GLOSSARY.md                    | build | docs                   | the words under New names                                                                                                                                                                                                                                          |
| kalfa/git/README.md                           | build | docs                   | one line under "Edit a tree": `CommitEdit.check` for other packages' adapters                                                                                                                                                                                      |
| kalfa/codehost/src/HostCommit.test-support.ts | tests | tests                  | new: `commitScene`, `reachedCommits`, the expected-files model, the marks for H10, the counting stand-in for G3                                                                                                                                                    |
| kalfa/codehost/src/CodeHostTest.ts            | tests | tests                  | `CommitSubject`, `Seed`, `Held`, `Trouble`, `hostCommits`, `COMMIT_LAWS`, H1 to H10; `suite`, `Subject`, `LAWS` unchanged                                                                                                                                          |
| kalfa/codehost/src/Values.test.ts             | tests | tests                  | V7                                                                                                                                                                                                                                                                 |
| kalfa/codehost/src/CodeHost.types.test.ts     | tests | tests                  | T4 changed, T5                                                                                                                                                                                                                                                     |
| kalfa/codehost/src/CodeHost.test.ts           | tests | tests                  | G3                                                                                                                                                                                                                                                                 |
| kalfa/codehost/src/MemoryHost.test.ts         | tests | tests                  | M2 changed, M3, the `hostCommits` call with the memory `CommitSubject`                                                                                                                                                                                             |
| kalfa/codehost/src/Package.test.ts            | tests | tests                  | K2 changed                                                                                                                                                                                                                                                         |
| kalfa/git/src/Repository.types.test.ts        | tests | tests                  | T6                                                                                                                                                                                                                                                                 |
| kalfa/codehost/package.json                   | tests | tests                  | no change: exports and dependencies stay                                                                                                                                                                                                                           |
| kalfa/codehost/src/Read.ts                    | none  | 0                      | no change: read for the shape `Write.ts` copies                                                                                                                                                                                                                    |
| kalfa/git/src/ProcessRepository.ts            | none  | 0                      | no change, never touched                                                                                                                                                                                                                                           |

## Size

About 440 product lines and 1,100 test lines, in 20 files. About 5 agent hours: 2 for the laws and generators, 2 for
`/memory`, 1 for the rest and the docs.

1. One slice, one pull request: everything above. It lands whole: the git export has no user but this, and the
   core, `/memory` and `/test` are one write.

## New names

For `kalfa/codehost/GLOSSARY.md`, a new section `### Writes`:

**Host commit**:
A commit the host makes on a branch from an edit, with the branch moved to it only if the branch is where the caller
saw it, or made when the caller says it is new. A Worker makes its commits this way, since it cannot run git.
_Avoid_: push, upload, save, commit through the API, remote commit

**Write**:
An ask that changes something on the host, as a value: a host commit for now. It may fail as any write does, and only
"may have applied" means something may have changed.
_Avoid_: mutation, command, action (an access grant's word), request

**May have applied**:
A write the host did not answer clearly: it may or may not have carried it out. Read back before trying again.
_Avoid_: unknown, timeout, maybe failed, partial

Source control's words (edit, branch, ref, commit, parent) are used as they are. `RefMoved` keeps its Source control
meaning; no new word for the lease.

## Calls taken

- **Two tags, `OnBranch` and `NewBranch`, not one parent plus "make it if missing", 85%.** The ticket's "if the
  branch does not exist yet, it is made" read as one rule would let a write on a branch someone deleted make it
  again: the lease would not be exact. Two tags make the caller say which, map one to one onto GitHub's PATCH and POST,
  and follow `moveRef`'s `from: Option` rule (none means must not exist). It still does what the ticket says.
- **No author in the ask, 85%.** The host account holding the grant is author and committer (2670 wants the commit to
  show as `fabrikalfa[bot]`). A caller-given author lets any caller write any name on the host; it can be added later
  as an optional field with no stored data lost, since nothing is stored.
- **A write is a value, `Write<A, E>`, 75%.** It mirrors `Read`, keeps one service call, and gives the app one place
  to record every write. 2663 and 1963 each add one constructor and one function to `Writes`.
- **The span is `codehost.<write>`, 85%.** 2663 and 1963 already name `codehost.comment`, `codehost.open` and
  `codehost.close`.
- **The core never retries a write (G3), 95%.** Only the caller knows if a retry is safe; for this write it is.
- **A message must be non-empty, 70%.** git allows an empty one only with a flag, and GitHub's description marks
  `message` required. Loosening it later changes no stored data.
- **No file size limit and no setting for one, 80%.** Job 1's commits are small, GitHub refuses past its own limit
  (an adapter maps that to `HostRefused`), and a setting added later loses nothing.

## Validation

`pnpm format`, `pnpm lint`, the files above by path with `nice -n 15 pnpm exec vitest run … --maxWorkers=3`, then
`turbo run test --affected`, `pnpm check` and `pnpm typecheck`, as `AGENTS.md` says.

## What this cannot tell us

- Whether GitHub keeps the lease in every class: the laws run on `/memory` only here. 2665 runs them on GitHub's
  stand-in and once on the real host.
- Whether a branch read through `CodeHost` is wanted soon: no ticket on job 1 needs it.
- Whether the split service holds up once 1963's `openOrFind` needs both a read and a write: it yields both services,
  which works, but nobody has written it yet.

## Open questions

- None. The lead took the split, `CodeHost.Writer`: the owner bar forbids a stub and the brief keeps this pull request
  out of `/github`, so writes on `CodeHost` itself cannot land beside 1969. The ticket's "on `CodeHost`" is read as
  "on Code hosting's services".

## Findings

- **`force: false` is not a lease.** `@octokit/openapi-types` 29.0.1, `git/update-ref`: `force` "Indicates whether to
  force the update or to make sure the update is a fast-forward update". There is no field for the commit the ref must
  be at. If a person moves the branch back to an ancestor of `parent`, a PATCH to the new commit is a fast-forward and
  GitHub takes it, so a stale write goes through. 2665's body says "the ref moved without force, so a moved branch is
  refused", which is not true for that case, and H2's class (j) will be red there. 2665 has to choose: read the ref
  right before the PATCH (a small race stays), or another route that takes the expected commit. GitHub's GraphQL
  `updateRefs` with a `beforeOid` may be one; not checked, since docs.github.com is not reachable from this session.
  https://github.com/kamp-us/tea-fabrika/issues/2665
- **A `sha: null` on a folder deletes the folder.** `git/create-tree`'s description: "If the value is `null` then the
  file will be deleted", and an entry's `mode` may be `040000`. To refuse a folder or a link, keep a replaced file's
  mode and see a submodule (`160000`, which `/memory` cannot hold, so no H law plants it), 2665 must read the parent's
  tree along each changed path, one folder at a time: a recursive read can come back `truncated`.
  https://github.com/kamp-us/tea-fabrika/issues/2665
- **2663 and 1963 say "on `CodeHost`".** If the lead takes the split, their bodies should say `CodeHost.Writer` and
  `Write.comment`, `Write.open`, `Write.close`. https://github.com/kamp-us/tea-fabrika/issues/2663,
  https://github.com/kamp-us/tea-fabrika/issues/1963
- **No read of a branch.** After `WriteMayHaveApplied` a caller can only learn where the branch is by retrying (safe
  here) or by another tool. A `Read.branch(repository, name)` would need `Reads` to grow, which every adapter fills; it
  is worth its own ticket once 1969 has landed.
