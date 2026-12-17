# `Read`

`Read` is a module of `@kalfa/codehost`'s root: `import { Read } from "@kalfa/codehost"`. It holds the `Read` class, a
question to the host as a value, and the `Reads` type an adapter fills. A program runs a read with
[`CodeHost`](CodeHost.md)'s `get`.

## `Read.Read<A>`

A read whose answer has type `A`. Only its static constructors make one, so `get` always gives back the type its read
carries. It holds:

| Member              | Is                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------- |
| `name`              | The kind of read, a `Read.Name`.                                                   |
| `attributes`        | The span attributes known before the answer.                                       |
| `from(reads, most)` | Asks an adapter's `Reads` with the list limit and checks the answer. For adapters. |

## The reads

Every read can fail `HostUnavailable`, `HostRefused` or `HostUnreadable` ([errors](errors.md)). The column says what
more it can fail.

| Constructor                          | Answers                                                         | Also fails |
| ------------------------------------ | --------------------------------------------------------------- | ---------- |
| `changeRequest(id)`                  | `Option<ChangeRequest>`                                         |            |
| `changeRequests(repository, filter)` | `ReadonlyArray<ChangeRequest>`, ordered by number               | `TooMany`  |
| `reviews(id)`                        | `Review.ReviewList`                                             | `TooMany`  |
| `checks(repository, commit)`         | `Check.CheckSet`                                                | `TooMany`  |
| `hostSettings(repository)`           | `HostSettings`                                                  |            |
| `issue(id)`                          | `Option<Issue.Issue>`                                           |            |
| `issues(repository, filter)`         | `Issue.Page`                                                    |            |
| `issueComments(repository, filter)`  | `Comment.Page`                                                  |            |
| `closingIssues(repository, filter)`  | `ReadonlyArray<ChangeRequest.ClosingIssues>`, ordered by number | `TooMany`  |

The values are in [values](values.md).

### What the core checks

The core, not the adapter, checks each answer, so every host fails the same way:

- `changeRequest` and `issue`: none when the host has none. An answer for another id fails `HostUnreadable`.
- `changeRequests`: more than `most` items fails `TooMany`. An item of another repository, or one the filter does not
  pass, fails `HostUnreadable`.
- `reviews`: more than `most` reviews fails `TooMany`. The answer holds every answered review still present, oldest
  first.
- `checks`: more than `most` candidates fails `TooMany`, counted before the candidates of one name fold into the
  newest. The answer holds the newest check of each exact name, sorted by name.
- `hostSettings`: one complete six-field value. It has no list limit.
- `issues`: never `TooMany`. The core sorts the items by update time, keeping the host's order within one second, and
  cuts a page of at most `most` with `Issue.Page.cut`. An item of another repository, or one the filter does not pass,
  fails `HostUnreadable`.
- `issueComments`: never `TooMany`. The answer holds only comments on issues: a comment on a change request, one of
  another repository, or one the filter does not pass fails `HostUnreadable`. The core sorts the items by update time,
  keeping the host's order within one second, and cuts a page of at most `most` with `Comment.Page.cut`.
- `closingIssues`: more than `most` change requests, or one closing more than `most` issues, fails `TooMany`. A change
  request of another repository, one the filter does not pass, or one answered twice fails `HostUnreadable`. Each
  issue list is sorted by repository path, as exact text, then number, with no issue twice.

`most` is the `codehost.list.most` [setting](settings.md).

## `Read.Name`

`"changeRequest" | "changeRequests" | "reviews" | "checks" | "hostSettings" | "issue" | "issues" | "issueComments" |
"closingIssues"`. The
memory host's `fail` and `answer` take it.

## `Read.Reads`

What an adapter fills: one typed function for each kind of read. A list function takes `most`, so it can stop paging
past `most` and one; the core still counts.

| Function                                   | Answers                                                                                                                               |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------- |
| `changeRequest(id)`                        | `Effect<Option<ChangeRequest>, ReadError>`                                                                                            |
| `changeRequests(repository, filter, most)` | `Effect<ReadonlyArray<ChangeRequest>, ReadError>`                                                                                     |
| `reviews(id, most)`                        | `Effect<ReadonlyArray<Review>, ReadError>`, oldest first                                                                              |
| `checks(repository, commit, most)`         | `Effect<ReadonlyArray<Check>, ReadError>`, oldest first, before folding names                                                         |
| `hostSettings(repository)`                 | `Effect<HostSettings, ReadError>`                                                                                                     |
| `issue(id)`                                | `Effect<Option<Issue>, ReadError>`                                                                                                    |
| `issues(repository, filter, most)`         | `Effect<ReadonlyArray<Issue>, ReadError>`, oldest update first, at most `most` and one                                                |
| `issueComments(repository, filter, most)`  | `Effect<ReadonlyArray<Comment.Comment>, ReadError>`, comments on the repository's issues, oldest update first, at most `most` and one |
| `closingIssues(repository, filter, most)`  | `Effect<ReadonlyArray<Read.Closing>, ReadError>`                                                                                      |

`Read.Closing` is `{ changeRequest, issues }`: one change request the filter passed, and the issues it closes in host
order.
