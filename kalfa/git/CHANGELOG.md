# @kalfa/git

## 0.2.0

### Minor Changes

- f50cf02: The git adapter needs Git 2.39 or newer. A layer no longer opens on Git 2.38: it fails with `GitTooOld`, `needs: "2.39"`, since `patchId` always needed 2.39. Every call now works on Git 2.39, merges included, with the answer a newer Git gives: `mergeTrees`, `rebase`, `squash` and `mergeCommit` no longer fail with `GitTooOld` there. The new `check` asks whether a layer would open on this computer's Git before there is a repository. On every Git a merge now starts in `/`, so no `.gitattributes` in the folder your program started in can change it: each entry of `PATH` must be a full path, and the repository's full path must have no line break.
- 0923e25: `CommitEdit.readChanges` tells which files a commit changes on another one, and fails with `NeedsMode` when an edit cannot carry them. It reads no file, so you can refuse a commit before you read its files with `CommitEdit.readEdit`.
- a7d2f64: `Repository.readFiles` reads many files of one commit in one call, so 300 files no longer take a few git commands each. `CommitEdit.readEdit` reads a commit as an `Edit`: each file it changes on another commit, whole. It fails with the new `NeedsMode` when the commit adds an executable, changes a mode or touches a link, since an edit cannot carry that. An adapter of your own needs a `readFiles` too.
- d7f9e32: `RefMoved` holds `at`, where the ref was when the move was refused, none when it was gone. Both adapters fill it. Code that makes a `RefMoved` must now give `at`.
- 7b57dcb: `fetch` takes `strict: true`: git then checks each object the fetch brings before any is added, and an object it refuses, such as a tree with a `.git` entry, fails `FetchFailed` and adds nothing. So does an object that git needs more than 256 MiB of memory at once for. A fetch without it asks for neither. The new entry point `@kalfa/git/Bundle` has `header`, which reads from a bundle's first bytes the one commit it needs and the commit of the one ref asked for, and refuses any other header with `BadHeader`. An adapter's own raw `fetch` is now given `strict`.
- fe11b56: `Worktree.PATH` names the folders where a worktree's scripts look for `git`. Check the Git found there before you call `Worktree.seed`, since it can be another one than your own `PATH` finds.
- 14910c5: `strays` of `@kalfa/git/Worktree` says whether a worktree's repository has a branch, a tag, a stash or any other ref under `refs` beside `work`, a second worktree or the repository of a submodule. A snapshot does not show them, so ask it before you delete a worktree. It reads the refs as files, runs no git and never answers with a name. It does not see a ref straight in `.git`, such as `MERGE_AUTOSTASH`, or work made after it looked, so stop the programs in the worktree first. It fails `Refused` with `worktree` when the refs may be somewhere else or could not be read.
- 83a443f: The new entry point `@kalfa/git/Worktree` gives a program you do not trust a private worktree and takes its exact contents back out. `seed` and `open` put one commit into a prepared folder, with no older history, no remote and no login. `take` reads the commits, the index and the files as one bundle and runs no hook, filter or other program the worktree names. `check` brings that bundle into your repository by a strict fetch and answers a `Snapshot`, or fails `Refused` with a reason and no text of the worktree. The reason tells a new executable, a changed mode, a link or a submodule (`mode`), a name (`path`) and text that is not UTF-8 (`text`) apart.

### Patch Changes

- 88b203a: The JSON Schema of a commit id, a tree id, a blob id and a patch id now shows its pattern, `^[0-9a-f]{40}$`. The accepted values are the same.
- 43469a3: The docs of `Worktree.open` say when a folder may be filled again: between two turns, while none runs, where nothing is taken back out of it.
- 6c2c9a8: `seed` of `@kalfa/git/Worktree` works on git 2.38 and newer. `open` and `take` go on needing git 2.41, where the worktree is.

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.

## 0.1.0

### Minor Changes

- 7e42b7d: First release: read and write a git repository with no working copy. The `Repository` service and its values, the
  commit edit and merge helpers, fetch with credentials, and two adapters: `/process`, which runs git, and `/memory`.

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
