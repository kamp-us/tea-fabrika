# Writes

A write is a change to the host as a value. Its kind gives its ask, its answer and its failures. This page covers
`Write`, the `HostCommit` rule, and the calls that make a write for you: `ChangeRequests` and `Check.postCheck`. All are
modules of `@kalfa/codehost`'s root.

## `Write.Write`

The constructors, frozen:

| Constructor                                            | Makes                   | Runs through                  |
| ------------------------------------------------------ | ----------------------- | ----------------------------- |
| `commit(ask: HostCommit.HostCommit)`                   | `Write<"commit">`       | `CodeHost.CommitWriter`       |
| `deleteBranch(repository, branch, expected)`           | `Write<"deleteBranch">` | `CodeHost.DeleteBranchWriter` |
| `comment(on: Comment.Target, text: Comment.Text)`      | `Write<"comment">`      | `CodeHost.CommentWriter`      |
| `open(repository, ask: ChangeRequest.OpenAsk)`         | `Write<"open">`         | `CodeHost.OpenWriter`         |
| `close(id)`                                            | `Write<"close">`        | `CodeHost.CloseWriter`        |
| `closeNote(id, note: Comment.Text)`                    | `Write<"closeNote">`    | `CodeHost.CloseNoteWriter`    |
| `postCheck(repository, commit, post: Check.CheckPost)` | `Write<"postCheck">`    | `CodeHost.PostCheckWriter`    |
| `queue({ request, change, expected, terms })`          | `Write<"queue">`        | `CodeHost.QueueWriter`        |
| `withdraw({ request, change, commit, entry })`         | `Write<"withdraw">`     | `CodeHost.WithdrawWriter`     |

A write holds its own copy of its ask, read once through the kind's Schema, so an ask the Schema refuses throws. It is
frozen when made. A commit write copies each byte array of its changes, and hands each adapter call a fresh
copy, so neither the caller nor an adapter can change what a later call asks. Its members:

| Member             | Is                                                    |
| ------------------ | ----------------------------------------------------- |
| `name`             | The kind, a `Write.Name`.                             |
| `attributes`       | The span attributes of the ask, a `Write.Attributes`. |
| `answered(answer)` | The span attributes of an answer.                     |

None of the three holds a path, a message, comment text, a check name, a check summary or file content, nor a queue
ask's request or terms, nor a withdrawal's requests or the account that took an entry out.

## The kinds

Every write can fail `WriteError`: `HostUnavailable`, `HostRefused` or `WriteMayHaveApplied` ([errors](errors.md)).

| Kind             | Answers                                     | Also fails                                                                                          |
| ---------------- | ------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `"commit"`       | `CommitId`                                  | `NoSuchCommit`, `NotAFile`, `PathInTheWay`, `NoChange`, `RefMoved`, `RefInTheWay`, `HostUnreadable` |
| `"deleteBranch"` | `void`                                      | `RefMoved`, `HostUnreadable`                                                                        |
| `"comment"`      | `Comment.Posted`                            | `HostUnreadable`                                                                                    |
| `"open"`         | `ChangeRequest.Draft \| ChangeRequest.Open` | `AlreadyOpen`, `NoSuchBranch`                                                                       |
| `"close"`        | `ChangeRequest.Closed`                      | `NoSuchChangeRequest`, `ChangeRequestEnded`                                                         |
| `"closeNote"`    | `Comment.Posted`                            | `NoSuchChangeRequest`, `HostUnreadable`                                                             |
| `"postCheck"`    | `Check.Check`                               | `NoSuchCommit`                                                                                      |
| `"queue"`        | `ChangeRequest.QueueEntry`                  | `NotReady`, `AlreadyQueued`, `EntryWithdrawn`, `NoSuchChangeRequest`, `ChangeRequestEnded`          |
| `"withdraw"`     | `ChangeRequest.Withdrawal`                  | `NoSuchChangeRequest`                                                                               |

The types: `Write.Name` is the kinds; `Write.Answer<K>` and `Write.Failure<K>` give a kind's answer and its own
failures; `Write.Writer<K>` is `{ write: (write: Write<K>) => Effect<Answer<K>, Failure<K> | WriteError> }`.

## The host commit rule

`HostCommit.HostCommit` is `{ repository, on, changes, message }`. `on` is `HostCommit.OnBranch({ branch, parent })`, a
branch at `parent` now, or `HostCommit.NewBranch({ branch, parent })`, a branch that does not exist yet. `changes` is
git's `Edit`: each path to new bytes or `"absent"`. `message` is not empty and holds no NUL.

Every host follows one rule, in this order:

1. `on.parent` is a commit of `repository`, else `NoSuchCommit`. A commit held only in another repository is not one.
2. Each changed path is one git's `CommitEdit.check` accepts over the parent's files: `NotAFile`, then `PathInTheWay`,
   each naming the first path by UTF-8 bytes.
3. The files after the edit are the parent's with each change applied. A replaced file keeps its mode, a new file is
   `100644`, a folder left with no file goes, and `"absent"` on a path that holds nothing is no change. The same files
   as the parent's, an empty edit included, is `NoChange`.
4. For `OnBranch`, the branch is at `parent`, else `RefMoved`. For `NewBranch`, the branch does not exist, else
   `RefMoved`, and no branch is in its way, else `RefInTheWay`.
