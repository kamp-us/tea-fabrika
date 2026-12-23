# Errors

`Errors` is a module of `@kalfa/codehost`'s root. Every error is a Schema tagged error. No read failure ever means
"empty": a host with nothing to give answers, and a failure is a failure. Only `WriteMayHaveApplied` means a write may
have changed something.

## The host's errors

| Error                 | Fields             | Means                                                                                                           |
| --------------------- | ------------------ | --------------------------------------------------------------------------------------------------------------- |
| `HostUnavailable`     | `cause?`           | The host could not answer now. A retry may help.                                                                |
| `HostRefused`         | `reason`, `cause?` | The host said no. `reason` says why.                                                                            |
| `HostUnreadable`      | `cause?`           | The host gave an answer this package cannot read, or one that is not about what was asked.                      |
| `TooMany`             | `most`             | A list is longer than `codehost.list.most`. It is never cut. `most` is the limit it passed.                     |
| `WriteMayHaveApplied` | `cause?`           | The host may have carried the write out before it failed. Read back before a retry. A read never fails with it. |

### `HostRefused`'s reasons

`reason` is one plain word, safe to record, in the order a call meets them:

| `reason`      | Means                                                                                                                 |
| ------------- | --------------------------------------------------------------------------------------------------------------------- |
| `login`       | The host did not take the login: a refused key or App id, a key that cannot sign, a token no header can carry, a 401. |
| `grant`       | The access grant does not open this action on this repository (exact text).                                           |
| `expired`     | The access grant's time is up.                                                                                        |
| `missing`     | Not there, as far as this login can see: a target or repository the host does not hold, a read's 404 or 410.          |
| `kind`        | A comment's target is there, as the other kind.                                                                       |
| `moved`       | The host answered about another number than the one asked (on GitHub, an issue transferred away).                     |
| `letter_case` | The host holds the asked repository under another letter case.                                                        |
| `denied`      | The host's own no, for a reason it gave in its answer: a permission, a lock, a rule, a body it will not take.         |

A record of one is `{ "_tag": "HostRefused", "reason": "moved" }`, with `"cause": "<redacted>"` when a failure is under
it.

### The hidden cause

`HostUnavailable`, `HostRefused`, `HostUnreadable`, `WriteMayHaveApplied` and the change request and queue errors below may hold
the failure under them as `cause`, a `@kalfa/diagnostics` `Hidden.Cause`: a `Redacted`. Read it on purpose with
`Redacted.value(error.cause)`. JSON writes `"<redacted>"` in its place, and no span shows it. A check of the core, which
has no failure under it, holds no cause.

## The change request errors

| Error                 | Fields         | Means                                                              |
| --------------------- | -------------- | ------------------------------------------------------------------ |
| `AlreadyOpen`         | `cause?`       | A Draft or Open change request already has this source and target. |
| `NoSuchBranch`        | `cause?`       | The source or target branch does not exist.                        |
| `NoSuchChangeRequest` | `id`, `cause?` | The host has no change request with this id.                       |
| `ChangeRequestEnded`  | `id`, `cause?` | The host already merged the change request.                        |

## The queue errors

| Error            | Fields              | Means                                                                                                                    |
| ---------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| `NotReady`       | `missing`, `cause?` | The host's rule or the ask's terms do not allow the commit now. `missing` is one [`Missing`](values.md#refrule) or more. |
| `AlreadyQueued`  | `entry`, `cause?`   | The change request already waits in the queue. `entry` says at which commit, and which request put it there.             |
| `EntryWithdrawn` | `entry`, `cause?`   | The entry this very request asked for was taken out of the queue, so the request makes none.                             |

All three queued nothing.

## The access grant error

`GrantRefused` means the host's grant is not the one asked. Its fields:

| Field      | Is                                                                                                                                                                                                                                                |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `reason`   | `repositories`: it opens another repository, more than one, or `"all"`. `narrower`: it opens less than asked. `wider`: it opens an action outside what the host gives, and `codehost.grant.wider` is false. `expired`: it is already out of time. |
| `asked`    | The asked actions.                                                                                                                                                                                                                                |
| `gives`    | What the host gives for the ask.                                                                                                                                                                                                                  |
| `opened`   | The actions the host's answer opened.                                                                                                                                                                                                             |
| `answered` | The host's whole answer but its secret: the account, the repositories (`"all"` included), the actions as the host wrote them, and its expiry.                                                                                                     |

## The unions

| Type             | Is                                                                                                       |
| ---------------- | -------------------------------------------------------------------------------------------------------- |
| `ReadError`      | `HostUnavailable \| HostRefused \| HostUnreadable \| TooMany`                                            |
| `WriteError`     | `HostUnavailable \| HostRefused \| WriteMayHaveApplied`                                                  |
| `OpenError`      | `WriteError \| AlreadyOpen \| NoSuchBranch`                                                              |
| `CloseError`     | `WriteError \| NoSuchChangeRequest \| ChangeRequestEnded`                                                |
| `PostCheckError` | `WriteError \| NoSuchCommit`                                                                             |
| `QueueError`     | `WriteError \| NotReady \| AlreadyQueued \| EntryWithdrawn \| NoSuchChangeRequest \| ChangeRequestEnded` |
| `WithdrawError`  | `WriteError \| NoSuchChangeRequest`                                                                      |
| `GrantError`     | `GrantRefused \| HostUnavailable \| HostRefused \| HostUnreadable`                                       |

A grant reads no list, so it never fails `TooMany`. A grant made but never received opens nothing, so it never fails
`WriteMayHaveApplied`.

## Errors from `@kalfa/git`

A host commit fails with git's own errors: `NoSuchCommit`, `NotAFile`, `PathInTheWay`, `NoChange`, `RefMoved` and
`RefInTheWay`. A posted check fails `NoSuchCommit`. Their fields are in `@kalfa/git`'s reference.
