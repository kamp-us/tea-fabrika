# @kalfa/git

Read commits, refs and changes from a git repository that has no working copy, write a commit, move a ref, merge trees,
rebase a branch's own commits onto a new base, squash them into one commit and fetch from a remote. One service, `Repository`, with ten read calls, six write calls
and `fetch`, helpers that write a merge commit and the commit of an edit, two adapters that answer the calls, and the laws both adapters pass.

It never reads HEAD and never touches a working copy. Only `writeCommit`, `moveRef`, `mergeTrees`, `editTree`, `rebase`, `squash` and `fetch` change the
repository, and `fetch` adds objects and nothing else: no ref moves, and its config, refs and `shallow` file are as they were. Nothing changes a remote. It imports no other package of its repo, no Node module and no GitHub entry point,
so anything can import it.

## The ten read calls

```ts
import { Effect, Schema } from "effect";
import * as CommitId from "@kalfa/git/CommitId";
import * as Ref from "@kalfa/git/Ref";
import * as Repository from "@kalfa/git/Repository";

const program = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const [main] = yield* repo.readRefs(Schema.decodeSync(Ref.RefName)("refs/heads/main")); // [{ name, commit }] or []
  const branch = Schema.decodeSync(CommitId.CommitId)("d944ba0024149807151b00b4f819c9d16f454bc1");
  const own = yield* repo.walk({ include: [branch], exclude: main === undefined ? [] : [main.commit] }); // Commit[], oldest first
  const bases = yield* repo.mergeBases(branch, branch); // CommitId[], [] = no common history
  const landed = yield* repo.isAncestor(branch, branch); // boolean, true: a commit is its own ancestor
  const patch = yield* repo.patchId(branch, branch); // Option<PatchId>, none: the two commits hold the same files
  const range = yield* repo.rangePatchId({ upstream: branch, commit: branch }); // Option<PatchId>, none: no own changes
  const files = yield* repo.diff(branch, branch); // FileChange[], []: the two commits hold the same files
  const raw = yield* repo.readFile(branch, path("config/app.toml")); // Option<Uint8Array>, none: no file there
  const text = yield* repo.readText(branch, path("config/app.toml")); // Option<string>, or NotUtf8
  return { own, bases, landed, patch, range, files, raw, text };
});
```

- `readCommit(id)` answers the commit, or `NoSuchCommit` when the repository holds no commit with that id.
- `readRefs(under)` answers the ref `under` and every ref below `under/`, sorted by UTF-8 bytes, as git sorts. A ref
  that only shares text (`refs/heads/main-2`) is not below `refs/heads/main`. `Ref.Order` is that order, and
  `Ref.inTheWay(ref, among)` answers the first ref of `among`, by it, in the way of `ref`.
- `walk({ include, exclude })` answers every commit an `include` commit reaches that no `exclude` commit reaches,
  oldest first. Each commit comes after its parents.
- `mergeBases(a, b)` answers the best common ancestors, sorted by id.
- `isAncestor(ancestor, descendant)` answers whether `descendant` reaches `ancestor`. A commit is its own ancestor.
- `patchId(from, to)` answers the patch id of the changes from `from`'s files to `to`'s, or none when the two hold
  the same files. A commit's own patch id is `patchId(parent, commit)`. It reads no history, so it answers in a shallow
  repository too.
- `rangePatchId({ upstream, commit })` answers the patch id of a branch's own changes: `patchId` from the one merge base
  of `commit` and `upstream` to `commit`, or none when the tip is its merge base. A branch rebased onto a newer upstream,
  one with the upstream merged in and one squashed into a commit give one id when they make the same edit. It fails
  `UnclearBase` naming the merge bases when there is none (no common history) or more than one (a criss-cross), and
  `HistoryTooShort` in a shallow repository. It is one call: one span and one time limit around both of its reads.
- `readFile(commit, path)` answers the bytes of the file at `path`, or none. `readText` is the same read as UTF-8. See
  "Reading a file" below.
- `diff(from, to)` answers every file the two commits differ in, sorted by the path's UTF-8 bytes, or `[]` when they hold
  the same files. See "The diff" below.

A call never answers a guess. A shallow repository fails `walk`, `mergeBases`, `isAncestor` and `rangePatchId` with
`HistoryTooShort`. An answer past a limit fails with `TooMany`, `TooLarge` or `DiffTooLarge`, never a cut list. A ref that is
symbolic, or points at a tag, a tree or a blob, fails `readRefs` with `RefNotCommit`.

## Fetch

```ts
import { Effect, Schema } from "effect";
import * as Credentials from "@kalfa/git/Credentials";
import * as Ref from "@kalfa/git/Ref";
import * as Remote from "@kalfa/git/Remote";
import * as Repository from "@kalfa/git/Repository";

const program = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const under = Schema.decodeSync(Ref.RefName)("refs/heads/main");
  const [main] = yield* repo.fetch({ remote: Remote.named(Schema.decodeSync(Remote.Name)("origin")), under });
  return main; // Ref | undefined: the remote's refs at and below `under`, sorted by UTF-8 bytes; [] means the remote holds none
}).pipe(Effect.provide(Credentials.none)); // a local path, a remote in memory, a public remote
```

