# Values

The values the reads and writes take and answer. Each is a module of `@kalfa/codehost`'s root. Every class is a Schema
class, equal to another by its fields, unless the page says otherwise. The commit ids, branch names and paths are
`@kalfa/git`'s own `CommitId`, `Ref.BranchName` and `Tree.Path`.

## `RepositoryPath`

`RepositoryPath.RepositoryPath` is a branded string such as `acme/board`: two parts or more, split by `/`.

- No part is empty, `.` or `..`.
- No part holds white space (anything `\s` matches under the `u` flag, U+FEFF among them), `#`, `:`, a control
  character (U+0000 to U+001F, U+007F to U+009F) or a lone surrogate.
- It is kept exactly as written, letter case included, and compared as exact text. An adapter builds each id from the
  path it was asked, never from the host's own spelling.

`repository:` and a path is always a valid object name for a permission check.

## `HostAccount`

`HostAccount.HostAccount` is `{ id, name, kind? }`: a name the host knows, a person's or a bot's. `id` is a
`HostAccount.AccountId`, a whole number above 0. Two accounts are equal when their ids are; `name` is only shown.

`kind` is a `HostAccount.AccountKind`, `"person"` or `"bot"`: what the host says the account is. It is absent when the
host did not say, and nothing guesses it. No adapter fills it yet: the GitHub adapter's accounts have none. An account
stored without one reads with none.

## `Author`

Who opened a change request. `Author.Author` is one of:

- `Author.Account({ account })`: a host account.
- `Author.Ghost`: the author the host no longer has. It holds nothing, so nothing can be granted, mentioned or sent to
  it. `Author.ghost` is the one value; every ghost is equal.

## `ChangeRequest`

| Export                    | Is                                                                                                                                                         |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ChangeNumber`            | A whole number above 0, branded. Not an `IssueNumber`.                                                                                                     |
| `ChangeRequestId`         | `{ repository, number }`.                                                                                                                                  |
| `SourceBranch`            | `{ repository: Option<RepositoryPath>, name: BranchName }`. `ref` gives `refs/heads/<name>`. The repository is none when it is gone; it encodes as `null`. |
| `Draft`, `Open`, `Closed` | `{ id, source, target, newest, title, description, author }`, told apart by `_tag`.                                                                        |
| `Merged`                  | The same fields and `mergedAs`, the commit it was merged as.                                                                                               |
| `ChangeRequest`           | The Schema of the four.                                                                                                                                    |
| `State`                   | `"Draft" \| "Open" \| "Merged" \| "Closed"`.                                                                                                               |
| `Filter`                  | `{ states?, source?, author? }`, and `matches(changeRequest)`.                                                                                             |
| `OpenAsk`                 | `{ source: { repository, name }, target, title, description, draft }`.                                                                                     |
| `QueueEntry`              | `{ change, commit, request }`: a change request in the merge queue, the one commit it merges at, and the id of the ask that queued it.                     |
| `Withdrawal`              | `Out { account }`, `Pending` or `Merged { as }`: [what came of taking an entry out](Write.md#the-withdraw-rule).                                           |
| `ClosingIssues`           | `{ id, issues: ReadonlyArray<IssueId> }`. `ClosingIssues.of(id, issues)` sorts by path then number and drops repeats.                                      |

- `target` is a branch of the id's repository. `newest` is the source branch's newest commit.
- `description` is the empty text when the host has none.
- `Filter.matches` passes a change request when its state is listed or none are; its source equals the filter's (the
  same repository, or both gone, and the same name) or none is given; and its author equals the filter's (the same
  account by id, or both the ghost) or none is given.

## `Issue`

| Export            | Is                                                                                                                  |
| ----------------- | ------------------------------------------------------------------------------------------------------------------- |
| `IssueNumber`     | A whole number above 0, branded. Not a `ChangeNumber`.                                                              |
| `IssueId`         | `{ repository, number }`.                                                                                           |
| `Label`           | A non-empty branded string, compared as exact text.                                                                 |
| `MilestoneNumber` | A whole number above 0, branded.                                                                                    |
| `Milestone`       | `{ number, title }`. The number says which; the title is only shown.                                                |
| `Open`            | `{ id, title, labels, milestone: Option<Milestone>, assignees: ReadonlyArray<HostAccount>, createdAt, updatedAt }`. |
| `Closed`          | The same fields, and `closedAs` and `closedAt`.                                                                     |
| `ClosedAs`        | `"Completed" \| "NotPlanned" \| "Duplicate"`.                                                                       |
| `Issue`           | The Schema of the two.                                                                                              |
| `State`           | `"Open" \| "Closed"`.                                                                                               |
| `Since`           | `{ at, given }`: where a read starts.                                                                               |
| `Filter`          | `{ states?, labels?, milestone?, updatedSince? }`, and `matches(issue)`.                                            |
| `Page`            | `{ issues, next: Option<Since> }`.                                                                                  |

- Labels and assignees are in host order. An issue holds no body and no author.
- `Since.from(at)` starts a first read: every issue updated at or after `at`. `since.admits(issue)` is true for an
  issue updated after `at`, or exactly at `at` and not in `given`.
- `Filter.matches` passes an issue when its state is listed or none are; it has every label, by exact text, or none are
  named; its milestone has this number or none is named; and `updatedSince` admits it or there is none.
- `Page.cut(from, sorted, most)` is the one rule the core and every host share: the first `most` of the sorted, admitted
  issues, and `next` only when one more was there. `next.at` is the last given issue's time, and `next.given` the
  numbers of every given issue of that time, joined with `from.given` when the time did not move.

## `Comment`

| Export            | Is                                                                                                                            |
| ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| `Text`            | A branded string with a character outside Unicode's White_Space property. Kept byte for byte, never trimmed, no length limit. |
| `OnChangeRequest` | `{ id: ChangeRequestId }`.                                                                                                    |
| `OnIssue`         | `{ id: IssueId }`.                                                                                                            |
| `Target`          | The Schema of the two.                                                                                                        |
| `CommentId`       | A whole number above 0, branded.                                                                                              |
| `Link`            | An `https://` address with no white space, branded.                                                                           |
| `Posted`          | `{ id, link }`: what a comment write gets back.                                                                               |
| `Comment`         | `{ id, on, link, author, text, createdAt, updatedAt }`: a comment as a read gives it.                                         |
| `Since`           | `{ at, given }`: where a comment read starts.                                                                                 |
| `Filter`          | `{ issue?, updatedSince }`, and `matches(comment)`.                                                                           |
| `Page`            | `{ comments, next: Option<Since> }`.                                                                                          |

