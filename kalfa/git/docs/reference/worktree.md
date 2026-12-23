# `Worktree`

What `@kalfa/git/Worktree` does: it puts one accepted commit into a private worktree, where a program you do not trust
works, and takes the exact contents of that worktree back out.

## What is promised

- **For what leaves, the promise is exact.** The commits in a `Snapshot` are in your repository, git checked each object
  there, and nothing the program does later changes them.
- **For the rest of the worktree, the promise is as good as the account that runs the script.** `take` runs with the
  rights of the account the worktree belongs to. A program with the same rights that still runs during a take can hide a
  leftover file from it. It cannot make other bytes leave.
- No hook, filter or other program the worktree names is run, and none of its git config is read: no git call uses the
  worktree's `.git` as its repository, and none enters a repository inside the worktree.
- An ignored file is no part of the contents, and neither is a pipe or a socket. A `.gitignore` that hides itself is
  refused, and so is anything named `.git` below the top, in any letter case. An ignored folder may hold a repository.
- Some harmless worktrees are refused too, to be safe. One is a new `.gitignore` that another rule hides while its folder
  is not ignored, as the rule `q/*` does to `q/.gitignore` and the rule `q/` does not. Another is a new `.gitignore` in an
  ignored folder that also holds a tracked file: such a folder may hold a repository only deeper down, in a folder with
  no tracked file. A new `.gitignore` in a folder with a line break in its path is refused as well, and so
  is a sparse index with folded folders. A folder that belongs to another account and is closed to this one is refused
  also when it is ignored.
- A step of `take` that fails never makes a worktree look clean. A full disk under `scratch` is answered as `"worktree"`
  or as the read's own failure, though it may not be the worktree's fault.

## Where each call runs

| Call     | Runs                   | Git  | Answers                                                                            |
| -------- | ---------------------- | ---- | ---------------------------------------------------------------------------------- |
| `seed`   | where your store is    | 2.38 | One commit and its files as a pack, `Uint8Array`, with none of the history before. |
| `open`   | where the worktree is  | 2.41 | Nothing: the folder is then a worktree on that commit.                             |
| `take`   | where the worktree is  | 2.41 | The bundle, `Uint8Array`.                                                          |
| `check`  | in your own repository | 2.39 | The `Snapshot`.                                                                    |
| `strays` | where the worktree is  | none | Whether the worktree's repository has something beside `work`, `boolean`.          |

`Git` is the oldest version a call works with. The two sides can have different ones: a bundle or a pack of a newer git
reads on an older one. The image of `@kalfa/container` brings Debian 13's git, 2.47. Where the worktree is, a git older
than 2.41 makes `open` and `take` fail with the read's own failure: they never go on with the attributes of the files in
force.

All but `check` run one fixed `sh` script each, through a `Read` you give. `seed` needs `/usr/bin/env`, `/bin/sh` and git.
The place of the worktree also needs `find`, `sed`, `tr`, `dd`, `sort`, `comm`, `cmp`, and the plain ones such as `cp`,
`cat`, `ls` and `wc`. `strays` alone needs `/usr/bin/env`, `/bin/sh`, `find` and `sed`.

## `Read<E>`

`(args, limit, stdin?) => Effect<Uint8Array, E>`

Runs one program and answers what it printed once it ended with exit code 0. `limit` is `{ bytes, time }`: the most bytes
it may print and the longest it may take. Any other ending fails with your own error, `E`. When the time is up or the call
is interrupted, end the program with `SIGTERM` and give it a moment, so `take` removes its scratch files. Signal the whole process group
and not the shell alone, which waits for its git first. A program killed hard leaves one `kalfa-take-*` folder in `scratch`.

## `seed(read, { store, commit, limit })`

`Effect<Uint8Array, E>`

`store` is the absolute path of the own folder of a bare repository that holds `commit`.

## `open(read, { folder, commit, seed, limit })`

`Effect<void, E>`

`folder` is an absolute path. `folder`, `folder/.git` and `folder/.git/objects` must be there, as real folders. They stay the same folders, with the same
modes. **Everything else in `folder` is removed first**, so it can run again after a stop. Never run it once the program
you do not trust has started.

The worktree has one branch, `work`, and one commit. It has no remote, no login, no name for a commit's author and no path
of your store. The files are byte for byte the commit's: no attribute changes a line end.

## `take(read, { folder, scratch, parent, limit })`

`Effect<Uint8Array, E | Refused>`

`scratch` is the absolute path of a folder outside `folder`. The take makes a repository of its own in it, and removes it after every ending
but a hard kill. It reads the branch `work`, a copy of the index, the objects and every file that is not ignored. `limit.bytes` is the
most bytes of the bundle. It fails `Refused` with `"worktree"` or `"size"`. A worktree can also make a take reach its time
limit, by its size alone. That comes as the read's own failure, so take one that does so again and again as the worktree's
fault, and do not try for ever.

The bundle holds two commits on top of the worktree's own: one with the files of the index, one with the files on disk.

## `check({ bundle, parent, limit })`