`fetch({ remote, under })` reads the remote's refs at `under` and every ref below `under/`, by the remote's name in this
repository's config or by its URL, and answers them. The repository then holds each answered commit and its history. It moves
no ref and changes no config. `[]` means git proved the remote holds none, and a call that cannot tell fails, so `[]` is never
a failure. A push that deletes a ref can trust it.

- **The slot.** A fetch asks the `Credentials` slot once, with the URL git will use, so the call's requirement is the slot,
  and the program picks a filler at its top, by name. `Credentials.none` gives no credential. A repository that fetches only
  from remotes that need none picks it. The `/process` adapter hands a credential to git through git's credential helper, for
  that one transfer only. The helper is a fixed text that holds no secret. It reads the credential from an extra input
  descriptor, number 3, of the one `git fetch` child, and prints it only when git asks with the protocol and the host the fetch
  was given, once, and only for `get`, so a redirect to another host or port gets none. The credential is on no command line, in
  no environment, file, socket, span, log or failure: git's stderr is scrubbed of both values before it is kept in `FetchFailed`,
  as git prints it, so the call keeps at most `limits.bytes` of it however much git prints, and the bytes handed to the descriptor are zeroed after the child is gone, whatever the ending. A remote that needs a credential
  and gets none, or a wrong one, fails `FetchFailed`.
- **The remote.** `Remote.named(name)` or `Remote.url(url)`. A URL is `https://host[:port]/path`, `file:///abs/path` or an
  absolute path. It holds no user, password, query or fragment, no space, backslash or control character, and its host is what the
  URL parser reads from the text, compared with the text's capital letters A to Z lowered (a capital letter is accepted; no default
  port written out, an international name as `xn--`), so no character the parser drops, maps or decodes can hide a host. A file URL's
  path does not start with two slashes. `http://` is taken only to `127.0.0.1` and `[::1]`, written so, with or without a
  port, for a local mirror and a test server; to any other host, `localhost` included, it is refused. `ssh://`,
  `git@host:path`, `ext::`, `fd::` and relative paths are refused. A named remote's URL is the configured text exactly: no
  `insteadOf` applies.
- **Failures.** `NoSuchRemote` for a name this repository has no remote for, `BadRemoteUrl` for a named remote whose config
  holds several URLs or one that is refused (it never holds the configured text, which may hold a password), `NoCredential`,
  `FetchFailed` with git's exit code and what it said, `HistoryTooShort` when this repository is shallow or the remote's history
  is cut below an answered ref, `TooMany` past `limits.refs`, and `RefNotCommit` for a remote ref at a tag. A failure adds no
  commit, `TimedOut` included.
- **One span,** `git.fetch`, with `kalfa.git.remote` (`named` or `url`), `kalfa.git.under`, `kalfa.git.credential` and, on an
  answer, `kalfa.git.refs`. It holds no URL, name, path or user name.
- **Memory.** The in-memory adapter reads another store named by the `Remotes` its layer was given, as it is at each fetch.
  It has no tags and no transport.
- **Git.** The transfer runs in a fresh git directory made for the call, inside the repository's own, so no key of the
  repository's config (`url.<base>.insteadOf`, `remote.<url>.uploadpack`, `credential.helper`, `http.*`) acts on it. Its own
  object folder borrows the repository's through `objects/info/alternates`, so git asks the remote only for what is missing.
  It runs `git fetch --no-tags --no-write-fetch-head --update-shallow` with `transfer.unpackLimit=1`,
  `pack.writeReverseIndex=true` (so every git from 2.38 on writes a `.rev` beside each pack, as git 2.41 and later do by default) and
  `protocol.allow=never`, so only a local path, a `file://` URL, `https` and (to a loopback address) `http` are reached, and a refspec that writes the
  remote's refs under `refs/fetched/` in that directory only. The remote limit covers the call up to the stow, which then
  moves each pack into the repository only after a good answer: `.pack`, `.rev` if git wrote one, and `.idx` last. The stow
  is one step that neither the limit nor an interrupt cuts, so a fetch that fails adds nothing and one that answers adds every
  commit it answered. A disk that refuses a rename part way fails `GitUnavailable` and can leave one `.pack` with no `.idx`,
  which no reader uses; it never leaves an `.idx` without its `.pack`. The folder is removed after every ending, each removal bounded by
  `limits.kill`, and a removal that fails never changes what the call answered. A call ends within `limits.remote` plus two
  `limits.kill` waits plus the stow: a transfer that ignores the first signal holds its own scope for one, and the removal waits at most another. A hard kill of the process leaves one
  `kalfa-fetch-*` folder in the git directory, which git ignores: a leftover fetch folder. A layer that opens removes each one that is
  `limits.stale` old or older by its mtime, from the git directory git printed, once the open has succeeded. That sweep never fails the
  layer, counts a folder it could not look at or remove as failed on its span, never waits past one `limits.kill`, and removes no link, no file and no folder of another name; what a cut leaves, the next open
  finds. A remote with a cut history, and a repository that is
  shallow, fail `HistoryTooShort` and leave the repository as it was.