5. One new commit with the one parent `parent`, those files and the message byte for byte. The branch points at it,
   and the write answers its id.

Steps 1 to 4 change nothing when they fail. These failures are `@kalfa/git`'s own errors. `HostCommit.Failure` is their
union. `HostUnreadable` on a commit means an answer before the branch moved could not be read: nothing changed.

## The comment rule

The target is there as the kind it names, in its repository, else `HostRefused` and nothing is posted: reason `kind`
when it is there as the other kind, `missing` when it is not there. Then the comment is posted, and the host answers
its id and link. `HostUnreadable` means the answer about the target could not be read: nothing was posted. An answer to
the post itself that cannot be read is `WriteMayHaveApplied`. The answer is a `Comment.Posted`, the new comment's id and
link only; [`Read.issueComments`](Read.md#the-reads) gives the whole comment.

## The queue rule

A queue ask is `{ request, change, expected, terms }`: put this change request in the merge queue, at the commit
`expected`. `terms` is the [`RefRule.Terms`](values.md#refrule) the caller judged by.

- The host judges the commit as it adds the entry, by its own rule and by `terms`. When either says something is
  missing it answers `NotReady` with the list, and queues nothing. `expected` must be the change request's newest
  commit, and the change request `Open`: else `missing` holds `commit`. A commit that conflicts with the target branch is
  not queued: `missing` holds `merge`.
- A change request waits in the queue once. A second ask answers `AlreadyQueued` with the entry that is there.
- `request` is the caller's own id of the ask, a non-empty string. The same `request` for the same change request and
  commit answers the entry it first made, also after the merge. For another change request or commit it is
  `HostRefused` `denied`.
- **A refused ask is not saved under its `request`.** Only an entry is. The same `request` sent again after a
  `NotReady` or an `AlreadyQueued` is judged anew and may be queued, so a caller must not read an earlier no as the
  answer to a later send.
- An answer says the change request waits, not that it merged.
- The same `request` after its entry was taken out is `EntryWithdrawn`, never a success. Another `request` can queue the
  change request again.

## The withdraw rule

A withdraw ask is `{ request, change, commit, entry }`: take out the entry that the queue ask `entry` made for this
change request at this commit. `request` is the caller's own id of this ask.

| Answer            | Means                                                                                                                                      |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `Out { account }` | The entry is out and never merges. `account` is who took it out, or none when the host does not say.                                       |
| `Merged { as }`   | Too late: the target branch holds the merge `as`.                                                                                          |
| `Pending`         | Its merge is on its way and may still land. The host noted the ask and settles it later. Send the same ask again to learn which it became. |

- **An entry the host does not know yet is kept as taken out.** So a queue ask whose reply was lost, and that arrives
  later, makes no entry.
- An `entry` that belongs to another change request or commit is `HostRefused` `denied`. No other entry changes.
- The first ask counts: a later one answers the account that first took the entry out.
- `WriteMayHaveApplied` means the ask was noted and the host could not say what came of it.

## `ChangeRequests`

| Call                          | Answers         | Fails                                                                   | Needs                    |
| ----------------------------- | --------------- | ----------------------------------------------------------------------- | ------------------------ |
| `open(repository, ask)`       | `Draft \| Open` | `OpenError`: `WriteError`, `AlreadyOpen`, `NoSuchBranch`                | `OpenWriter`             |
| `close(id)`                   | `Closed`        | `CloseError`: `WriteError`, `NoSuchChangeRequest`, `ChangeRequestEnded` | `CloseWriter`            |
| `noteClose(id, note)`         | `Posted`        | `WriteError`, `NoSuchChangeRequest`, `HostUnreadable`                   | `CloseNoteWriter`        |
| `openOrFind(repository, ask)` | `Draft \| Open` | `ReadError`, `WriteError`, `NoSuchBranch`                               | `CodeHost`, `OpenWriter` |

- `ChangeRequests.OpenAsk` is `ChangeRequest.OpenAsk`: `{ source: { repository, name }, target, title, description,
  draft }`.
- `open` fails `AlreadyOpen` when a Draft or Open change request has the same source and target, and `NoSuchBranch`
  when the source or target branch does not exist.
- `close` closes a Draft or Open change request and posts nothing; one already closed answers as it is. A merged one
  fails `ChangeRequestEnded`, an absent one `NoSuchChangeRequest`.
- `noteClose` posts the note on a change request and does nothing else: it neither closes nor reads the request, in any
  state. An absent one fails `NoSuchChangeRequest`. A caller that closes, then notes, keeps the two outcomes apart, so a
  lost note never reads as a lost close.
- `openOrFind` reads the Draft and Open change requests from the exact source and answers the lowest-numbered. With
  none it opens one. If that open fails `AlreadyOpen`, it reads once more; if the read still finds none, it fails
  `HostUnreadable`. It has its own span, `codehost.openOrFind`.

## `Check.postCheck`

```ts
postCheck(repository, commit, post: Check.CheckPost): Effect<Check.Check, PostCheckError, CodeHost.PostCheckWriter>
```

Puts `post.state` and `post.summary` on the exact name `post.name` on one commit, and answers the check now there.
Posting the same name again leaves one check, and a post without a summary leaves none. It does not read first and does
not retry. `NoSuchCommit` means the host could tell the repository does not hold the commit.
