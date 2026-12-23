# `@kalfa/codehost/local`

A code host kept on one computer. Its branches and patch sets are refs in Git repositories, reached through
`@kalfa/git`'s `Repository`, and its change requests, reviews, review requests, checks, ref rules and queue entries are rows in one SQLite file. It keeps nothing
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

| Export           | Is                                                                                                                                                                                                                                                                                         |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `layer(options)` | `Layer<CodeHost \| CommitWriter \| OpenWriter \| PostCheckWriter \| QueueWriter \| WithdrawWriter \| PatchSets \| Queue \| RefRules \| Reviews, HostUnavailable \| HostUnreadable>`.                                                                                                       |
| `Database`       | A synchronous SQLite the app owns: `run(query, params)` and `transaction(body)`. `@kalfa/ledger/sqlite`'s `fromNodeSqlite` fits it.                                                                                                                                                        |
| `Options`        | `database`, `repositories` (each `Repository` by its path), `writer` (the account every write is made as) and `settings`: the core's values and `pollInterval`.                                                                                                                            |
| `pollInterval`   | The setting `codehost.local.poll-interval`: how long a watch waits before it reads again. Duration text, `1 second` unless set.                                                                                                                                                            |
| `PatchSet`       | One patch set: its `number` and its `commit`.                                                                                                                                                                                                                                              |
| `PatchSetNumber` | Schema for a patch set's number: a whole number above 0.                                                                                                                                                                                                                                   |
| `PatchSets`      | The service whose `read(id)` answers a change request's patch sets, oldest first, or none when the host has no such change request.                                                                                                                                                        |
| `Queue`          | The service of [the queue](#the-queue): `read(id)`, `merged(id)`, `withdrawn(id)` and `merge(repository)`, the stand-in for the host's own merge.                                                                                                                                          |
| `RefRules`       | The service whose `read(repository, target)` answers a target branch's [`RefRule`](values.md#refrule), or none, and whose `set(repository, target, rule)` puts one in place of the one before.                                                                                             |
| `Reviews`        | The service whose `add(id, review, request)` adds a person's review at one of the change request's patch set commits, once for each `request`, whose `saved(request)` answers what a request asked for, or none, and whose `dismiss(id, reviewer)` takes back all of an account's answers. |

`Reviews`, `RefRules.set` and `Queue.merge` trust their caller: they stand in for the host's own page and its own merge.
Never give them to a program.

The layer gives no `CloseWriter` and no `CommentWriter`, so a program that closes or comments does not compile over it.
It fails `HostUnavailable` when the database cannot be read, and `HostUnreadable` when a used file lacks the local
host's tables. A file from before the queue holds the first three alone, and one from before review requests holds all
but `review_requests`: each gains what it lacks as it opens, and keeps its rows. A host from before review requests still
opens a file that has them. An app may keep tables of its own in the same file.

## Where it keeps what

| What                                  | Where                                                                                           |
| ------------------------------------- | ----------------------------------------------------------------------------------------------- |
| A branch                              | `refs/heads/<name>` in its repository.                                                          |
| A patch set                           | `refs/changes/<number>/<set>` in its change request's repository, both decimal, no padding.     |
| A change request, without `newest`    | `changes(repository, number, row)`, the row Effect Schema JSON holding its id.                  |
| A review                              | `reviews(position, repository, number, row)`, the row holding its change request's id.          |
| A check, one of each name on a commit | `checks(position, repository, revision, name, row)`, the row holding its repository and commit. |

A request to add a review is a row of `review_requests(request, row)`, the row holding the request, its change request
and its review. It is written with the review, and `Reviews.dismiss` leaves it.

A target branch's rule is a row of `ref_rules(repository, branch, row)`, and a queue entry one of
`queue_entries(position, request, repository, number, row)`, with the terms its ask came with. A merged entry stays, and
so does one that was taken out, with who did it and under which request.

The tables are made in an untouched file. A row that does not decode, holds a field it should not, or names another
key reads as `HostUnreadable`, never as absence. So does a name under `refs/changes/<number>/` that is no whole number
above 0, a gap in the set numbers, and a set whose commit the repository lacks.

## The rules

- **A host commit** follows the [host commit rule](Write.md), with Git's lease on the branch. After it lands, the host
  catches up every live change request whose source the branch is.
- **Open** refuses a source in another repository (`HostRefused` `denied`) before it writes anything, then needs both
  branches (`NoSuchBranch`), and answers `AlreadyOpen` when a live change request has the same source and target. It
  makes patch set 1 at the source's commit under the next free number, then saves the change request in one transaction
  that checks both again, then catches up. An open that ends before the save leaves at most a
  `refs/changes/<number>/1` that no change request names. A later open at that commit may use it; otherwise the number is
  skipped, so numbers can have gaps. One cut off after the save leaves a change request that reads, also when its source
  branch is deleted.
- **Catching up** reads the last recorded set first and the source branch second, and records the branch's commit as
  the next set only if no ref is there yet. A lost race reads again, three times at most, then fails `HostUnavailable`.
  Every read of a live change request or its patch sets catches up first, so a branch moved with plain Git becomes a
  patch set at the next read.
- **Posting a check** needs the commit in that repository (`NoSuchCommit`) and replaces the check of that name on it, its
  summary too.
- **`Reviews.add`** needs the change request (`NoSuchChangeRequest`), live (`ChangeRequestEnded`), and the review's
  commit one of its patch sets' (`HostRefused` `missing`). It adds one review for one `request`, a name the caller gives
  one ask, across every change request:
  - The same ask under its request again succeeds and adds nothing, whatever became of the review or the change request
    since. So a retry after a lost reply is safe, and a late one never brings back an answer that was taken back.
  - Another ask under a saved request is `HostRefused` `denied`: another change request, answer, commit or account, or
    the same account with another `kind`. A new `name` alone changes nothing.
  - Under a new request, an account whose newest answer on the change request already says the same saves the request and
    adds no second review.
  - A refused ask is not saved, so the same one sent again is judged anew.
- **`Reviews.saved`** answers the change request and the review a request asked for, or none when it was never saved. It
  says that the ask was saved, not that the review still stands: `Reviews.dismiss` changes no answer of it.
- **`Reviews.dismiss`** takes back every answer the account gave on the change request, on every commit, so an older
  approval cannot count again. It needs the change request live, and is `HostRefused` `missing` when the account gave
  no answer there.
- **Reads**: a repository the layer does not hold is `HostRefused` `missing`. Host settings are `HostRefused` `denied`:
  the local host keeps none and never guesses. It holds no issues, so those reads answer none and the empty list.

## The queue

An ask through `CodeHost.QueueWriter` follows the [queue rule](Write.md#the-queue-rule). The host has no merge of its own
running: the app calls `Queue.merge(repository)`.

- **What is judged is what the merge changes.** At the ask the host makes a trial merge on the target branch's commit, and
  at the merge it judges the very commit it then moves the branch to. Each time it reads the change's own paths and those
  the merge changes, since Git's merge follows a rename: when the target branch moved a file into CI, a change to the old
  file needs what a change to CI needs. No ref holds a trial, so `git gc` takes it away in time.
- **`Queue.merge`** merges one entry, the oldest that may merge now, and answers its change request, or none. It judges
  the commit again, by the host's rule as it is then and by the terms of the ask. An entry that may not merge, is in
  conflict or cannot be read stays and keeps no later one waiting. When none merges and one could not be read, `merge`
  fails with that.
- The merge commit has the target branch's commit as its first parent and the entry's commit as its second. A push after
  the ask never merges: the entry keeps its commit, and that commit is no longer the newest.
- **After a crash.** A merge saves its commit in the entry, moves the target branch, then saves the change request as
  merged. When the target branch holds the saved commit, the next `merge` finishes with that same commit and does not
  judge again. When it does not, the next `merge` judges again and may merge nothing. No ref holds the saved commit until
  the target branch moves, so a cleanup or a power cut can take it. Then the target branch cannot hold it either, and the
  next `merge` judges again and makes a new one. A failure from the move on is `WriteMayHaveApplied`.
- **Taking an entry out** follows the [withdraw rule](Write.md#the-withdraw-rule). One that waits is out at once. When its
  merge commit is saved, the Git move may be running, and it can outlive the process that started it. So the ask is
  only noted, and the next `Queue.merge` settles it:
  - The target branch holds the commit: it is merged.
  - The target branch has moved on without it: it is out. The move starts from the commit it saw, so it can no longer
    land.
  - The target branch stands where it stood: the entry goes on, and merges if it still may. If it may not, the ask stays
    `Pending` until the target branch moves.
- **`Queue.withdrawn(id)`** answers every entry of the change request that was taken out, each with its account and
  request, or none when nobody knows them.
- A host from before entries could be taken out cannot read such a row. It fails `HostUnreadable` and merges nothing in
  that repository, so it never merges what was taken out.
- **`Queue.read(id)`** answers the entry that waits, or none.
- **`Queue.merged(id)`** answers the entry the change request was merged from. A `Merged` change request holds the commit
  it was merged as, and its `newest` commit can be a push that came as the merge ran: only the entry says which commit was
  merged. It is none
  when no entry of it merged.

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
set. `codehost.local.merge` is around each `Queue.merge`. None holds a path, a message, a title or an account name.