## Write a commit and move a ref

```ts
const program = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const commit = yield* repo.writeCommit({ tree, parents: [parent], author, message: "Add a file\n" }); // Commit
  const none = Option.none<CommitId.CommitId>(); // the ref must not exist yet
  yield* repo.moveRef({ ref: candidate, from: none, to: commit.id }); // void
  return commit;
});
```

- `writeCommit({ tree, parents, author, message })` writes one commit and answers it. Its committer is the setting's
  name and email, at the clock's whole second and offset `+0000`, so a caller never gives one. It moves no ref. It fails
  `NoSuchTree` when `tree` is no tree of the repository, `NoSuchCommit` naming the first parent that is no commit,
  `NulInMessage` when the message holds a NUL byte (git refuses to write it) and `TooLargeToWrite` when the object
  would pass `limits.bytes`, so every commit written can be read back.
- `moveRef({ ref, from, to })` points `ref` at the commit `to`, making the ref or moving it, only if the ref is at
  `from` now. `Option.none()` means the ref must not exist. It is a compare and swap: a ref anywhere else fails
  `RefMoved`, and a ref that git cannot hold beside another ref (`refs/heads/a/b` beside `refs/heads/a`) fails
  `RefInTheWay` naming the other ref. A failed call leaves every ref as it was. A call that ends in `TimedOut` may have
  moved the ref, so read it again. In the git adapter, a symbolic ref whose target is at `from` becomes a plain ref, and its target stays where it was.

## Merge two commits

```ts
import * as MergeCommit from "@kalfa/git/MergeCommit";

const candidate = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  // ours is the line the merge is made on, theirs the line that joins it. Parents: [ours, theirs].
  const merge = yield* MergeCommit.mergeCommit({ ours: main, theirs: branchTip, author, message: "Merge feature\n" });
  // Nothing has moved yet: the caller points a ref at the commit, only if it is where it read it.
  yield* repo.moveRef({ ref: candidateRef, from: Option.none(), to: merge.id });
  return merge;
});
```

- `mergeTrees({ mergeBase, ours, theirs })` merges the trees of two commits over the tree of a third, and answers the id
  of the merged tree, which the repository then holds. It fails `Conflict` naming each path that could not be combined
  (each once, sorted by UTF-8 bytes, never empty). It reads no history, so a shallow repository answers, and it moves no
  ref.
- `MergeCommit.mergeCommit({ ours, theirs, author, message })` finds the merge base with `mergeBases`, merges, and
  writes the commit with `writeCommit`: parents `[ours, theirs]`, the caller's author and message as given, the
  settings' committer. It fails `UnrelatedHistories` when the two commits share no history, `SeveralMergeBases` (naming
  the bases) on a criss-cross, and `Conflict` when a path cannot be combined. A `theirs` that `ours` already reaches
  still makes a commit, on `ours`' tree. It moves no ref.

The git adapter merges with `git merge-tree --write-tree --merge-base`, which needs git 2.40. On older git `mergeTrees`
fails with `GitUnavailable` whose reason is `GitTooOld { found, needs: "2.40" }` and runs no command; every other call
still works on 2.38 and newer. Each command starts with `-c merge.renames=true -c merge.directoryRenames=conflict -c
merge.renormalize=false -c merge.renameLimit=7000`, git's defaults written out, so a repository's own config never steers a
merge, and runs with `GIT_ATTR_SOURCE` set to the empty tree, so no tree's `.gitattributes` does either.

**The memory adapter merges by whole file.** For each path it compares the entries (mode and blob) of the merge base,
ours and theirs: if ours and theirs are the same, that is the answer; if theirs is the merge base's, ours is; if ours is
the merge base's, theirs is; else the path conflicts. A merged path that is a folder of another merged path conflicts
on both. This is the level git decides first, so the memory adapter is stricter than git, never looser. Where the two
differ, a caller's law that needs git's answer runs on the git adapter:

1. Both sides change one file in places that do not overlap: git merges the lines, memory conflicts.
2. One side changes a file's mode and the other its content: git takes both, memory conflicts.
3. Renames: one side moves a file while the other changes it, or adds a file to a folder the first side moved. git
   follows the rename, memory sees a change against a delete.
4. A file on one side where the other side has a folder: git moves the file to a new name and conflicts, memory
   conflicts on both paths and writes no tree.
5. A `.gitattributes` file with a merge driver or text rules: a newer git may read it from the trees. Memory holds no
   submodules either.

## Rebase

```ts
const program = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  // The branch's own commits go onto `main` as new commits, oldest first. [] when the branch has no own commits.
  const made = yield* repo.rebase({ upstream: main, commit: branchTip, onto: main });
  const tip = made.at(-1)?.id ?? main;
  // Nothing has moved yet: the caller points a ref at the new tip, only if it is where it read it.
  yield* repo.moveRef({ ref: candidate, from: Option.none(), to: tip });
});
```

