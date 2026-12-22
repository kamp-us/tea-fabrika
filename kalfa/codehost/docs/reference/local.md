# `@kalfa/codehost/local`

A code host kept on one computer. Its branches and patch sets are refs in Git repositories, reached through
`@kalfa/git`'s `Repository`, and its change requests, reviews and checks are rows in one SQLite file. It keeps nothing
in memory, so a process that opens the same files sees the same host, and a restart is a reopen.

```ts
import * as Local from "@kalfa/codehost/local";

const host = Local.layer({
  database,
  repositories: new Map([[repository, git]]),
  writer,
  settings,
});
```

## Exports

| Export           | Is                                                                                                                                                              |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layer(options)` | `Layer<CodeHost \| CommitWriter \| OpenWriter \| PostCheckWriter \| PatchSets \| Reviews, HostUnavailable \| HostUnreadable>`.                                  |
| `Database`       | A synchronous SQLite the app owns: `run(query, params)` and `transaction(body)`. `@kalfa/ledger/sqlite`'s `fromNodeSqlite` fits it.                             |
| `Options`        | `database`, `repositories` (each `Repository` by its path), `writer` (the account every write is made as) and `settings`: the core's values and `pollInterval`. |
| `pollInterval`   | The setting `codehost.local.poll-interval`: how long a watch waits before it reads again. Duration text, `1 second` unless set.                                 |
| `PatchSet`       | One patch set: its `number` and its `commit`.                                                                                                                   |
| `PatchSetNumber` | Schema for a patch set's number: a whole number above 0.                                                                                                        |
| `PatchSets`      | The service whose `read(id)` answers a change request's patch sets, oldest first, or none when the host has no such change request.                             |
| `Reviews`        | The service whose `add(id, review)` adds a person's review at one of the change request's patch set commits. It trusts its caller.                              |

The layer gives no `CloseWriter` and no `CommentWriter`, so a program that closes or comments does not compile over it.
It fails `HostUnavailable` when the database cannot be read, and `HostUnreadable` when a used file lacks the local
host's three tables. An app may keep tables of its own in the same file.

## Where it keeps what

| What                                  | Where                                                                                           |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A branch                              | `refs/heads/<name>` in its repository.                                                          |
| A patch set                           | `refs/changes/<number>/<set>` in its change request's repository, both decimal, no padding.     |
| A change request, without `newest`    | `changes(repository, number, row)`, the row Effect Schema JSON holding its id.                  |
| A review                              | `reviews(position, repository, number, row)`, the row holding its change request's id.          |
| A check, one of each name on a commit | `checks(position, repository, revision, name, row)`, the row holding its repository and commit. |

The tables are made only in an untouched file. A row that does not decode, holds a field it should not, or names another
key reads as `HostUnreadable`, never as absence. So does a name under `refs/changes/<number>/` that is no whole number
above 0, a gap in the set numbers, and a set whose commit the repository lacks.

## The rules

- **A host commit** follows the [host commit rule](Write.md), with Git's lease on the branch. After it lands, the host
  catches up every live change request whose source the branch is.
- **Open** refuses a source in another repository (`HostRefused` `denied`) before it writes anything, then needs both
  branches (`NoSuchBranch`), and answers `AlreadyOpen` when a live change request has the same source and target. It
  makes patch set 1 at the source's commit under the next free number, then saves the change request in one transaction
  that checks both again, then catches up. An open cut off before the save leaves no change request, at most a
  `refs/changes/<number>/1` that none names: the same open sent again uses it, or skips its number if the branch has
  moved. One cut off after the save leaves a change request that reads, also when its source branch is deleted. So
  numbers can have gaps.
- **Catching up** reads the last recorded set first and the source branch second, and records the branch's commit as
  the next set only if no ref is there yet. A lost race reads again, three times at most, then fails `HostUnavailable`.
  Every read of a live change request or its patch sets catches up first, so a branch moved with plain Git becomes a
  patch set at the next read.
- **Posting a check** needs the commit in that repository (`NoSuchCommit`) and replaces the check of that name on it.
- **`Reviews.add`** needs the change request (`NoSuchChangeRequest`), live (`ChangeRequestEnded`), and the review's
  commit one of its patch sets' (`HostRefused` `missing`).
- **Reads**: a repository the layer does not hold is `HostRefused` `missing`. Host settings are `HostRefused` `denied`:
  the local host keeps none and never guesses. It holds no issues, so those reads answer none and the empty list.

## Watches

`CodeHost.watch` reads the files at once, then again `codehost.local.poll-interval` after each answer, while the caller
pulls. A read of a change request catches up first, so a branch moved with plain Git reaches a watcher within one
interval. A read is cheap, so the default is one second.

## Failures

Git failing before a ref moves is `HostUnavailable`; Git failing in a host commit's move is `WriteMayHaveApplied`. A
commit or file too large is `HostRefused` `denied`; a parent Git cannot read is `HostUnreadable`. A throw of the
database is `HostUnavailable`, and a transaction that throws writes nothing.

## Spans

`codehost.local.store` around each database call, `codehost.local.catchUp` around each catch-up, and
`codehost.local.record` after a host commit, with `kalfa.codehost.local.recorded` saying whether it recorded a patch
set. None holds a path, a message, a title or an account name.
