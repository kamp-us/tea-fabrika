# Spans

Each call has one span. The attributes follow OpenTelemetry's version control names where they exist (`vcs.*`) and
`kalfa.codehost.*` where they do not. No title, description, account name, file path, message, comment text, check name,
check summary, label, milestone title, file content or secret is ever an attribute. Nor is a comment read's text, author
name or link.

## `codehost.get`

Every read. It always holds `kalfa.codehost.read` (the read's name) and `kalfa.codehost.repository`.

| Read             | Also holds                                                                                                       |
| ---------------- | ---------------------------------------------------------------------------------------------------------------- |
| `changeRequest`  | `vcs.change.id`; `kalfa.codehost.found`; when found, `vcs.change.state` (`wip`, `open`, `merged` or `closed`)    |
| `changeRequests` | `kalfa.codehost.count`                                                                                           |
| `reviews`        | `vcs.change.id`; `kalfa.codehost.count` on success                                                               |
| `checks`         | `vcs.ref.head.revision`; `kalfa.codehost.count` on success, after folding names                                  |
| `hostSettings`   | nothing more: the span keeps no answer, error or status                                                          |
| `issue`          | `kalfa.codehost.issue.id`; `kalfa.codehost.found`; when found, `kalfa.codehost.issue.state` (`open` or `closed`) |
| `issues`         | `kalfa.codehost.count`; `kalfa.codehost.more`                                                                    |
| `issueComments`  | `kalfa.codehost.issue.id` only when the filter names an issue; `kalfa.codehost.count`; `kalfa.codehost.more`     |
| `closingIssues`  | `kalfa.codehost.count` (change requests); `kalfa.codehost.issue.count` (issues, summed)                          |

## `codehost.watch`

Every watch, from its first pull until it ends: on take, a failed read or interruption. It holds what the read's
`codehost.get` would, and on a polled host the counts and states are the last read's. A host settings watch keeps the
answer and the failure out of it. A polled watch makes no `codehost.get` span for its reads: the adapter's own spans,
such as GitHub's calls or `codehost.local.store`, nest under it, one set for each read.

## The write spans

A writer makes one span `codehost.<kind>` for each write, with the write's `attributes`, and what `answered` gives only
on success.

| Span                  | Holds                                                                                                                                                                           | On success                                                 |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `codehost.commit`     | `kalfa.codehost.repository`, `vcs.ref.head.name` (the branch), `vcs.ref.base.revision` (the parent), `kalfa.codehost.branch.new`, `kalfa.codehost.changes` (how many paths)     | `vcs.ref.head.revision` (the new commit)                   |
| `codehost.comment`    | `kalfa.codehost.repository`, `kalfa.codehost.target` (`issue` or `change_request`), `kalfa.codehost.issue.id` or `vcs.change.id`, `kalfa.codehost.comment.length` (code points) | `kalfa.codehost.comment.id`, `kalfa.codehost.comment.link` |
| `codehost.open`       | `kalfa.codehost.repository`, `vcs.ref.head.name` (the source branch), `vcs.ref.base.name` (the target branch)                                                                   | `vcs.change.id`, `vcs.change.state` (`wip` or `open`)      |
| `codehost.close`      | `kalfa.codehost.repository`, `vcs.change.id`                                                                                                                                    | `vcs.change.id`, `vcs.change.state` (`closed`)             |
| `codehost.closeNote`  | `kalfa.codehost.repository`, `vcs.change.id`                                                                                                                                    | `kalfa.codehost.comment.id`, `kalfa.codehost.comment.link` |
| `codehost.postCheck`  | `kalfa.codehost.repository`, `vcs.ref.head.revision` (the commit)                                                                                                               | `kalfa.codehost.check.state`                               |
| `codehost.queue`      | `kalfa.codehost.repository`, `vcs.change.id`, `vcs.ref.head.revision` (the expected commit)                                                                                     | nothing more                                               |
| `codehost.withdraw`   | `kalfa.codehost.repository`, `vcs.change.id`, `vcs.ref.head.revision` (the entry's commit)                                                                                      | `kalfa.codehost.withdrawal` (`out`, `pending` or `merged`) |
| `codehost.openOrFind` | as `codehost.open`                                                                                                                                                              | as `codehost.open`, for the change request found or opened |

## `codehost.grant`

One for each grant. Once the proof passes it holds `kalfa.codehost.repository`, `kalfa.codehost.grant.asked` and
`kalfa.codehost.grant.gives`.

| Outcome   | Adds                                                                                                                                                              |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A grant   | `kalfa.codehost.grant.opened`, `kalfa.codehost.grant.expires` (ISO text), `kalfa.codehost.grant.wider` (true when it opens an action outside what the host gives) |
| A refusal | `kalfa.codehost.grant.refused` (the reason), `kalfa.codehost.grant.revoked` (true or false), and `kalfa.codehost.grant.revoke.error` (the error's tag) when false |

No grant span holds the secret or the account.

## The memory host's own spans

| Span                    | Made by                               | Holds                                                           |
| ----------------------- | ------------------------------------- | --------------------------------------------------------------- |
| `codehost.hostSettings` | `MemoryHost.hostSettings(repository)` | `kalfa.codehost.repository`. It keeps no answer and no failure. |
| `codehost.watch`        | `MemoryHost.watch(read)`              | As the root's `codehost.watch`, below.                          |

## Spans inside spans

- `codehost.openOrFind` holds the `codehost.get` of its list read and, when it opens one, the `codehost.open` of its
  write.
- On GitHub, each request is a `github.call` child span of the read or write that sent it, holding
  `http.response.status_code` and `kalfa.github.operation`.