`rebase({ upstream, commit, onto })` makes one new commit for each **own commit** of `commit`: the commits `commit` reaches that
neither `upstream` nor `onto` reaches. Leaving out what `onto` already reaches means a commit the new base holds is not made
again. Each new commit has the old one's author and message byte for byte, the settings' committer at one whole second read once
for all of them, and the files of a merge of that one commit over the commit before it. It is written once over the raw calls,
so both adapters answer it alike, and it writes no ref and no change to an old commit.

- **The order of the checks.** `NoSuchCommit` names the first of `commit`, `upstream` and `onto` the repository lacks, then
  `HistoryTooShort` in a shallow repository, then `TooMany` past `limits.commits` own commits. A merge commit among the own
  commits fails `CannotRebase` with `reason: "merge"` naming every one, sorted by id, since a merge commit has no one line to move.
  With no merge commit, a commit with no parent fails it with `reason: "root"`, since the branch shares no history with the
  upstream or the new base. A merge commit that `upstream` reaches is no own commit, and the rebase goes on from it.
- **Before any commit is written,** each new commit passes `writeCommit`'s two checks, oldest first: a NUL byte in the message
  fails `NulInMessage` and a commit past `limits.bytes` with its new committer fails `TooLargeToWrite`. So a refusal here writes
  nothing, and a commit that could not be read back is never written.
- **Then, on git 2.44 or newer, `/process` asks `git replay` first.** One `git replay --advance` makes every new commit at once, in a
  **scratch ref** of its own, `refs/kalfa/rebase/<16 hex digits>`, made at `onto` and removed before the call answers, after a good
  answer, a failure and an interrupt alike. The call answers replay's commits only when each is exactly what the merge path would
  write: the same bytes, checked one commit at a time against the old author and message, the settings' committer, the parent before
  it and the tree replay made. Anything else runs the merge path below, as it does on older git, so the answer is the same either way.
  Replay copies a commit's extra headers, drops the blank lines at the start of a message, writes a committer name the way git's
  ident does (so a name with a space at either end reads another way; git 2.43 and later keep a trailing dot; git refuses an empty name, so replay
  exits 128, which is one more way to fall back), and, from git 2.54, drops a commit that
  becomes empty; each of those is a commit the merge path would not write. Replay's own settings are pinned on its command line:
  git 2.53 and newer move the ref themselves unless told to print the move, and a repository's `i18n.*` keys change the commits it
  writes. A process killed mid-call leaves its scratch ref behind, pointing at `onto`; nothing removes it yet.
  `/memory` has no git, and always takes the merge path.
- **The merge path, one merge for each own commit,** oldest first: `mergeTrees` with the commit's own parent as merge base, the new tip as
  ours and the commit as theirs, then `writeCommit`. The first merge that cannot combine its files ends the call with `Conflict`
  naming that merge's paths. The commits written before it stay in the repository, unreachable, as a refused merge commit's do.
- **A commit that starts empty, and one that becomes empty** because `onto` already holds its change, each make a new commit with
  the tree of the commit before it. The call never drops one.

One span, `git.rebase`, with `vcs.ref.base.revision` (the upstream), `vcs.ref.head.revision` (the commit), `kalfa.git.onto`,
`kalfa.git.commits` (how many new commits), `kalfa.git.commit` (the last one, when there is one) and, on a conflict,
`kalfa.git.conflicts` (how many paths) and `kalfa.git.replayed`, on every call: `true` when `git replay`'s commits were the answer, `false`
otherwise, on a conflict, a refusal and a branch with nothing to do too. The raw calls inside end no span of their own.

**Where it differs from `git rebase`.** Run by hand on git 2.40.1 over this repository's own history, in 105 ranges (the second
parent line of each of 75 merge commits, 20 windows of five squash commits moved down past two others, and 10 old pull requests
moved onto a much later main), the call and `git rebase` gave the same commit ids wherever both rebased, with the committer and
its date pinned; 31 ranges held a merge commit and failed `CannotRebase`, and the 13 conflicts named the same paths. Every
difference is one of these:

1. `git rebase` keeps the commits when the branch already sits on its base; the call always makes new ones, which is what a
   landing by rebase needs.
2. `git rebase` drops a commit that becomes empty, and one whose patch the upstream holds; the call keeps both. `git replay` keeps a
   commit that becomes empty up to git 2.53 and drops it from 2.54, so on 2.54 and newer the call checks the count of replay's commits and
   makes such a rebase by the merge path. Its flags `--empty=keep --reapply-cherry-picks` keep them too, and a law on real git holds the call to the same commits as those flags give.
3. `git rebase` reads `.gitattributes` from the working copy, so a `merge=union` line there merges files the call conflicts on.
   The call has no working copy and reads no tree's attributes.
4. `git rebase` strips the lines at the start of a message that are empty or hold only spaces and tabs. The first line with text keeps its own spaces. The call keeps a message byte for byte, as every call here does.
   (Found by hand on git 2.40.1; a law on real git holds the call to exactly this difference.)

