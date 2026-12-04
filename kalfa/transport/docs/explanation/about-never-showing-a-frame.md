# About never showing a frame

A frame can hold a person's secret. A sign-in proof, a message, a token in an app's own value: Transport cannot tell
which frames are safe to show, so it shows none.

## Errors say why, not what

`FormatError` holds one word, its reason: `text`, `message`, `method` or `value`. `NoSharedVersion` holds the two lists
of versions, which are public facts. Neither holds the frame, the value or a cause. `NoteError` holds a cause, since the
platform's own error is useful when a note will not save, but the cause is in a `Redacted`: it prints as hidden, and
reading it is a call you make on purpose.

So a rendered error, a span and a log line can be shipped anywhere without a review of what they might quote. The cost
is that an error alone does not show which frame was bad. Finding that out is a debugging step, done where the frame
already is.

## Spans count, they do not quote

The spans say what happened and to which connection: the event, the connection id, the frame count, the close code,
who started the end. They never hold a frame, a note, a close reason, a challenge, a proof or an answer. A close reason
is the app's text, so it is left out too. Transport writes no log line at all.

## Carry the proof, never read it

The hello carries three values: the gateway's challenge, the client's proof and the app's answer. Each is the app's own
schema. Transport moves them and checks they fit their schemas, but it never reads what they mean, and it has no
refusal of its own for a bad proof. Who is signing in, and whether they may, belongs to the app.

This keeps the package small and keeps its spans clean. It also means the same hello works for a signed key, a
one-time code or a session cookie: the package does not change when the app's sign-in does.

## Close codes a browser can send

When `connect` refuses a connection itself, it closes with 4000 and the error's name. A browser's `WebSocket.close`
takes only 1000 and 3000 to 4999, so a code such as RFC 6455's 1002 would throw in a browser tab. Picking the first
code of the range an app may use keeps every refusal sendable from every client.
