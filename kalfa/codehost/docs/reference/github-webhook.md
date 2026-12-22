# `@kalfa/codehost/github/webhook`

What an app that receives GitHub's webhooks needs from Code hosting, and nothing more: no layer, no login and no access grant.
The layer and the grants are in [`@kalfa/codehost/github`](github.md).

```ts
import { describe, events } from "@kalfa/codehost/github/webhook";
```

It needs `@kalfa/github`, an optional peer.

## Exports

| Export                            | Is                                                                                                                  |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `events`                          | The six webhook events a watch wakes on, to hand `Webhook.verify`. The same value `/github` exports.                |
| `Delivery`                        | What `Webhook.verify(secret, delivery, events)` gives: `{ id, _tag, payload }`.                                     |
| `redeliverer(options)`            | `Effect<{ pass }, never, GitHub>`: asks for the failed webhook deliveries again. See [Redeliveries](#redeliveries). |
| `RedeliveryOptions`               | `{ window, overlap, pause, timeout }`, each a `Duration`.                                                           |
| `describe(asked, delivery, body)` | `Effect<Option<Described>>`: what one checked delivery describes.                                                   |
| `Described`                       | `{ touches, account?, shows? }`.                                                                                    |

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

## Redeliveries

GitHub tries a webhook delivery once. `redeliverer(options)` makes `{ pass }`, an effect that asks GitHub to send each
failed one again, under its own delivery id. It gives how many it asked for, or a [read's failure](github.md#read-failures).

- **Login:** `GET /app/hook/deliveries`, 100 a page, and `POST /app/hook/deliveries/{delivery_id}/attempts` both go out
  with the App's own JWT. The `GitHub` service must be logged in as the App or as an installation of it.
- **What it asks for:** a delivery of one of the six `events`, inside the range, whose one listed attempt has a status
  code outside 200 to 399, or none. One that was already tried again is left alone, whatever came of it. An id past
  2^53 is skipped with a warning.
- **How far it looks:** `window` back the first time, then from `overlap` before the last pass that ended well. That
  mark is only in memory: keep one `redeliverer` for as long as the app runs.
- **Failure:** a page or a request that fails, or takes longer than `timeout`, ends the pass, and the next one covers all
  of it. One request is different: when GitHub refuses to send one delivery again, for any reason but `login`, that is
  the delivery's answer. The pass logs a warning with the reason, goes on and ends well, and does not ask for it again
  while the memory lasts. `requested` counts only what GitHub accepted. A refused list still fails the pass.
- **Pace:** a request to send again goes out at least `pause` after the last one ended, whether that one was answered,
  failed, timed out or was canceled, in the same pass or an earlier one. Once that time has passed there is no wait. Each
  `redeliverer` counts its own pause, in memory, so the first request of a new one does not wait.
- **Turns:** passes of one `redeliverer` run one at a time. One that begins while another runs waits for it.

An App has one webhook URL, so a pass covers every repository the App is installed in. It can ask for a delivery about a
repository nobody listens to here; the receiver answers that one as it always does.