**The two adapters differ** where `/memory` merges by whole file: every case the README lists for `mergeTrees` holds for each commit
of a rebase. And `$GIT_DIR/info/attributes` with a merge driver steers git in a bare repository, and nothing pins it: the memory
adapter reads none, and the app owns its bare repository.

## Squash

```ts
const program = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  // Delivery reads the own commits first, oldest first, for the authors: the first one's author is the squash commit's author,
  // and the others are `Co-authored-by` lines that Delivery writes into the message.
  const own = yield* repo.walk({ include: [branchTip], exclude: [main, main] });
  // The branch's own commits go onto `main` as one new commit. None when the branch has no own commits.
  const squashed = yield* repo.squash({
    upstream: main,
    commit: branchTip,
    onto: main,
    author: own[0].author,
    message: "Add the parser (#12)\n\nIt reads one line.\n\nCo-authored-by: Bo <bo@example.test>\n",
  });
  // Nothing has moved yet: the caller points a ref at the new commit, only if it is where it read it.
  if (Option.isSome(squashed)) {
    yield* repo.moveRef({ ref: candidate, from: Option.none(), to: squashed.value.id });
  }
});
```

`squash({ upstream, commit, onto, author, message })` makes one new commit, the **squash commit**, for the own commits of
`commit` (the same own commits as a rebase's). Its one parent is `onto`, its author and message are the caller's byte for byte
(the call adds no line to the message, and Delivery writes the whole message), its committer is the settings' one at one whole
second, and its files are the files of the last commit a `rebase` of the same commits makes. It answers `Option.none()` when
there are no own commits. It is written once over the raw calls, beside `rebase`, so both adapters answer it alike, and it
writes no ref and no change to an old commit.

- **The order of the checks** is the rebase's, since a squash runs the rebase's own steps: `NoSuchCommit`, `HistoryTooShort`,
  `TooMany`, then none when there are no own commits (the caller's message is not read, since nothing is written), then
  `CannotRebase`, then each commit the rebase will write passes `writeCommit`'s two checks, then the squash commit does: a NUL
  byte in the caller's message fails `NulInMessage` and a commit past `limits.bytes` fails `TooLargeToWrite`. Nothing is written
  before all of them pass.
- **Then the rebase's merges,** one for each own commit, oldest first. The first that cannot combine its files fails `Conflict`
  naming its paths. The squash commit is written last.
- **The rebase's commits stay in the repository with no ref on them,** as a refused rebase's do: each merge needs the commit
  before it, so the call writes them on the way. They are small and git's `gc` removes them in time.
- **A squash whose files end up as `onto`'s still makes a commit,** for example when the second own commit undoes the first.
  The answer's tree is `onto`'s tree, so Delivery can see it.
- **Why its files are a rebase's and not one three-way merge of the tip over `onto`.** The rule is the ticket's: the files are
  what rebasing the branch onto the base gives. One three-way merge can differ from it, and conflict in other places. The cost:
  a branch that holds a merge commit cannot be squashed, since the rebase refuses it with `CannotRebase`. `git merge --squash`
  and GitHub's squash both take such a branch.

One span, `git.squash`, with `vcs.ref.base.revision` (the upstream), `vcs.ref.head.revision` (the commit), `kalfa.git.onto`,
`kalfa.git.commits` (how many own commits went in), `kalfa.git.commit` (the squash commit, when there is one) and, on a conflict,
`kalfa.git.conflicts` (how many paths). The raw calls inside end no span of their own, and the caller's message and author are
never an attribute.

## Two adapters

- `@kalfa/git/memory` keeps a store as a plain value of commits, trees, blobs, refs and shallow commits. A commit's id
  and a tree's id are computed as git computes them, so the same commit with the same files has the same id here and
  in a real repository.
- `@kalfa/git/process` runs the git binary (2.38 or newer) on a bare repository, through Effect's
  `ChildProcessSpawner` and `FileSystem`. It writes a commit with `hash-object -t commit -w --stdin`, from the same bytes the memory
  adapter hashes, so one commit has one id in both, moves a ref with `update-ref --no-deref`, and merges with
  `merge-tree` (git 2.40 for that call only) and, for a rebase, `replay` (git 2.44, with the merge path as the fallback). The app provides the Node spawner at the top. Every command runs with `--git-dir`, with no
  replacement objects, no hooks and no config of the machine, and with only `PATH` and a pinned set of variables.

```ts
ProcessRepository.layer({ path: "repo.git", settings });
// Layer<Repository, GitTooOld | NoRepository | GitUnavailable | TimedOut, ChildProcessSpawner | FileSystem>
MemoryRepository.layer(store, settings, remotes);
// Layer<Repository | MemoryStore, never, Digest>
```

## Commits hold trees

A commit has a `tree`, the id of its files, as git writes it on the commit's first line. `readCommit` and `walk` answer
it. In the memory store, `MemoryRepository.tree(store, files)` puts files in a store and answers the store and the
tree's id. `files` is a `Map` from a `Tree.Path` to a `File`, a `Tree.Mode` and its bytes, which are kept exactly and
never read as text. `MemoryRepository.commit` takes that `tree` among its fields.

```ts
const files = new Map([
  [path("a.b"), { mode: mode("100644"), content: utf8("x\n") }],
  [path("a/c"), { mode: mode("100644"), content: utf8("y\n") }],
  [path("a0"), { mode: mode("120000"), content: utf8("a.b") }], // a link: its content is its target
]);
const { store, id: tree } = yield* MemoryRepository.tree(MemoryRepository.empty, files); // Effect<..., BadStore, Digest>
const made = yield* MemoryRepository.commit({ tree, parents: [], author, committer, message });
```

`Tree.Path` refuses an empty part, `.` and `..`, and every name git's `fsck` reads as `.git` (any
letter case, trailing spaces and dots, a `:` stream, the characters an HFS volume ignores, `git~1`). `tree` fails
`BadStore` with `path-conflict` when one path is a folder of another, and `add` fails with `missing-tree` when the
store lacks a commit's tree. `empty` already holds git's empty tree. A host may refuse a tree for another reason, such as a
link at `.gitmodules`: that check is not here.

## Patch ids

`patchId` names a change by the lines it adds and removes. Two ids are equal when the changes have the same paths and the
same lines added and removed, each line with its own end, and the same mode changes. A mode counts only where it is new,
gone or changed. Where a line sits, the lines around it and the blob ids of a text file do not count, so one edit gives one
id on any base. Whitespace counts, and so does a line's end: `x` and `x\n` are two edits. A binary file counts by its
blobs before and after, and a file that changes kind (a file made a link) counts once. The names of paths are compared by
their UTF-8 bytes.

```ts
const edit = yield* repo.patchId(base, tip); // Option<PatchId>: 40 lowercase hex, or none for no change
```

An id compares only with ids the same adapter gave. `@kalfa/git/process` takes it from git's own `patch-id --verbatim`,
fed the output of `diff-tree -p -U0 --no-renames`. `@kalfa/git/memory` finds the lines with its own diff and hashes the
change, so its ids never equal git's. A change that git calls a binary file (a NUL byte in the first 8000 bytes) is one
here too.

Two limits keep a call small: `files` and `diff`. Both are checked before any content is read, in this order: the commits
exist (`NoSuchCommit`), the changed files are at most `limits.files` (`TooMany` with `limit: "files"`), and their
content, each changed file's bytes before and after, is at most `limits.diff` (`DiffTooLarge`). A diff over a limit
fails and is never cut. A submodule counts as a changed file of no bytes.

## The diff

```ts
const files = yield* repo.diff(base, tip);
// [{ _tag: "Modified", path, before: { mode, blob }, after: { mode, blob },
//    content: { _tag: "Text", lines: [{ _tag: "Removed", at: 2, text: "b\n" }, { _tag: "Added", at: 2, text: "B\n" }] } }]
```

Each file is `New` (it has an `after`), `Deleted` (a `before`) or `Modified` (both), with its entry on each side: a mode and
a blob id. A file made a link, or a link made a file, is one `Modified`, with every old line removed and every new line
added. Its `content` is `Text` with its lines, or `Binary`, which holds no line: read the file by its blob ids. A line
keeps its own end (`"b\n"`, `"b\r\n"`), and a last line with no newline has none, so `x` and `x\n` are two edits. `at`
counts from 1, in the old file for a removed line and in the new file for an added one. In a block of changed lines, the
removed lines come first. A mode-only change and an empty new file are `Text` with no lines, and so is a binary file whose
bytes did not change. Renames and copies are never found: a rename is a deleted file and a new one.

The checks run in this order, each before any content is read except the last: the commits exist (`NoSuchCommit`), the
files are at most `limits.files` (`TooMany`), a submodule fails `NotAFile` naming its path as git prints it, the content is
at most `limits.diff` (`DiffTooLarge`), and then a text file whose lines are not UTF-8 fails `NotUtf8` naming the first
such file in path order. Only changed lines are read as text, and a binary file's bytes never fail. `patchId` needs no
text, so it answers for the same change.

**The two adapters may differ in two cases,** and the shared laws draw neither:

1. **More than one smallest diff.** A block of changed lines among repeated lines can be shown with other lines, and git
   also moves a block by its indent heuristic. The git adapter shows git's lines, the memory adapter shows the lines
   of its own Myers diff.
2. **Binary by attributes.** git may read a `.gitattributes` file and call a text file binary. The memory adapter uses only
   the NUL rule.

## Reading a file

`readFile(commit, path)` answers the bytes of the file at `path` in the files of `commit`, kept exactly and as a copy the
caller owns, or none when git proved no file is there: nothing at a part of the path, a name that only shares its start or
its end with a file, or a path below a file. An empty file is `Some` of no bytes, never none. `readText` is `readFile` read
as UTF-8 with no replacement: a byte that is not UTF-8 fails `NotUtf8` naming the path, and a BOM, a CR and a NUL byte are
text and are kept. It is one call, with one span and one time limit. Neither reads history, so both answer in a shallow
repository.

The checks run in this order, each before any content is read: the commit exists (`NoSuchCommit`), then what the path holds.
A folder, a link or a submodule at the path fails `NotAFile` naming the path, with `holds` saying which. A link or a
submodule above the path fails `NotAFile` naming that part, never none: a checkout would reach a file through a link, so
"no file" would be a guess. Last, the file holds at most `limits.blob` bytes (`FileTooLarge`).

`@kalfa/git/process` walks the tree one folder at a time with `ls-tree -z`, top down, and matches each part of the path to a
listed name by its bytes. **No path ever reaches git's command line or stdin**, so no pathspec magic (`ls-tree <c> -- :foo`
reads the file `foo`), quoting or path config can act. It asks `cat-file --batch-check` for the file's size, then runs
`cat-file blob <id>`, whose bytes must be exactly that many.

