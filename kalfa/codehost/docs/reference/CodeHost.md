# `CodeHost`

`CodeHost` is a module of `@kalfa/codehost`'s root: `import { CodeHost } from "@kalfa/codehost"`. It holds the service
that reads, one service for each kind of write, the repository variables service, `Watching` and `make`. A host's
layer gives them: [the memory host](memory.md), [GitHub](github.md) or [the local host](local.md).

## `CodeHost.CodeHost`

The service that reads. Its two members:

```ts
get: <A>(read: Read.Read<A>) => Effect<A, ReadError>;
watch: <A>(read: Read.Read<A>) => Stream<A, ReadError>;
```

`get` answers the type its [read](Read.md) carries. Each call has one `codehost.get` [span](spans.md).

`watch` keeps a read open. It gives the answer now, then each answer that differs from the last one given, by
`Equal.equals`, until the caller stops or a read fails. Every read works, each with its own answer type.

- A failed read ends the watch with the error `get` gives. A later pull of the same stream fails the same way. A watch
  never retries: start a new one.
- Each caller that runs the stream starts its own watch, at its own place.
- The memory host gives every change. GitHub and the local host read again after each interval, so a change that comes
  and goes between two reads is never given, and two changes inside one interval give only the later one.
- A polled host reads only while the caller pulls. A caller that stops pulling for a while gets one fresh answer when
  it pulls again, not the ones it missed.
- Each watch has one `codehost.watch` span for its whole life. A polled watch makes no `codehost.get` span per read.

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
| `CodeHost.QueueWriter`        | `"queue"`        | `ChangeRequest.QueueEntry`                  |
| `CodeHost.WithdrawWriter`     | `"withdraw"`     | `ChangeRequest.Withdrawal`                  |

A host that does not offer a kind gives no writer for it, so a program that writes that kind over it keeps the writer
as a requirement and does not compile. Over two hosts' layers composed, each kind's writer is the one the host that
gave it made. A writer never retries. Every writer a host gives is frozen.

The delete branch writer checks the exact branch against the expected commit. A missing or changed branch
returns `RefMoved` with the observed commit or none. [GitHub](github.md#branch-deletion) takes two calls.

The queue writer asks a host to merge a change request by itself, and never merges one. The withdraw writer takes such an
entry out again. Today only [the local host](local.md#the-queue) gives them.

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

## `CodeHost.Watching`

How a host gives a watch its answers. A plain value with two forms:

| Form                                | Made by                          | Means                                                                                                       |
| ----------------------------------- | -------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `{ _tag: "Polled", every, wakes? }` | `Watching.Polled(every, wakes?)` | The host is read at once, then again `every` after each answer is read. With `wakes`, a wake reads at once. |
| `{ _tag: "Pushed", changes }`       | `Watching.Pushed(changes)`       | `changes(read)` gives one answer for each change of the host, in order.                                     |

With `wakes`, a `Read.Wakes`, each watch subscribes to its read's wakes when it starts. A wake ends the wait at once,
and the next wait starts after that read. Many wakes before a read are one read, a wake during a read makes one more
read right after it, and nothing is read while the caller does not pull. When the wakes end, the wait is `every`
alone.

`make` drops an answer equal to the one before, for both forms.

## `CodeHost.make`

```ts
make(reads: Read.Reads, settings: Settings.Values, watching: Watching): CodeHost["Service"]
```

Wraps an adapter's reads into the service, with the spans, the list limit and the watch. For this package's own
adapters.