- A comment's `author` is an `Author`: the ghost when the host no longer has the account. `updatedAt` equals
  `createdAt` until an edit.
- `Since` is the issue read's rule with the comment's id in place of the issue number: `Since.from(at)` starts a first
  read, and `since.admits(comment)` is true for a comment updated after `at`, or exactly at `at` and not in `given`.
- `Filter.matches` passes a comment on an issue, on the issue numbered `issue` when it is given, that `updatedSince`
  admits. `issue` is a number, not an id: the repository is the read's own. `updatedSince` is required.
- `Page.cut(from, sorted, most)` is the same cut as `Issue.Page.cut`, keyed by comment id.

## `HostCommit`

| Export       | Is                                                                                  |
| ------------ | ----------------------------------------------------------------------------------- |
| `OnBranch`   | `{ branch, parent }`: the branch is at `parent` now, and moves to the new commit.   |
| `NewBranch`  | `{ branch, parent }`: the branch does not exist yet, and is made at the new commit. |
| `Branch`     | The Schema of the two.                                                              |
| `Changes`    | Git's `Edit`: `ReadonlyMap<Path, Uint8Array \| "absent">`.                          |
| `Message`    | A non-empty string with no NUL, kept byte for byte.                                 |
| `HostCommit` | `{ repository, on, changes, message }`.                                             |
| `Failure`    | `NoSuchCommit \| NotAFile \| PathInTheWay \| NoChange \| RefMoved \| RefInTheWay`.  |