What git prints for each command, the config that could change it, and what pins it:

| Command | Could change what it prints | Pinned on the call |
|---|---|---|
| `ls-tree -z <tree-ish>` | `core.quotePath`, `core.precomposeUnicode`, `core.ignoreCase`, pathspec magic and `GIT_*_PATHSPECS`: each acts only on quoting or on path arguments | `-z`, and no path argument is ever given |
| `cat-file --batch-check` | none: it prints the stored object's type and size | nothing more |
| `cat-file blob <id>` | `core.autocrlf`, `core.eol`, `core.safecrlf`, `filter.<driver>.smudge`, `core.attributesFile`, `info/attributes`, `core.bigFileThreshold`: each acts only with `--filters`, `--textconv` or `--path` | none of those flags is given |

**The two adapters differ where the memory adapter holds no such tree,** and the shared laws draw neither case:

1. **Submodules.** The memory adapter holds none. `readFile` at or below one fails `NotAFile` with `holds: "submodule"` on
   git.
2. **Names that are not UTF-8.** A `Path` is text, so the memory adapter holds none. git can hold a name of any bytes, and
   `readFile` never matches a `Path` to such a name.

## Edit a tree, and commit the edit

```ts
import * as CommitEdit from "@kalfa/git/CommitEdit";

const adopt = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const changes = new Map([[path("config/app.toml"), utf8(next)], [path("old.toml"), "absent" as const]]);
  const tree = yield* repo.editTree(main, changes); // TreeId; the same tree when nothing changes
  // One parent, the caller's author and message, the settings' committer. NoChange when the edit changes nothing.
  const commit = yield* CommitEdit.commitEdit({ parent: main, changes, message: "Adopt the live value\n", author });
  return commit; // nothing moved: the caller moves a ref with moveRef, only if it is where it read it
});
```

