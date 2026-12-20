---
summary: How chat systems keep membership, read position, attention, missed history and short-lived typing signs across clients, with implications for fabsh.
---

# Joining and coming back to a room

[The room catch-up question](https://github.com/kamp-us/tea-fabrika/issues/3786) on
[the first-run map](https://github.com/kamp-us/tea-fabrika/issues/3464) asks what a member hears.
This comparison uses published sources read on December 20, 2026. It runs no chat client.

## What other systems do

### Is opening a view membership?

Slack has explicit [join](https://docs.slack.dev/reference/methods/conversations.join/) and [leave](https://docs.slack.dev/reference/methods/conversations.leave/) calls. Matrix stores membership as room state and uses it to decide [history visibility](https://spec.matrix.org/latest/client-server-api/#room-history-visibility). Discord text channels are within a server, with room-level permission overrides, while threads have their own [join and leave](https://docs.discord.com/developers/resources/channel#join-thread). Discord server membership alone is therefore an imperfect match for a kalfa room member.

### Which window owns the read position?

Slack [saves a conversation read cursor](https://docs.slack.dev/reference/methods/conversations.mark/#usage-info) for the authenticated member and broadcasts updates to all that member's live connections. It suggests batching advances over five seconds. Matrix's [fully read marker](https://spec.matrix.org/latest/client-server-api/#fully-read-markers) is per-user room account data and is sent back through sync when it changes. Two views can have different scroll positions even if the saved member position is shared.

### Does opening advance it?

Slack [marks read shortly after opening a conversation](https://slack.com/help/articles/360043037853-Manage-your-Mark-as-read-preference), with preferences for the starting position and marking read. Zulip allows automatic marking only on scrolling, only in conversation views, or manual marking. Its per-message flags support reading some messages out of order. [Zulip reading help](https://zulip.com/help/marking-messages-as-read), [message flags](https://zulip.com/api/update-message-flags-for-narrow).

### What needs attention?

Discord has a [project-wide default](https://docs.discord.com/developers/resources/guild#default-message-notification-level) of all messages or mentions only, with [channel overrides](https://support.discord.com/hc/en-us/articles/215253258-Notifications-Settings-101) for all, mentions, nothing or mute. Zulip's [mute](https://zulip.com/help/mute-a-channel) excludes ordinary messages from unread totals and alerts but allows mentions to notify. Matrix reports separate notification and highlight counts and can clear them with a [private read receipt](https://spec.matrix.org/latest/client-server-api/#private-read-receipts) visible only to that user.

### What happens if events were missed?

Matrix [sync](https://spec.matrix.org/latest/client-server-api/#syncing) can return a limited timeline and a token for fetching older messages. The difference in room state is included, but missing message history still has to be fetched. A delivery position, read marker and notification state are distinct.

### What happens on deletion or loss of access?

Matrix [redaction](https://spec.matrix.org/latest/client-server-api/#redactions) identifies the original event and removes its content. This preserves a reference to its former position. Its [history visibility rules](https://spec.matrix.org/latest/client-server-api/#room-history-visibility) evaluate access by the room state at the time of each event, with several choices. That is a different choice from the current door check and need not be copied.

### Does typing contain the text?

Discord's [Typing Start](https://docs.discord.com/developers/events/gateway-events#typing-start) carries the room, user and time. Its [trigger](https://docs.discord.com/developers/resources/channel#trigger-typing-indicator) expires after ten seconds and can signal a bot doing short work. Matrix's [typing notifications](https://spec.matrix.org/latest/client-server-api/#typing-notifications) send a replacement list of currently typing users in the ephemeral part of sync. The client regularly renews the timeout or sends a stop. Zulip [typing protocol](https://zulip.com/api/set-typing-status) also defines receiver expiry if renewal or stop goes missing. It routes channel signs to clients registered for them, for users who could receive the prospective message. [Zulip events](https://zulip.com/api/get-events).

## An actual failure

Element Web's [stuck notifications issue](https://github.com/element-hq/element-web/issues/24392) records unread counters
returning after restart, increasing after entering a room, or staying even after somebody reads every message. Its maintainers
found receipt handling bugs involving threads and event ordering. They also noted that web clients re-fetch their events
after reload while mobile clients keep the events locally. To repeat that failure, count the unread entries
again from the same saved member position after a reload. If fetching history alone creates or clears attention, the
model is wrong. Fabrika's first room has one stream, which avoids the complication of combining separate threaded receipts.

## Four precedents for fabsh

- Unix opens independent file handles and closes each handle separately. A close normally leaves a named file around.
  An explicitly removed name is a different operation. [open(2)](https://man7.org/linux/man-pages/man2/open.2.html),
  [close(2)](https://man7.org/linux/man-pages/man2/close.2.html). Borrow the independence of prompt handles from shared
  state. A file descriptor carries an offset for reading bytes, while a room also needs a member's saved place.
- Erlang/OTP [monitors](https://erlang.org/documentation/doc-14.0-rc3/doc/reference_manual/processes.html#monitors)
  can be independent. A remote monitor reporting a lost connection cannot establish whether the process ended.
  [Erlang message passing](https://www.erlang.org/blog/message-passing/). Closing one prompt drops its monitor. A dropped
  connection cannot leave the room or prove that a person stopped typing. Use expiry even when disconnect cleanup exists.
- Elm [subscriptions](https://guide.elm-lang.org/effects/time) turn time into input for model updates. Its clock example
  draws from the current time. Borrow this for repainting Scout's working time and removing expired signs. Elm itself
  makes no promise about saving a room position or whether an update is written to a ledger.
- Discord's server default and channel override are useful precedents for attention rules. Borrow its bounded typing
  sign. Its documented bot API does not establish how concurrent user windows merge read positions, so Slack and Matrix
  give stronger evidence there.

## What follows for the ticket (inference)

The [room decision](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804507118) already puts membership
and posts in the room stream, and [the earlier open question](https://github.com/kamp-us/tea-fabrika/issues/3572#issuecomment-7804152745)
asks where the member keeps their place. A new service is unnecessary.

- Keep an independent temporary view for each prompt, and one durable private read-through position for the person in
  the room. Choosing Mark read on a complete, permitted range in either prompt advances the saved place. A stale
  update cannot move it back. Ordinary receipt, transmission, opening, scrolling outside the range and a background
  program reading room data do not acknowledge it. A prompt may keep an older scroll position even after the other
  prompt has advanced the saved position.
- Preserve the whole readable history even in mentions or quiet mode. A mode controls which new items are brought to
  Ada's attention. Count distinct room entries, even when the words match. Use the original post's identity
  after a lost response and a new identity for the intentionally repeated post
  ([post recovery](https://github.com/kamp-us/tea-fabrika/issues/3785#issuecomment-7894264055)).
- A stable stream position survives deletion. Drop the deleted post from unread and mention counts. After interrupted follow, read from the known position and only acknowledge a covered range. Current access
  must allow the history and its attention counts. A denied range or a revoked member must not be mistaken for a
  confirmed read. Define a fresh access check on rejoining.
- [S13](https://github.com/kamp-us/tea-fabrika/blob/321fb9ff1015cfcfe1cbea7e49c705e854f2e485/.kalfa/guidelines/programs/fabsh-screen.md#s13-a-working-sign-passes)
  already requires a temporary sign. Send only room, actor, kind and bounded validity to authorized live listeners.
  A sign has a short renewable lifetime and no room stream position. Expire it on the host and at the receiving prompt.
  A work clock is calculated from the live work's start, with expiry governing whether the sign is visible. It does
  not turn typing into work done, or a renewed sign into a saved event. On losing permission, remove the view's sign
  and stop delivering renewals. Fetch current signs on reconnect. A late renewal from an
  old connection cannot revive a sign. Private edits issue no signs
  ([proposal decision](https://github.com/kamp-us/tea-fabrika/issues/3780#issuecomment-7885461008)).

## What this cannot tell us

These are documented mechanisms and reported failures. We did not test server ordering of concurrent read updates. The sources cannot choose the project's defaults, exact expiry interval, or the policy for posts sent during
a break in access. A ten-second sign with renewal before expiry and a matching receiver timeout has a direct Discord
precedent. The [three-Mac rehearsal](https://github.com/kamp-us/tea-fabrika/issues/3643#issuecomment-7836985657) needs
to check what persisted and what was transmitted, including the absence of draft text and stale signs from the room log,
recovery and exports. The room's door decides access. The sources cannot prove those properties for kalfa.
