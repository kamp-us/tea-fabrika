# Adapters

Two layers provide the `Repository` service. Both pass the same laws.

## `@kalfa/git/process`

```ts
ProcessRepository.layer({ path, settings });
// Layer<Repository, GitTooOld | NoRepository | GitUnavailable | TimedOut, ChildProcessSpawner | FileSystem>
```

Runs the git binary on the bare repository at `path`. The program provides Effect's `ChildProcessSpawner` and
`FileSystem`, such as `@effect/platform-node`'s `NodeServices.layer`.

- Building it runs `git version` and fails `GitTooOld` below 2.39, then `git rev-parse --absolute-git-dir` and fails
  `NoRepository` when `path` holds no repository. Its span is `git.open`, with `kalfa.git.version`.
- Every call works on 2.39. That is the oldest because `patchId` asks `git patch-id --verbatim`, which came in it. Below 2.40 a merge runs another command and answers the same. `rebase` asks `git replay` on
  git 2.44 or newer; `squash` always takes the merge path.
- Below 2.40 a merge needs three things that a newer git does not. It starts in `/`, so each entry of `PATH` must be a
  full path. The repository's full path must be text with no line break. And the process must be able to write in the git
  directory, for the small file it makes. Without one of them the merge fails `GitUnavailable`, except that a `PATH` with
  a relative entry before a full one can run another git than the one the layer opened on.
- Every command runs with `--git-dir`, no replacement objects, no hooks, no config of the machine, and only `PATH` (read
  once, through `Config`) and a pinned set of variables.
- Once it has opened, it removes each leftover `kalfa-fetch-*` folder, of a fetch or of a merge on git before 2.40, in the git directory that is `limits.stale` old or
  older, by its mtime. That sweep never fails the layer and never waits past one `limits.kill`. Its span is
  `git.sweep`.

```ts
ProcessRepository.check({ limits });
// Effect<void, GitTooOld | GitUnavailable | TimedOut, ChildProcessSpawner>
```

Asks whether a layer would open on this git, before there is a repository. It runs `git version` and nothing else, and its
answer is the open's own. It takes the limits `bytes`, `time` and `kill`. Its span is `git.check`, with
`kalfa.git.version`.

How it pins git, and why, is in [the git adapter](../explanation/git-adapter.md).

## `@kalfa/git/memory`

```ts
MemoryRepository.layer(store, settings, remotes);
// Layer<Repository | MemoryStore, never, Digest>
```

Holds a repository as a plain value. A commit's id and a tree's id are computed as git computes them, so the same commit
with the same files has the same id here and in a real repository. The layer needs Effect's `Digest`, from
`effect/crypto/Digest` (`Digest.layerWebCrypto`) or `@effect/platform-node/NodeCrypto` (`NodeCrypto.layerDigest`).
`remotes` is optional.

| Export                  | Is                                                                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Store`                 | `{ commits, trees, blobs, refs, shallow }`, each a `ReadonlyMap` or `ReadonlySet`.                                                                                                                                                                                            |
| `File`                  | `{ mode, content }`: a file to put in a tree, its bytes kept exactly and never read as text.                                                                                                                                                                                  |
| `empty`                 | A store with nothing in it but git's empty tree.                                                                                                                                                                                                                              |
| `tree(store, files)`    | `Effect<{ store, id }, BadStore, Digest>`. Puts a `Map<Path, File>` in a store and answers the tree's id. Two paths with the same bytes share one blob. A path that is a folder of another fails `path-conflict`, and the store is as it was. No files give git's empty tree. |
| `commit(fields)`        | `Effect<Commit, never, Digest>`. Builds a commit from `{ tree, parents, author, committer, message }` and computes its id. It does not put it in a store.                                                                                                                     |
| `add(store, commit)`    | `Result<Store, BadStore>`. Puts a commit in a store. Its parents must be there (`missing-parent`), unless it is one of the store's shallow commits, and its tree must be (`missing-tree`).                                                                                    |
| `point(store, ref, id)` | `Result<Store, BadStore>`. Points a ref at a commit of the store. The commit must be there (`missing-commit`) and no ref may be in the way (`ref-conflict`).                                                                                                                  |
| `Remotes`               | `{ names, stores }`: each remote name to a URL, and each URL to an `Effect<Store>`, read as it is at each fetch.                                                                                                                                                              |
| `MemoryStore`           | Service `{ get, set }` that reads and replaces the layer's store, so a test can move a ref between two calls.                                                                                                                                                                 |
| `layer`                 | The layer above.                                                                                                                                                                                                                                                              |
| `BadStore`              | Tagged error `{ reason }`.                                                                                                                                                                                                                                                    |

Each call reads the store as it is then, and a write is one step on the store, so two writes never interleave. A fetch
copies what the store lacks from the remote's store. It has no tags and no transport.

## Where the two differ

The memory adapter is stricter than git, never looser.

**Merges.** The memory adapter merges by whole file. For each path it compares the entries (mode and blob) of the merge
base, ours and theirs: if ours and theirs are the same, that is the answer; if theirs is the base's, ours is; if ours is
the base's, theirs is; else the path conflicts. A merged path that is a folder of another merged path conflicts on both.
So, where git merges and memory conflicts:

1. Both sides change one file in places that do not overlap: git merges the lines.
2. One side changes a file's mode and the other its content: git takes both.
3. Renames: one side moves a file while the other changes it, or adds a file to a folder the first side moved. git
   follows the rename; memory sees a change against a delete.
4. A file on one side where the other has a folder: git moves the file to a new name and conflicts; memory conflicts on
   both paths and writes no tree.
5. A `.gitattributes` file with a merge driver or text rules: a newer git may read it from the trees.

Each of these holds for every commit of a `rebase` and a `squash` too. And `$GIT_DIR/info/attributes` with a merge driver
steers git in a bare repository, and nothing pins it; the memory adapter reads none.

**Diffs.** When a block of changed lines can be shown more than one smallest way, `/process` shows git's lines (git also
moves a block by its indent heuristic) and `/memory` the lines of its own Myers diff. git may read a `.gitattributes`
file and call a text file binary; `/memory` uses only the NUL rule. Patch ids from the two never match.

**Strict fetches.** The memory adapter holds commits, trees and files as parsed values, so no malformed object. A `fetch` with
`strict: true` can fail `FetchFailed` for one on git only.

**Trees.** The memory adapter holds no submodule: `readFile` at or below one fails `NotAFile` with `holds: "submodule"`
on git only. A `Path` is text, so the memory adapter holds no name that is not UTF-8; git can, and `readFile` never
matches a `Path` to such a name. A name that is not UTF-8 beside an edit survives byte for byte on git. Trees git wrote
in an odd form (a zero-padded mode, an unsorted folder) keep that form on git where no change touches them, and a
changed folder is written again in git's normal form; the memory adapter holds only normal trees.
