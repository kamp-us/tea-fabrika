# Reference

The facts of the package, for looking up while you work. Each page mirrors one entry point or one set of rules.

## The entry points

| Import                                                     | Page                                                    | Holds                                                                                                                 |
| ---------------------------------------------------------- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `@kalfa/git/Repository`                                    | [`Repository`](repository.md)                           | The service and every call: what it answers, what it fails, in what order. `Edit`, `make`.                            |
| `@kalfa/git/CommitId`, `/Ref`, `/Commit`, `/Tree`, `/Diff` | [Values](values.md)                                     | The values the calls take and answer: ids, ref and branch names, commits, signatures, paths, modes, diffs, patch ids. |
| `@kalfa/git/MergeCommit`, `/CommitEdit`                    | [`MergeCommit` and `CommitEdit`](commit-helpers.md)     | `mergeCommit`, `commitEdit`, `readEdit` and `check`.                                                                  |
| `@kalfa/git/Remote`, `/Credentials`                        | [`Remote` and `Credentials`](remote-and-credentials.md) | What a fetch reads from, the URLs it takes, and the credential service.                                               |
| `@kalfa/git/Bundle`                                        | [`Bundle`](bundle.md)                                   | `header`, which reads a bundle's header, and what it takes.                                                           |
| `@kalfa/git/Worktree`                                      | [`Worktree`](worktree.md)                               | `seed`, `open`, `take`, `check`, `strays`: a private worktree for a program you do not trust, and its exact contents. |
| `@kalfa/git/Settings`                                      | [`Settings`](settings.md)                               | The limits and the committer every layer takes.                                                                       |
| `@kalfa/git/process`, `/memory`                            | [Adapters](adapters.md)                                 | The two layers, the memory store's builders, and where the two adapters differ.                                       |

## The rules every entry point shares

- [Errors](errors.md): every tagged error, its fields and what it means.
- [Spans](spans.md): each call's span and its attributes.

## Not for outside use

The laws every adapter passes, `internal/` and test files are private: they are not entry points.
