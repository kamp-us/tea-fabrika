---
summary: How Discord, Matrix, Elm, Erlang, Unix and Stripe distinguish an offline message, a lost reply, a mention, a retry and a paid operation, with one real case of a missing message that later appeared.
---

# A room post when the reply is lost

Read from primary sources on 2026-12-20 for [What happens to a room post and its mention when the connection drops?](https://github.com/kamp-us/tea-fabrika/issues/3785).

## What other systems do

- **Discord.** Create Message checks the sender's permission to post. The sender can provide a `nonce` which appears in the Message Create event. With `enforce_nonce`, a repeated nonce from the same author returns the earlier message. This works for only a few minutes. [Create Message](https://docs.discord.com/developers/resources/message#create-message)
- **Discord mentions.** `allowed_mentions` selects which visible mentions may notify people. It takes user and role ids, checks permissions and allows a post with all notifications suppressed. Even an allowed mention does not promise a push notification. [Allowed Mentions](https://docs.discord.com/developers/resources/message#allowed-mentions-object)
- **Matrix.** The client picks a transaction id for a send. The server recognizes a repeat by device, request path and transaction id, and should return the original response, including the original event id. A new act gets a new id. Refreshing credentials keeps this identity, while logging in as a new device changes it. Sending a room event and sending directly to a device use different endpoints. [Transaction identifiers, Matrix spec v1.18](https://spec.matrix.org/v1.18/client-server-api/#transaction-identifiers)
- **Matrix display.** The client can show its own pending copy of a message (local echo). It matches that copy with the server's event (remote echo) by transaction id, even if the event arrives before the send reply. It marks the pending copy differently until the server responds. [Local echo](https://spec.matrix.org/v1.18/client-server-api/#local-echo)
- **Matrix offline queue.** The Rust SDK saves unsent events and can restore them at startup. It retries in room order. A failed request can block later ones until retried or removed. Editing or canceling before transmission is a local change. Once transmission may have started, editing or removing the post requires a separate server event. [Send queue, SDK 0.21.0](https://docs.rs/matrix-sdk/latest/matrix_sdk/send_queue/index.html)
- **Elm.** Its HTTP example holds loading, failure and success as distinct values of the model. The update function issues the request as a command and receives a result message later. Retrying after a timeout is a further choice in update. [Elm guide, HTTP](https://guide.elm-lang.org/effects/http)
- **Erlang/OTP.** A registered name points to a process id and is freed when that process exits. A process alias can stop a late reply from reaching the caller after timeout or connection loss. The server may still complete its work and send the reply. [Processes](https://www.erlang.org/doc/system/ref_man_processes.html), [OTP 24 highlights](https://www.erlang.org/blog/My-OTP-24-Highlights/)
- **Unix (Linux).** `send()` can succeed locally without evidence of delivery. It can also detect local errors, for example when the socket is disconnected. The receiving application must confirm what it saved. [send(2)](https://man7.org/linux/man-pages/man2/send.2.html)
- **Stripe API v1.** A lost network response leaves the outcome uncertain. Repeat the same operation with the same key and arguments within the 24-hour retry window. If execution is still in progress, keep the key and wait. If the window expires without a known result, find out what happened before making another request. [Advanced error handling](https://docs.stripe.com/error-low-level#network-errors), [Idempotent requests](https://docs.stripe.com/api/idempotent_requests)

## A real failure of the message display

In February 2025 two messages sent in Element X for iOS disappeared from the sender's timeline. They later
appeared. The Matrix SDK tracked a gap between removing the local copy after receiving a send reply and
receiving the server's copy through sync. Its issue also describes the problem of waiting for the server's
copy forever if a device was offline long enough to miss it.
[Element X report](https://github.com/element-hq/element-x-ios/issues/3780),
[SDK issue](https://github.com/matrix-org/matrix-rust-sdk/issues/3941).

This is a reported display failure, with a proposed explanation from the SDK team. The report does not establish
how often it happened or what happened to each message while it was invisible.

## What this suggests checking for fabsh

The room and inbox answers already distinguish a post and a send. A receipt tells us that the recipient's inbox
kept the message. The flow reports its work separately.
[Room answer](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118),
[Inbox answer](https://github.com/kamp-us/tea-fabrika/issues/3644#issuecomment-7833339450).

Two choices matter for a room post.

- Ada submits a line while the mini is unreachable and she knows nothing left her laptop. A saved
  queue could send yesterday’s request while she is away. [Keeping the line editable](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7893937849) costs another Enter.
- If the mini might have received the line, the laptop's pending copy alone cannot tell Ada if it posted.
  A lookup can miss a late original. A retry can publish the words for the first time.
  [The SQLite comparison](./room-post-in-flight.md) tries both against closing the attempt if still absent.
- A stored post, a send to the particular Scout and a paid turn each need their own evidence. If Scout is
  replaced or Ada's access changes, finding the old result is a different operation from making a new send.
- Canceling an unsent request is local. Canceling a pending reply after transmission cannot prove the post
  did not happen. Deleting the post's words cannot prove a send or paid turn did not happen either.

## Limits

Discord's API leaves the behavior of its offline composer open.
Matrix documents a queue with delivery semantics for chat events, and its mention and notification rules cannot
establish consent to paid work. Elm, Erlang and Unix explain waits and effects, but provide no stored room-post
protocol here. Stripe's retry limit belongs to that API. The sources leave the lifetime of the project's records to fabsh.
No live clients, crash tests or billing were run for this note.