`Effect<Snapshot, Refused | GitUnavailable | TimedOut | HistoryTooShort, Repository | FileSystem>`

In this order:

1. The [header](bundle.md) names one ref, `refs/heads/work`, and needs only `parent`.
2. Your repository holds `parent`, and a strict [`fetch`](repository.md#fetch) brings the bundle in. A strict fetch refuses
   an object larger than its limit.
3. The commits are one line on `parent`: each has one parent, the one before it.
4. Each commit's files, sent as whole contents by [`editTree`](repository.md), make that commit's own tree.

`limit` is `{ commits, time }`: the most commits of the worktree, and the longest one check may take from its own start,
else `TimedOut`. Checks run one at a time in a process, and one that waits spends none of its time. The repository's own
[limits](settings.md) hold too. `HistoryTooShort` means your own repository is shallow. A `GitUnavailable` from here holds
no text of git.

It moves no ref. Point one at the last commit to keep it. A check that fails after its fetch can leave objects with no ref
on them, which git removes in time.

## `strays(read, { folder, limit })`

`Effect<boolean, E | Refused>`

`strays` says whether the worktree's repository has a branch, a tag or a stash beside `work`. A snapshot does not show
them. Ask it before you delete a worktree. It reads the refs as files, runs no git, and never answers with a name.

| In `.git`                                                                                                                                       | Answer                      |
| ----------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- |
| Any ref under `refs` but `refs/heads/work`, loose or packed: a branch, a tag, a stash, notes, a replace ref, a remote ref                       | `true`                      |
| A second worktree, also one on no branch                                                                                                        | `true`                      |
| The repository of a submodule: anything in `modules`                                                                                            | `true`                      |
| What git leaves by itself: `HEAD`, `ORIG_HEAD`, `FETCH_HEAD`, the logs, a name that ends with `.lock`, an empty folder                          | `false`                     |
| A `commondir` or a `reftable`, a link in the place of `refs`, `refs/heads`, `packed-refs`, `worktrees` or `modules`, or a folder it cannot read | `Refused` with `"worktree"` |

- Every other program in the worktree should have stopped before you ask: work made after the look is not seen, and a
  branch that is renamed during it can be missed. A ref that
  git only packs meanwhile, as `git gc` does in the background, is not missed.
- A ref counts even when it points at a commit you have. The program wrote it, so nothing is concluded from it, and a
  forgotten empty branch gives `true` too.
- A commit that only the log still names does not count: a deleted branch, or a reset.
- A submodule that was only opened gives `true` too, so a caller that keeps what has strays keeps that worktree. Git
  holds its repository in `.git/modules`, also once its folder is gone, and `strays` does not look whether it has a
  commit of its own.
- A commit that only a ref straight in `.git` names, such as `SAVED_HEAD` or `MERGE_AUTOSTASH`, is not seen.
- `take` can answer for a worktree with a `commondir`, whose refs are in another repository. `strays` refuses it.

## `Snapshot`

`{ commits, index, files }`: the worktree's commits, oldest first and none when it has none, and the `TreeId` of its index
and of its files. Nothing is staged, changed or left over when both are the tree of the last commit, or of `parent` when
there is no commit.

## `Refused`

The tagged error `WorktreeRefused`, with `reason` alone. It holds no path, no message and nothing git said.

| `reason`     | Means                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"worktree"` | It is not a plain worktree on the branch `work`, or git could not read all of it: a `.git`, `objects`, index, ref or `HEAD` that is a link or missing, objects borrowed from elsewhere, a split index, an index with an entry git does not allow, an unfinished merge, anything named `.git` below the top and outside ignored folders, anything in the folder of a submodule, a `.gitignore`, `.gitattributes` or `.gitmodules` that is a pipe or a device, a `.gitignore` that hides itself. |
| `"bundle"`   | The bytes are no bundle of that one ref, or git refused an object in it, or a commit's message is not UTF-8.                                                                                                                                                                                                                                                                                                                                                                                   |
| `"parent"`   | It stands on another commit than `parent`, or your repository lacks `parent`.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `"order"`    | The commits are not in one line, such as a merge.                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `"mode"`     | A commit adds an executable, a renamed one included, changes a file's mode, or adds, changes, replaces or removes a link or a submodule. An executable that stays one may be edited, and may be removed.                                                                                                                                                                                                                                                                                       |
| `"path"`     | A commit has a name that is not UTF-8, or a file in the place of a folder.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `"text"`     | A commit changes a text file with a line that is not UTF-8, before or after.                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `"size"`     | The bundle, the number of commits, a commit, a file or a diff is over its limit.                                                                                                                                                                                                                                                                                                                                                                                                               |

A commit can be refused for several of these. The oldest such commit gives the reason, and in one commit the first of these
does: a name that is not UTF-8 (`"path"`), a submodule (`"mode"`), more files or bytes than a diff may hold (`"size"`), text
that is not UTF-8 (`"text"`), a new executable, a link or a changed mode (`"mode"`), a file larger than one may be (`"size"`), a file in
the place of a folder (`"path"`).
