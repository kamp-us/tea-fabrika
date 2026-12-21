# `@kalfa/codehost/memory`

A code host held as a plain value, for tests. Import it whole:

```ts
import * as MemoryHost from "@kalfa/codehost/memory";
```

A `Host` is a value, and pure functions over it each answer a new host. Most answer a `Result`: a new host, or
`BadHost` when the step makes no sense. One service, `MemoryHost`, holds the live host a layer runs on.

## Layers

| Export                  | Is                                                                                                                                                                                                                            |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `layer(host, settings)` | `Layer<CodeHost \| CommitWriter \| DeleteBranchWriter \| CommentWriter \| OpenWriter \| CloseWriter \| CloseNoteWriter \| PostCheckWriter \| MemoryHost>`: every service, starting from `host`. Each build starts on its own. |
| `grants(grantSettings)` | `Layer<AccessGrants, never, MemoryHost>`: access grants over the same host.                                                                                                                                                   |

## The live host

| Export                     | Is                                                                                                                                                                                     |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `MemoryHost`               | The service. Its value holds nothing a program can call: only this module's functions open it.                                                                                         |
| `get`                      | `Effect<Host, never, MemoryHost>`: the host as it is now.                                                                                                                              |
| `update(step)`             | Takes one step, `(host) => Result<Host, BadHost>`, on the live host. A step that fails changes nothing.                                                                                |
| `markMerged(id, commit)`   | Marks a held Draft or Open change request as `Merged` as `commit`. `BadHost` `not held` or `ended`.                                                                                    |
| `hostSettings(repository)` | Reads the held settings directly, as `Read.hostSettings` does.                                                                                                                         |
| `watch(read)`              | `Stream<A, ReadError, MemoryHost>`: the current answer, then each different answer in order, until the consumer stops or a read fails. The same watch as the layer's `CodeHost.watch`. |

## The value

`Host` holds the change requests and their reviews, the issues and what each change request closes, the repositories
with their commits, branches and checks, the host settings, the comments in the order posted, the reads and writes
made to fail, how many commits it made, and `access`, how it gives grants. `empty` holds nothing and fails nothing.

`BadHost` has a `reason`: `held` (the id is already held), `not held` or `ended`.

### Change requests and reviews

| Function                         | Does                                                                                                                                                                               |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `add(host, changeRequest)`       | Holds a change request. `held` when its id is held.                                                                                                                                |
| `change(host, changeRequest)`    | Replaces a held one, as a person or the host would. `not held` when it is not.                                                                                                     |
| `addReview(host, id, review)`    | Adds a review on a held change request. Its commit need not be held.                                                                                                               |
| `dismissReview(host, id, index)` | Removes one review by its zero-based place in the current list.                                                                                                                    |
| `closes(host, id, issues)`       | Sets what a held change request closes, replacing what it closed. `not held` when it or an issue is not held. A merge closes nothing here: the host holds the list, not the merge. |

The reads answer every change request exactly as held, and an empty list for a repository the host holds nothing for.

### Issues

| Function                   | Does                                                                     |
| -------------------------- | ------------------------------------------------------------------------ |
| `file(host, issue)`        | Holds an issue as a person files one. `held` when its id is held.        |
| `changeIssue(host, issue)` | Replaces a held one, its update time and all. `not held` when it is not. |

Issues and change requests are two number lists here, as on some hosts: one number may be held as both. A posted
comment changes no issue's update time.

### Commits, branches and checks

The delete branch writer compares and removes the branch in one step. A missing or changed branch gives
`RefMoved` and leaves every ref in place.

| Function                                    | Does                                                                                                                                             |
| ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `hold(host, repository, id, commit)`        | Holds a commit (`{ parents, message, files }`) in a repository. `held` when the id is held, `not held` when a parent is not. Hold parents first. |
| `point(host, repository, branch, to)`       | Moves, makes (`Option.some(id)`) or removes (`Option.none()`) a branch as a push would, with no lease. `not held` when the commit is not.        |
| `commit(host, ask)`                         | Makes a host commit by the rule: `Result<[Host, CommitId], HostCommit.Failure>`. The layer's writer runs it.                                     |
| `setCheck(host, repository, commit, check)` | Replaces the check of that exact name on a held commit. `not held` when the commit is not.                                                       |