An **edit** is a map from a path to new bytes, or to `"absent"`, the word for a file that should not exist. `editTree(base,
changes)` answers the id of the tree of `base`'s files with each change applied, which the repository then holds. Every other
path keeps its entry, byte for byte. A replaced file keeps its mode, so an executable script stays executable, and a new file
is `100644`. A folder left with no files goes, since git has no empty folder, and an edit that removes every file gives git's
empty tree. `"absent"` on a path that holds nothing is no change, so a repeated adoption does not fail. An edit that changes
nothing gives back `base`'s own tree and writes nothing. It moves no ref and reads no history.

The checks run in this order, and nothing is written before the last passes: each new content is at most `limits.blob`
(`FileTooLarge`, naming the first such path by UTF-8 bytes, before any command runs, so every file written can be read back),
`base` is a commit (`NoSuchCommit`), each changed path is one `readFile` accepts (`NotAFile`, removal included, so a link is
never replaced or removed), and in the result no new file sits below a file the edit keeps or below another new file
(`PathInTheWay`, naming the first such new path and the shortest path in its way). A file removed and a file added below it, a
file made a folder, is allowed.

`CommitEdit.commitEdit({ parent, changes, message, author })` reads the parent, makes the tree, and fails `NoChange` and
writes nothing when the tree is the parent's, else writes the commit with `writeCommit`: parent `[parent]`, the caller's
author and message as given, the settings' committer. So `NoChange` comes before a NUL in the message is checked. It moves no
ref. A refusal after `editTree` can leave the edit's unreachable objects behind, as a refused merge commit can.

`CommitEdit.check(changes, at)` is the check `editTree` runs, `NotAFile` then `PathInTheWay`, for another package's adapter that edits a
tree it does not hold as git, such as a code host's: `at` says what the base tree holds at a path (`CommitEdit.Kind`), so it refuses the same
paths git does.

**How `@kalfa/git/process` makes the tree, and why.** It asks `cat-file --batch-check` for the commit and `<commit>^{tree}`,
lists with `ls-tree -z` every folder on a changed path that the base has, top down, writes each new content with
`hash-object -t blob -w --no-filters --stdin`, and then, deepest folder first, makes each changed folder with `mktree -z`.
Each entry no change touches is passed as the exact bytes `ls-tree` printed, so a name that is not UTF-8, a submodule and an
odd mode survive. A folder whose entries come out the same keeps its id and is never written again, so an edit that changes
nothing runs no `mktree`. It uses no temporary index, which needs a file and a `GIT_INDEX_FILE` for each call, reads the
whole tree and reads index config (`core.ignoreCase`, `index.*`, `core.splitIndex`). It does not use `hash-object -t tree`,
which runs git's fsck in 2.40.1 (so `fsck.*` config can change what it accepts) and would need every name as text. `mktree`
reads no config for the tree it writes, sorts as git does, keeps each name's bytes, and checks that every object it names
exists.

