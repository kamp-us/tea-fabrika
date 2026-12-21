# `CodeHost`

`CodeHost` is a module of `@kalfa/codehost`'s root: `import { CodeHost } from "@kalfa/codehost"`. It holds the service
that reads, one service for each kind of write, the repository variables service, and `make`. A host's layer gives
them: [the memory host](memory.md) or [GitHub](github.md).

## `CodeHost.CodeHost`

The service that reads. Its one member:

```ts
get: <A>(read: Read.Read<A>) => Effect<A, ReadError>;
```

`get` answers the type its [read](Read.md) carries. Each call has one `codehost.get` [span](spans.md).

## The writers

One service for each kind of [write](Write.md). Each has one member, `write`, which takes a write of its own kind and
of no other.

| Service                       | Kind             | `write` answers                             |
| ----------------------------- | ---------------- | ------------------------------------------- |
| `CodeHost.CommitWriter`       | `"commit"`       | `CommitId`                                  |
| `CodeHost.DeleteBranchWriter` | `"deleteBranch"` | `void`                                      |
| `CodeHost.CommentWriter`      | `"comment"`      | `Comment.Posted`                            |
| `CodeHost.OpenWriter`         | `"open"`         | `ChangeRequest.Draft \| ChangeRequest.Open` |
| `CodeHost.CloseWriter`        | `"close"`        | `ChangeRequest.Closed`                      |
| `CodeHost.CloseNoteWriter`    | `"closeNote"`    | `Comment.Posted`                            |
| `CodeHost.PostCheckWriter`    | `"postCheck"`    | `Check.Check`                               |

A host that does not offer a kind gives no writer for it, so a program that writes that kind over it keeps the writer
as a requirement and does not compile. Over two hosts' layers composed, each kind's writer is the one the host that
gave it made. A writer never retries. Every writer a host gives is frozen.

The delete branch writer checks the exact branch against the expected commit. A missing or changed branch
returns `RefMoved` with the observed commit or none. [GitHub](github.md#branch-deletion) takes two calls.

## `CodeHost.RepositoryVariables`

Reads and writes a repository's variables. Only `CodeHostGitHub.repositoryVariables(grant)` gives it, and only through
a grant that opens `putRepositoryVariable` on that repository.

| Member                                | Answers                                                         | Fails        |
| ------------------------------------- | --------------------------------------------------------------- | ------------ |
| `read({ repository, name })`          | `Option<Redacted<string>>`: none when there is no such variable | `ReadError`  |
| `create({ repository, name }, value)` | `void`                                                          | `WriteError` |
| `update({ repository, name }, value)` | `void`                                                          | `WriteError` |

A grant that does not open `putRepositoryVariable` on the repository, or one that has run out, fails `HostRefused`
with reason `grant` or `expired`, and nothing is sent.

## `CodeHost.make`

```ts
make(reads: Read.Reads, settings: Settings.Values): CodeHost["Service"]
```

Wraps an adapter's reads into the service, with the span and the list limit. For this package's own adapters.