A new commit's id is the 40-hex text of how many commits the host has made, skipping any id it already holds. `File`
is `{ mode, bytes }`, `HeldCommit` is `{ parents, message, files }`, and `Store` is one repository's commits, branches
and checks.

### Comments

`host.comments` holds every comment as a `Comment.Comment`, in the order posted or added.

| Function                       | Does                                                                                                                                                                      |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `comment(host, on, text, at)`  | Posts by the comment rule, as the host's own account at `at`, and answers the new host and the `Comment.Posted`. The layer's writer runs it at the clock's time.          |
| `addComment(host, comment)`    | Holds a comment as a person posts one, by anyone at any time. `held` when its id is held, `not held` when its target is not held as the kind it names, in its repository. |
| `changeComment(host, comment)` | Replaces a held comment as a person edits one, its update time and all. `not held` when no comment of that id is on that target.                                          |

A posted comment's id is one past the largest held, and its link is under `https://memory.invalid/`. The comment read
gives the held comments on the repository's issues that the filter passes, by update time. Within one second it gives
the higher id first, an order on purpose unlike GitHub's, so code that leans on one order shows.

### Host settings

`setHostSettings(host, repository, value)` holds a complete copy for that exact path. Reading a repository with no
settings held fails `HostRefused` `missing`.

### Failures

| Function                       | Does                                                                                                      |
| ------------------------------ | --------------------------------------------------------------------------------------------------------- |
| `fail(host, name, error)`      | Every read of kind `name` (a `Read.Name`, `"issueComments"` included) fails with `error`, until `answer`. |
| `answer(host, name)`           | Reads of that kind answer again.                                                                          |
| `trouble(host, name, trouble)` | Every write of kind `name` (a `Write.Name`) fails, until `clear`.                                         |
| `clear(host, name)`            | Writes of that kind answer again.                                                                         |

A `Trouble` is `HostUnavailable`, `HostRefused`, `HostUnreadable`, or `Unclear({ applies })`, which fails
`WriteMayHaveApplied` and keeps the write only when `applies` is true. `HostUnavailable`, `HostRefused` and
`HostUnreadable` fail every write of that kind before the host's rule runs. Under `Unclear` the rule runs first, so a
write the rule refuses fails with its own error, and only a write it accepts fails `WriteMayHaveApplied`. On `"open"`,
`"close"` and `"postCheck"`, a `HostUnreadable` trouble fails `HostRefused` `denied`, since those writes have no
`HostUnreadable`.

A read failure set with `fail` comes before every other answer of that read.

### Access grants

`host.access` is plain data: the repositories the host is installed on (exact text), each with its number, the account every grant acts as,
what each grant opens (none for exactly what was asked), how long a grant lasts, the trouble grants fail with now,
every secret handed out (`handed`) and every secret revoked (`revoked`).

| Function                                        | Does                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `install(host, repository)`                     | Installs the host on a repository. A new path takes the next number, from 1; a held one keeps its own. |
| `grantAs(host, { account?, opens?, lasts? })`   | Sets how grants are given from now on.                                                                 |
| `failGrants(host, trouble)`                     | Every grant fails with a `GrantTrouble` (`HostUnavailable`, `HostRefused` or `HostUnreadable`).        |
| `answerGrants(host)`                            | Grants answer again.                                                                                   |
| `give(host, asked, at, secret, revoke)`         | The grant rule, pure.                                                                                  |
| `handOut(host, secret)`, `revoke(host, secret)` | Keep a secret as handed out, or as revoked.                                                            |

The rule: a trouble set fails first. A repository it is not installed on is `HostRefused`: `letter_case` when it is
installed in another letter case, else `missing`. Else the grant opens the asked repository, with its number, until its own time is up.
Each secret is `memory-access-grant-` and 64 random bits. A second revoke of one secret is kept twice. Its revoke never
fails, and no key signs anything.