| Command | Could change what it prints | Pinned on the call |
|---|---|---|
| `hash-object -t blob -w --stdin` | `core.autocrlf`, `core.eol`, `core.safecrlf`, `filter.<driver>.clean`, `core.attributesFile`, `info/attributes`, `core.bigFileThreshold`: each acts through `--path` or a file read from disk | `--no-filters`, and no `--path` |
| `mktree -z` | none: it reads no config for the tree it writes | `-z`, and no `--missing`, so every object it names must exist |

A third case where the adapters may differ, beside the two under "Reading a file":

3. **Trees git wrote in an odd form** (a zero-padded mode, an unsorted folder, from old tools). The git adapter keeps a
   folder no change touches as it is, and writes a changed folder again in git's normal form. The memory adapter holds only
   normal trees. A name that is not UTF-8 beside an edit survives byte for byte on git, and the memory adapter holds none.

## Settings

The limits are required and have no default: the kill wait is one of them. The app gives each one where it builds the layer.

```toml
[limits]
commits = 1000
refs = 1000
bytes = 1000000
files = 1000
diff = 10000000
blob = 10000000
time = "10 seconds"
remote = "10 minutes"
kill = "5 seconds"
stale = "1 day"

[committer]
name = "Delivery Bot"
email = "bot@example.test"
```

`commits` is the most commits a walk or a merge-base answer holds. `refs` is the most refs one `readRefs` answer
holds. `bytes` is the most bytes one commit object holds, to read or to write, and the most stderr an error keeps.
`files` is the most files one diff names, and `diff` is the most bytes of file content one diff compares, and `blob` is the most bytes of one file `readFile` reads or `editTree` writes. `time` is the
longest one call may take, except a call that reaches a remote (so far only `fetch`). `remote` is the longest one such call may
take. It can carry a whole repository's objects, so it is usually far longer than `time`. `kill` is how long git has to stop, once a call has run out of time, before it is killed. `stale` is how old a leftover fetch folder must be, by its mtime, before a layer that opens removes it. It must be above `remote` plus two `kill` waits, the longest a fetch holds its folder, and the settings refuse a smaller one naming `limits.stale`, so a fetch that another process runs with the same or shorter limits is never removed. A stow that runs past `stale` is the one case no limit covers: it is never cut, so its folder can be removed by another process's open. `committer` is the name and email every commit the package writes names as its
committer. A name takes what a signature's name takes (no `<`, `>`, line break or NUL) and an email what its email
takes. A setting's value is plain data, so a time is duration text, by the same rule as `@kalfa/config`'s `Setting.DurationText`, which the package decodes; git keeps an equal copy of that rule, since it imports no kalfa package. When a
call runs out of time, git is asked to stop, and a git that ignores that is killed `limits.kill` later, so the
call always ends.

## The laws

`@kalfa/git/test` holds `RepositoryTest.suite`, the laws every adapter passes, with its `Subject`, `Seeded` and
`SuiteOptions` types and `settings`, and `FetchTest`, the laws of `fetch`, which an adapter that fetches runs beside it with a
`FetchSubject` of its own: `FetchTest.suite("name", subject, { runs, timeout })`. `@kalfa/git/test/History` holds the `History` and `Node` types and the `textureArb`
and `shapes` that draw the histories. A new adapter writes a `Subject` that seeds a history into its own kind of store,
with each node's `files` in each commit's tree, answers each commit's tree id in `Seeded.trees`, and runs
`RepositoryTest.suite("name", subject, { runs, timeout })` in its own test file. `Seeded.fingerprint` reads the store
out as `Plain` data each time it runs, never the store itself, so a change made in place shows; the type refuses a live
Map or class. `@effect/vitest` and `vitest` are optional peers, needed only by `/test`. This package's own memory run of the laws is one file a group of laws,
`MemoryRepository.<group>.test.ts`, so each file stays small; the laws and their names are the same as in `suite`.

## What it never does

It has no working copy and no HEAD. It writes only the one commit and the one ref a caller asks for, the commits a rebase or a squash makes, and a fetch's objects. It reads a
remote and changes nothing on it: only a push will change one. It imports no Node module and no package of its repo. No message, name, email, path, line or file
content is ever a span attribute: the diff's span says how many files and lines, the range's span names its merge base, and a read's span says whether there is a file and how big it is, and an edit's span says how many changes. A failed span's exception carries the reason chain, since `GitUnavailable`'s `cause` is its `reason`: a git that cannot start names the command it was given there, the repository path included, and that command carries no environment and no secret. Push comes in a later ticket of this package.
