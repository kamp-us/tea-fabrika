# `Repository`

`@kalfa/git/Repository` holds the `Repository` service, its failures (see [errors](errors.md)), the `Edit` type and
`make`. A program reads the service with `yield* Repository.Repository` and gets it from an
[adapter's layer](adapters.md).

No call reads HEAD or touches a working copy. Only `editTree`, `writeCommit`, `moveRef`, `mergeTrees`, `rebase`, `squash`
and `fetch` change the repository, and none changes a remote. Every call can also fail `GitUnavailable` and `TimedOut`;
the tables below leave those two out.

A call never answers a guess. A shallow repository fails a call that reads history with `HistoryTooShort`. An answer past
a [limit](settings.md) fails with `TooMany`, `TooLarge`, `DiffTooLarge` or `FileTooLarge`, never a cut list.

## Read calls

| Call                                 | Answers                         | Fails                                                                                    |
| ------------------------------------ | ------------------------------- | ---------------------------------------------------------------------------------------- |
| `readCommit(id)`                     | `Commit`                        | `NoSuchCommit`, `TooLarge`, `UnreadableCommit`                                           |
| `readRefs(under)`                    | `ReadonlyArray<Ref>`            | `TooMany` (`refs`), `RefNotCommit`                                                       |
| `walk({ include, exclude })`         | `ReadonlyArray<Commit>`         | `NoSuchCommit`, `TooMany` (`commits`), `TooLarge`, `UnreadableCommit`, `HistoryTooShort` |
| `mergeBases(a, b)`                   | `ReadonlyArray<CommitId>`       | `NoSuchCommit`, `TooMany`, `HistoryTooShort`                                             |
| `isAncestor(ancestor, descendant)`   | `boolean`                       | `NoSuchCommit`, `HistoryTooShort`                                                        |
| `patchId(from, to)`                  | `Option<PatchId>`               | `NoSuchCommit`, `TooMany` (`files`), `DiffTooLarge`                                      |
| `rangePatchId({ upstream, commit })` | `Option<PatchId>`               | `UnclearBase`, `HistoryTooShort`, `NoSuchCommit`, `TooMany`, `DiffTooLarge`              |
| `readFile(commit, path)`             | `Option<Uint8Array>`            | `NoSuchCommit`, `NotAFile`, `FileTooLarge`                                               |
| `readFiles(commit, paths)`           | `ReadonlyMap<Path, Uint8Array>` | `NoSuchCommit`, `NotAFile`, `FileTooLarge`                                               |
| `readText(commit, path)`             | `Option<string>`                | `NotUtf8`, `NoSuchCommit`, `NotAFile`, `FileTooLarge`                                    |
| `diff(from, to)`                     | `Diff`                          | `NotUtf8`, `NotAFile`, `NoSuchCommit`, `TooMany` (`files`), `DiffTooLarge`               |

- `readRefs(under)` answers the ref `under` and every ref below `under/`, sorted by UTF-8 bytes, as git sorts. A ref that
  only shares text (`refs/heads/main-2`) is not below `refs/heads/main`. `[]` means there is none. A symbolic ref, or
  one at a tag, a tree or a blob, fails `RefNotCommit`.
- `walk` answers every commit an `include` commit reaches, itself included, that no `exclude` commit reaches, oldest
  first: each commit comes after its parents. `include` is a non-empty array.
- `mergeBases` answers the best common ancestors, sorted by id. `[]` means no common history.
- `isAncestor` answers whether `descendant` reaches `ancestor`. A commit is its own ancestor.
- `patchId(from, to)` names the changes from `from`'s files to `to`'s, or none when the two hold the same files. A
  commit's own patch id is `patchId(parent, commit)`. It reads no history, so it answers in a shallow repository.
- `rangePatchId({ upstream, commit })` is the patch id of a branch's own changes: `patchId` from the one merge base of
  `commit` and `upstream` to `commit`, or none when the tip is its merge base. A branch rebased onto a newer upstream,
  one with the upstream merged in and one squashed into a commit give one id when they make the same edit. It fails
  `UnclearBase` naming the bases when there is none or more than one (a criss-cross). One span and one time limit
  cover both of its reads.
- `readFile(commit, path)` answers the file's bytes, kept exactly, as a copy the caller owns, or none when git proved no
  file is there: nothing at a part of the path, a name that only shares its start or end with a file, or a path below a
  file. An empty file is `Some` of no bytes. It reads no history.
- `readFiles(commit, paths)` answers the bytes of the file at each path, by its path, as `readFile` answers for each
  alone, in one call however many there are. A path that holds nothing is left out, and no paths answer an empty map.
  Each answer is the caller's own bytes, also when two paths hold the same file. `limits.blob` holds each file, and
  nothing holds their sum: all of them are in memory at once. One span and one time limit cover the call.
- `readText` is `readFile` read as UTF-8 with no replacement: a byte that is not UTF-8 fails `NotUtf8` naming the path.
  A BOM, a CR and a NUL byte are text and are kept.
- `diff(from, to)` answers every file the two commits differ in. See [values](values.md#a-diffs-lines) for its shape.

### The order of the checks

- `patchId`: the commits exist (`NoSuchCommit`), the changed files are at most `limits.files` (`TooMany` with
  `limit: "files"`), their content, each changed file's bytes before and after, is at most `limits.diff`
  (`DiffTooLarge`). Both limits are checked before any content is read. A submodule counts as a changed file of no
  bytes.
- `diff`: the commits exist, the files limit, then a submodule fails `NotAFile` naming its path as git prints it, then
  the size limit, then a text file whose changed lines are not UTF-8 fails `NotUtf8` naming the first such file in path
  order. Only changed lines are read as text, and a binary file's bytes never fail.
- `readFile` and `readText`: the commit exists, then what the path holds. A folder, a link or a submodule at the path
  fails `NotAFile` naming the path, with `holds` saying which. A link or a submodule above the path fails `NotAFile`
  naming that part, never none. Last, the file holds at most `limits.blob` bytes (`FileTooLarge`).
- `readFiles`: the same three checks, each for every path before the next one starts. `NotAFile` and `FileTooLarge` name
  the first path by UTF-8 bytes that fails, so the order of `paths` never changes the answer.

## Write calls

| Call                                                  | Answers                 | Fails                                                                                                                                       |
| ----------------------------------------------------- | ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `editTree(base, changes)`                             | `TreeId`                | `FileTooLarge`, `NoSuchCommit`, `NotAFile`, `PathInTheWay`                                                                                  |
| `writeCommit({ tree, parents, author, message })`     | `Commit`                | `NoSuchTree`, `NoSuchCommit`, `NulInMessage`, `TooLargeToWrite`                                                                             |
| `moveRef({ ref, from, to })`                          | `void`                  | `NoSuchCommit`, `RefMoved`, `RefInTheWay`                                                                                                   |
| `mergeTrees({ mergeBase, ours, theirs })`             | `TreeId`                | `NoSuchCommit`, `Conflict`                                                                                                                  |
| `rebase({ upstream, commit, onto })`                  | `ReadonlyArray<Commit>` | `CannotRebase`, `Conflict`, `NulInMessage`, `TooLargeToWrite`, `NoSuchCommit`, `TooMany`, `TooLarge`, `UnreadableCommit`, `HistoryTooShort` |
| `squash({ upstream, commit, onto, author, message })` | `Option<Commit>`        | as `rebase`                                                                                                                                 |
| `fetch({ remote, under, strict? })`                   | `ReadonlyArray<Ref>`    | `NoSuchRemote`, `BadRemoteUrl`, `NoCredential`, `FetchFailed`, `HistoryTooShort`, `TooMany` (`refs`), `RefNotCommit`                        |

`fetch` needs the [`Credentials`](remote-and-credentials.md) service.

### `editTree`

`Edit` is `ReadonlyMap<Path, Uint8Array | "absent">`: each path to its new bytes, or to `"absent"`, the word for a file
that should not exist. `editTree` answers the id of `base`'s files with each change applied, which the repository then
holds.

- Every other path keeps its entry, byte for byte. A replaced file keeps its mode. A new file is `100644`.
- A folder left with no files goes. An edit that removes every file gives git's empty tree.
- `"absent"` on a path that holds nothing is no change. An edit that changes nothing answers `base`'s own tree and
  writes nothing.
- It moves no ref and reads no history.

Checks, in order, with nothing written before the last passes: each new content is at most `limits.blob`
(`FileTooLarge`, naming the first such path by UTF-8 bytes, before any command runs); `base` is a commit
(`NoSuchCommit`); each changed path is one `readFile` accepts (`NotAFile`, removal included, so a link is never replaced
or removed); in the result, no new file sits below a file the edit keeps or below another new file (`PathInTheWay`,
naming the first such new path and the shortest path in its way). A file removed and a file added below it, a file
made a folder, is allowed.

### `writeCommit`

Writes one commit and answers it. Its committer is the [settings'](settings.md) name and email, at the clock's whole
second and offset `+0000`; a caller never gives one. It moves no ref. It fails `NoSuchTree` when `tree` is no tree of
the repository, `NoSuchCommit` naming the first parent that is no commit, `NulInMessage` when the message holds a NUL
byte, and `TooLargeToWrite` when the object would pass `limits.bytes`, so every commit written can be read back.

### `moveRef`

Points `ref` at `to`, making it or moving it, only if the ref is at `from` now. `Option.none()` as `from` means the ref
must not exist. A ref anywhere else fails `RefMoved`. A ref git cannot hold beside another ref fails `RefInTheWay`
naming the other. A failed call leaves every ref as it was. A call that ends in `TimedOut` may have moved the ref, so
read it again. In the git adapter, a symbolic ref whose target is at `from` becomes a plain ref, and its target stays
where it was.

### `mergeTrees`

Merges the trees of `ours` and `theirs` over the tree of `mergeBase` and answers the merged tree's id, which the
repository then holds. It fails `Conflict` naming each path that could not be combined, each once, sorted by UTF-8 bytes,
never empty. It reads no history and moves no ref. The git adapter needs git 2.40 for it; on older git it fails
`GitUnavailable` with reason `GitTooOld { found, needs: "2.40" }` and runs no command. The memory adapter merges by
whole file: see [adapters](adapters.md#where-the-two-differ).

### `rebase`

Makes one new commit for each **own commit** of `commit`: the commits `commit` reaches that neither `upstream` nor `onto`
reaches. It answers them oldest first, or `[]` when there are none. Each new commit has the old one's author and message
byte for byte, the settings' committer at one whole second read once for all of them, and the files of a merge of that
one commit over the commit before it. It writes no ref and changes no old commit.

Checks, in order: `NoSuchCommit` names the first of `commit`, `upstream` and `onto` the repository lacks; then
`HistoryTooShort`; then `TooMany` past `limits.commits` own commits; then `CannotRebase` with `reason: "merge"` naming
every merge commit among the own commits, sorted by id, or, with no merge commit, `reason: "root"` naming every commit
with no parent. A merge commit that `upstream` reaches is no own commit. Then each new commit passes `writeCommit`'s two
checks, oldest first (`NulInMessage`, `TooLargeToWrite`), before any commit is written.

Then one merge for each own commit, oldest first: `mergeTrees` with the commit's own parent as merge base, the new tip
as ours and the commit as theirs, then `writeCommit`. The first merge that cannot combine its files ends the call with
`Conflict` naming that merge's paths; the commits written before it stay in the repository with no ref on them. A
commit that starts empty, and one that becomes empty because `onto` already holds its change, each make a new commit with
the tree of the commit before it. The call never drops one. On git 2.44 or newer the git adapter may make the commits
with `git replay` instead, and answers the same commits either way: see
[the git adapter](../explanation/git-adapter.md#rebase-by-replay).

### `squash`

Makes one new commit, the **squash commit**, for the own commits of `commit` (the same own commits as a rebase's). Its
one parent is `onto`. Its author and message are the caller's, byte for byte, and the call adds no line. Its committer
is the settings' one, at the same second the rebase's commits get. Its files are the files of the last commit a `rebase`
of the same commits makes. It answers `Option.none()` when there are no own commits. It writes no ref.

Checks, in order: `NoSuchCommit`, `HistoryTooShort`, `TooMany`, then none when there are no own commits (the message is
not read), then `CannotRebase`, then each commit the rebase will write passes `writeCommit`'s two checks, then the
squash commit does. Nothing is written before all of them pass. Then the rebase's merges run, oldest first, and the first
that cannot combine fails `Conflict`. The squash commit is written last. The rebase's commits stay in the repository with
no ref on them. A squash whose files end up as `onto`'s still makes a commit, on `onto`'s tree.

### `fetch`

Reads the remote's refs at `under` and every ref below `under/`, by the remote's name in this repository's config or by
its URL, and answers them sorted by UTF-8 bytes. The repository then holds each answered commit and its history. No ref
of this repository moves, and its config, refs and `shallow` file are as they were. `[]` means git proved the remote
holds none; a call that cannot tell fails, so `[]` is never a failure, and a push that deletes a ref can trust it.

It asks the `Credentials` service once, with the URL git will use: a named remote's configured URL, exactly, with no
`insteadOf`. It fails `NoSuchRemote` for a name the config lacks, `BadRemoteUrl` for a named remote whose config holds
several URLs or one `Remote.Url` refuses, `NoCredential` when the service gives none, `FetchFailed` with git's exit code
and what it said (a remote that needs a credential and gets none, or a wrong one, fails here), `HistoryTooShort` when
this repository is shallow or the remote's history is cut below an answered ref, `TooMany` past `limits.refs`, and
`RefNotCommit` for a remote ref at a tag. A failure adds no commit, `TimedOut` included.

With `strict: true`, git also checks the objects the fetch brings, as `git fsck` does, before any is added. The first
one it refuses, such as a tree with a `.git` entry, a `.gitmodules` with a bad URL or a commit with a malformed author,
fails `FetchFailed`, with git's words in `stderr`, and nothing is added. It is off by default, as in git's own
fetch, and a fetch that fails without it also fails with it.

- Refused are the checks git's `fsck.h` lists as `FATAL`, `ERROR` or `WARN`, `hasDotgit` among them. Those it
  lists as `INFO` print `warning:` and pass, such as a file mode git does not write, a `.gitmodules` that does not parse
  and a `.gitattributes` that is a symbolic link.
- An object that git needs more than 256 MiB of memory at once for is refused, as is a pack of so many objects that their
  list needs more. A file over 512 MiB, git's `core.bigFileThreshold`, is read in pieces and passes.
- That limit is for one allocation, not for git's whole memory. git resolves the pack with one thread, and still holds
  several objects at once: git 2.43.0 was measured at up to 1.3 GiB for packs of 250 MiB objects. So a program that needs a bound
  on the whole sets one on the process that runs git as well.
- It checks only what this fetch brings, never the commits the repository already holds. One exception: when a new object
  comes as a change to an object the repository holds, git puts that one in the pack too, and it is checked again. So in
  a repository with old malformed objects a strict fetch can refuse good new work.
- The memory adapter holds no malformed object, so `strict` changes nothing there.

`limits.remote`, not `limits.time`, bounds it, up to the stow: the one step that adds the fetched objects, which neither
the limit nor an interrupt cuts. A disk that refuses a rename part way fails `GitUnavailable` and can leave one `.pack`
with no `.idx`, which no reader uses, never an `.idx` without its `.pack`. A call interrupted from outside answers nothing
and may have added a whole pack.

## `make`, for an adapter's author

`make(raw, settings)` builds the service from an adapter's `Raw` calls. It wraps each call in a [span](spans.md) and its
time limit, writes `rangePatchId`, `readText`, `rebase`, `squash` and `fetch` once over the raw calls, asks the
`Credentials` service once on each fetch, checks the size of an edit's contents, and gives each commit written its
committer. `Raw` is the service's calls but those, with `writeCommit` handed the committer, `rebase` able to answer every
new commit at once or none, and `fetch` split into `remoteUrl` and a `fetch` that answers a `Fetched`: the refs read and
the one `stow` step. `make` decodes `limits.time` and `limits.remote` when it is called, so settings built by hand with a
missing or bad value throw there, naming the setting.
