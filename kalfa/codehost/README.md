# @kalfa/codehost

Read a change request from a code host. The package so far holds the service and its reads, the words a change request is made of, a host
held in memory, and the laws every host adapter passes. Writes, reviews and checks come in later tickets of the same parent
(https://github.com/kamp-us/tea-fabrika/issues/1950). The words are in [`GLOSSARY.md`](./GLOSSARY.md).

It imports `@kalfa/git` (for a commit id and a branch name) and `@kalfa/config` (for its one setting), no other package of this repository,
no Node module and no telemetry. It records nothing: a read is asked and answered, and no read or error is stored. It never casts a type.

## Read

```ts
import { ChangeRequest, CodeHost, Read } from "@kalfa/codehost";
import * as MemoryHost from "@kalfa/codehost/memory";
import { Effect } from "effect";

const program = Effect.gen(function* () {
  const host = yield* CodeHost.CodeHost;
  const one = yield* host.get(Read.Read.changeRequest(id)); // Option<ChangeRequest>
  const open = yield* host.get(
    Read.Read.changeRequests(repository, new ChangeRequest.Filter({ states: ["Draft", "Open"] })),
  ); // ReadonlyArray<ChangeRequest>, ordered by number
  return { one, open };
}); // Effect<..., HostUnavailable | HostRefused | HostUnreadable | TooMany, CodeHost>

MemoryHost.layer(MemoryHost.empty, values); // Layer<CodeHost | MemoryHost>
```

- **A read is a value** (`Read<A>`), and `get` gives back the type its read carries. Only the constructors of `Read` make one, so a caller cannot
  hand `get` a made-up answer type. A sixth kind of read is one more constructor of the same shape.
- **A change request** is a `Draft`, `Open`, `Merged` or `Closed`, told apart by `_tag`. Only a `Merged` holds the commit it was merged as. Its
  `id` is a `ChangeRequestId` (a `RepositoryPath` and a number), its source branch says which repository it is in, its target branch sits in
  the id's repository, and its author is a `HostAccount`, equal to another by the host's numeric id and never by its name. A `description`
  the host has none of is the empty text.
- **A repository path** such as `kamp-us/tea-fabrika` is two parts or more, kept exactly as written, letter case included: this package does
  not know that a host may read two cases as one repository, so an adapter builds each id from the path it was asked, never from the host's
  own spelling.
- **Failures.** `HostUnavailable` (the host could not answer now), `HostRefused` (it said no), `HostUnreadable` (an answer this package cannot
  read, or one that is not about what was asked) and `TooMany` (a list longer than the limit, never cut). None ever means "empty".
- **The core checks every answer.** An answer for another id, a list item of another repository, or one the filter does not pass, is
  `HostUnreadable`. A list is counted against `codehost.list.most` and ordered by number, so every adapter fails the same way and the same
  answer is equal.
- **One span, `codehost.get`,** with `kalfa.codehost.read`, `kalfa.codehost.repository` and, by the read, `vcs.change.id`,
  `kalfa.codehost.found`, `vcs.change.state` (`wip`, `open`, `merged`, `closed`) and `kalfa.codehost.count`. No title, description or account is
  ever an attribute.
- **`codehost.list.most`** is the one setting: the most change requests one list read gives, 500 at first.

## An adapter's side

```ts
import { CodeHost, Read } from "@kalfa/codehost";

// One typed function for each kind of read. No switch on a kind, and no cast.
const reads: Read.Reads = {
  changeRequest: (id) => /* Effect<Option<ChangeRequest>, ReadError> */,
  changeRequests: (repository, filter, most) => /* Effect<ReadonlyArray<ChangeRequest>, ReadError> */,
};

CodeHost.make(reads, values); // CodeHost["Service"], with the span, the limit and the guards
```

`most` lets an adapter stop paging past `most` and one. The core still counts, so an adapter that forgets cannot give a long list.

## The memory host

`@kalfa/codehost/memory` is a host as a plain value (`Host`), pure functions over it that give a `Result` (`add`, `change`, `fail`, `answer`)
and one service, `MemoryHost`, whose `get` reads the host and whose `update` takes one step on it. A step that fails changes nothing. The
controls sit on `MemoryHost` and never on `CodeHost`, so product code cannot call them. It answers every change request exactly as held and
gives an empty list for a repository it holds nothing for.

## The laws every adapter passes

```ts
import * as CodeHostTest from "@kalfa/codehost/test";

CodeHostTest.suite("my host", { host, change, fail }, { runs: 100, timeout: 60_000 });
```

`/test` loads `@effect/vitest`, which is an optional peer. A `Subject` says how to make a host that holds some change requests, how the host
changes one as a person would, and how one kind of read is made to fail. The suite (C1 to C7) reads one change request and a list, the limit,
filters, failures, a change and the span, on every class of change request.
