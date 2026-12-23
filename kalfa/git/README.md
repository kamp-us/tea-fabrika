# @kalfa/git

Read and write a git repository that has no working copy, with Effect. One service, `Repository`, reads commits, refs,
files and diffs, writes a commit from an edit, moves a ref only from where the caller saw it, merges, rebases, squashes
and fetches. Two adapters answer it, one by running the git binary and one from a plain value in memory, and one suite of
laws holds them to the same answers. A call never guesses: it fails with a typed error instead.

```ts
import * as CommitEdit from "@kalfa/git/CommitEdit";
import * as Repository from "@kalfa/git/Repository";
import { Effect, Option } from "effect";

const adopt = Effect.gen(function* () {
  const repo = yield* Repository.Repository;
  const [tip] = yield* repo.readRefs(main); // [{ name, commit }], or [] when there is no main
  if (tip === undefined) return;
  const commit = yield* CommitEdit.commitEdit({
    parent: tip.commit,
    changes,
    message: "Use port 4000\n",
    author,
  });
  yield* repo.moveRef({ ref: main, from: Option.some(tip.commit), to: commit.id }); // RefMoved if main moved meanwhile
});
```

## Install

```sh
npm install @kalfa/git effect
```

The package needs `effect` as a peer, 4.2 or newer. It imports only `effect`, never a Node module, and its build checks
that. To run git, `@kalfa/git/process` needs your platform's Effect `ChildProcessSpawner` and `FileSystem`, and git 2.38
or newer on the machine, 2.40 to merge. On Node, add `@effect/platform-node` and provide its `NodeServices.layer`:

```sh
npm install @effect/platform-node
```

The other entry points need nothing more.

## Entry points meant for outside use

| Import                                                     | What it gives                                                                                                                                          |
| ---------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `@kalfa/git/Repository`                                    | The `Repository` service, its errors and the `Edit` type.                                                                                              |
| `@kalfa/git/CommitId`, `/Ref`, `/Commit`, `/Tree`, `/Diff` | The values the calls take and answer: commit ids, ref and branch names, commits and signatures, paths and modes, diffs and patch ids.                  |
| `@kalfa/git/CommitEdit`                                    | `commitEdit`, which commits an edit, `readEdit`, which reads a commit back as one, and `check`, which refuses the paths git refuses, for another host. |
| `@kalfa/git/MergeCommit`                                   | `mergeCommit`, which writes a merge commit.                                                                                                            |
| `@kalfa/git/Remote`, `/Credentials`                        | What a fetch reads from, and the credential service it asks.                                                                                           |
| `@kalfa/git/Bundle`                                        | `header`, which reads what a bundle's first bytes say it needs and holds, before a fetch of it.                                                        |
| `@kalfa/git/Worktree`                                      | `seed`, `open`, `take` and `check`: a private worktree for a program you do not trust, and its exact contents.                                         |
| `@kalfa/git/Settings`                                      | The limits and the committer every adapter takes.                                                                                                      |
| `@kalfa/git/process`                                       | The adapter that runs the git binary on a bare repository.                                                                                             |
| `@kalfa/git/memory`                                        | The adapter that holds a repository in memory, for tests.                                                                                              |

`check` of `Worktree` runs one at a time in a process. Its `limit.time`, which the caller gives, is the longest one check
may take.

The laws every adapter passes are not published. `internal/` and test files are private.

## Documentation

- [Tutorial](docs/tutorials/index.md): make your first commit with no working copy, then watch a stale branch move be
  refused.
- [How-to guides](docs/how-to/index.md): turn text into names, write an edit, handle a refusal, check an edit for another
  host, open a repository, test in memory, fetch, read files and diffs, land a branch.
- [Reference](docs/reference/index.md): every call, value, setting, error and span of the entry points above, and where
  the two adapters differ.
- [Explanation](docs/explanation/index.md): why one service with two adapters, how the git adapter pins git, and how
  rebase and squash differ from `git rebase`.