The rule every host follows is in [writes](Write.md#the-host-commit-rule).

## `Check`

| Export         | Is                                                                  |
| -------------- | ------------------------------------------------------------------- |
| `CheckName`    | A branded string, exact text.                                       |
| `CheckState`   | `"Pending" \| "Passed" \| "Failed" \| "None"`.                      |
| `CheckSummary` | A branded string of 1 to 60,000 UTF-8 bytes: the text to post.      |
| `CheckPost`    | `{ name, state, summary? }`: what to put on a commit.               |
| `Check`        | `{ name, state, summary? }`: a check on the commit asked about.     |
| `CheckSet`     | `{ checks }`: one check for each exact name, sorted by name.        |
| `Tally`        | `{ passed, failed, pending, none, missing }`, each a list of names. |
| `postCheck`    | See [writes](Write.md#checkpostcheck).                              |

- Waiting on a person is `Pending`. A check the host gave up on is `None`, not a missing name.
- A check's `summary` is any text with something in it, never cut, since other programs write them too. Only a post has
  the limit, so a `Check` is no `CheckPost`. GitHub's side
  [takes out one invisible character](github.md#open-close-and-post-checks) at each mention.
- `CheckSet.from(checks)` takes candidates oldest first and keeps the last of each name.
- `checkSet.tally(names)` sorts only the asked names into the five buckets, each keeping the ask's order and repeats.
  `missing` holds the names with no check at all.

## `Review`

| Export          | Is                                                                       |
| --------------- | ------------------------------------------------------------------------ |
| `Approve`       | `{ reviewer: HostAccount, commit }`: an approval at the commit reviewed. |
| `AskForChanges` | `{ reviewer, commit }`: a request for changes at the commit reviewed.    |
| `Review`        | The Schema of the two.                                                   |
| `ReviewList`    | `{ reviews }`: every answered review still present, oldest first.        |

`reviewList.newestPerReviewer()` answers the last review of each reviewer, by numeric account id, in id order. A new
commit or another reviewer's approval does not clear a request for changes.

## `RefRule`

A host's rule for one target branch, as data, and the one function that judges a commit by it. The local host keeps one
for each target branch: [`RefRules.read`](local.md#exports) answers it.

| Export         | Is                                                                                                                                     |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `Pattern`      | A path pattern, a non-empty string.                                                                                                    |
| `RefRule`      | `{ checks, needs }`: the check names that must pass, and the reviews a change needs by its paths.                                      |
| `Need`         | `{ paths, approvals, from, person }`: `approvals` reviews from the accounts of `from`, for these patterns.                             |
| `Facts`        | `{ rule, ci, commit, author, reviews, checks, paths }`: what `missing` judges.                                                         |
| `Missing`      | `rule`, `commit`, `merge`, `checks` or `review`, told apart by `_tag`: one thing the commit still lacks.                               |
| `missing`      | `(facts) => ReadonlyArray<Missing>`. The empty list is the only yes.                                                                   |
| `Terms`        | `{ rule, ci }`: what a caller judged by, sent with a queue ask. `ci` holds at least one `Pattern`.                                     |
| `changedPaths` | `({ target, commit, merged })`: every path the change touches and every path its merge changes, an `Option`. Needs git's `Repository`. |

- `paths` holds at least one pattern, as Effect's `Glob` reads one. A wildcard also matches a name that starts with a
  dot, so `.github/**` covers `.github/.hidden`. A pattern that ends in `/` or `/.`, is `.`, or has a `..` part and no
  braces is refused as it is decoded, since it matches no path. Write `.github/**`, not `.github/`. A few others that
  match nothing are not refused, such as `{.github/,docs/}`. A leading `/` changes nothing, and a leading `!` is a plain
  character of the name.
- `from` is `"any"`, or a list of at least one `AccountId`. `person: true` counts only an account whose `kind` is
  `"person"`.
- A need applies when the change touches one of its patterns. Each account counts by its newest review. An approval
  counts when it is of this commit and not by the change request's author. A ghost is no account, so for its change a
  listed person's approval is enough. An account's `kind` is the one its newest review holds. An ask for changes from an
  account the need names holds the change back, on any commit.
- `ci` holds the patterns the rule must protect. Each changed path they match needs a need with `person: true`,
  `approvals` of 1 or more and a list in `from`, else `rule` names the path, whatever the reviews say.
- `rule` with no paths: `rule` is none, or `paths` is none because the changed paths could not be read.
- `commit`: the commit is not the newest of an open change request. A host answers it; `missing` never does.
- `merge`: the commit conflicts with the target branch, which is for the change's author to mend. A host answers it, with
  whatever else is missing; `missing` never does.
- `changedPaths` reads two lists as one: the files that differ between the merge base and `commit`, and those that differ
  between `target` and `merged`, the merge of `commit` made on `target` itself. Git's merge follows a rename, so the first
  list alone does not name every file the merge changes. `merged` is an `Option` and must be given: none says there is no
  such merge, and the change's own paths alone are never enough for a yes.
- It counts a rename as a delete and an add, so both names are there. It is none when there is no one merge
  base, or when a diff cannot be read. It fails only `GitUnavailable` and `TimedOut`.
- `checks` names each required check that has not passed. `review` holds the patterns of a need that is not met, and its
  `person`. A list no account can satisfy waits as `review`.

## `HostSettings`

| Export         | Is                                                                                                                                    |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `HostSettings` | `{ mergeCommit, squash, rebase, defaultBranch, deleteSourceBranch, autoMerge }`. `defaultBranch` is a branch name, the rest booleans. |
| `Field`        | One of the six field names.                                                                                                           |
| `Patch`        | The same fields, each optional.                                                                                                       |

`hostSettings.differences(patch)` names each field the patch holds whose value differs, in the order above. It writes
nothing. Decoding either Schema drops fields it does not know.
