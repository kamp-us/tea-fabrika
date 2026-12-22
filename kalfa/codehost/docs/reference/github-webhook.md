# `@kalfa/codehost/github/webhook`

What an app that receives GitHub's webhooks needs from Code hosting, and nothing more: no layer and no access grant.
Those are in [`@kalfa/codehost/github`](github.md).

```ts
import { describe, events } from "@kalfa/codehost/github/webhook";
```

It needs `@kalfa/github`, an optional peer.

## Exports

| Export                            | Is                                                                                                   |
| --------------------------------- | ---------------------------------------------------------------------------------------------------- |
| `events`                          | The six webhook events a watch wakes on, to hand `Webhook.verify`. The same value `/github` exports. |
| `Delivery`                        | What `Webhook.verify(secret, delivery, events)` gives: `{ id, _tag, payload }`.                      |
| `describe(asked, delivery, body)` | `Effect<Option<Described>>`: what one checked delivery describes.                                    |
| `Described`                       | `{ touches, account?, shows? }`.                                                                     |

## What a delivery describes

`describe(asked, delivery, body)` says what one delivery tells a listener: where to look, and whom to credit if a read
then shows the change. It is never the answer. `asked` is the listener's own spelling of the repository the delivery is
for, `delivery` is what `Webhook.verify` gave, and `body` is the exact bytes it accepted.

- **`touches`** is `{ _tag: "subject", subject }`, a `Subject` to read again, or `{ _tag: "repository", repository }`,
  every subject of the repository.
- **`account`** is GitHub's `sender`, an account or the ghost. A `sender` that is missing or does not decode leaves the
  key out.
- **`shows`** is a few JSON fields. Some object inside `Subject.read`'s answer holds all of them once the answer shows
  the change. GitHub sends the whole object with every action, so only an action that changed one of those fields gives
  them. Any other action, a missing one, or a detail that does not decode leaves the key out, and `touches` still stands.

| Event                 | `touches`                            | `shows`                                                                               |
| --------------------- | ------------------------------------ | ------------------------------------------------------------------------------------- |
| `pull_request`        | the `changeRequest` of that number   | `{ _tag, newest, title }`                                                             |
| `pull_request_review` | the `reviews` of that number         | `{ _tag, reviewer, commit }` of an approval or an ask for changes; else no key        |
| `check_run`           | the `checks` of `check_run.head_sha` | `{ name, state }`, by the table in [Reviews and checks](github.md#reviews-and-checks) |
| `status`              | the `checks` of `sha`                | `{ name, state }`, by the same table                                                  |
| `repository`          | the repository                       | no key                                                                                |
| `repository_ruleset`  | nothing: `describe` gives none       |                                                                                       |

These actions give `shows`:

| Event                 | Actions                                                                                                                               |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| `pull_request`        | `opened`, `synchronize`, `closed`, `reopened`, `converted_to_draft`, `ready_for_review`, and `edited` when its `changes` hold `title` |
| `pull_request_review` | `submitted`                                                                                                                           |
| `check_run`           | `created`, `completed`                                                                                                                |
| `status`              | every delivery: it has no action                                                                                                      |

A review's state is read in either letter case, since webhooks write it in lower case and the read's route in upper
case. A number or commit id that no `Subject` can hold gives none too.
