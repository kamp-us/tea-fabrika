# Errors and close codes

The package has four errors of its own. None holds a frame or a value, and none shows a cause, since a frame can hold
a person's secret. `FormatError` holds its reason, `NoSharedVersion` its two lists, `Stalled` what never came, and `NoteError`
its reason and a hidden cause.

## `FormatError`

From `@kalfa/transport`. A frame or a value the format refuses. Fields: `reason`.

| `reason`  | Meaning                                                          |
| --------- | ---------------------------------------------------------------- |
| `text`    | Text that is not the format's own, such as text that is no JSON. |
| `message` | The format's text that is not one message of a value.            |
| `method`  | A message with another method word.                              |
| `value`   | A value that does not fit its schema, read or written.           |

## `NoSharedVersion`

From `@kalfa/transport`. The client and the gateway list no version in common. Fields: `client` and `gateway`, the two
lists of protocol versions. When the gateway named a version the client never listed, `gateway` holds that one version.

## `Stalled`

From `@kalfa/transport`. The gateway sent no pong by the next ping, or no challenge or answer within `ConnectWait`.
Fields: `waiting`, one of `challenge`, `answer` or `pong`. `connect` fails with it for the first two, and a chain
`socket` reads fails with it for the third. Either way the client closes the socket with 4000 and the reason `Stalled`.
Transport never connects again by itself.

## `NoteError`

From `@kalfa/transport/cloudflare`. A note that could not be saved or read. Fields: `reason` and `cause`.

| `reason` | Meaning                                                           |
| -------- | ----------------------------------------------------------------- |
| `encode` | The note does not fit its schema.                                 |
| `write`  | The platform refuses the attachment: too large, or not cloneable. |
| `decode` | A saved note the schema no longer reads.                          |

The `cause` is hidden in a `Redacted`, since the platform's error can quote the note. Read it with `Redacted.value`.

## The socket's own errors

A socket that cannot be reached, closes with a code other than 1000, or fails a write fails with Effect's own
`SocketError`, as it is. Transport adds no error of its own for a socket but `Stalled`.

## Close codes

| Code         | Sent by                | When                                                                                                                  |
| ------------ | ---------------------- | --------------------------------------------------------------------------------------------------------------------- |
| 1000         | either end             | A normal close: the scope of a chain ended, or `connect` failed with the app's or the socket's failure.               |
| 1006         | the platform           | The socket broke. The gateway's `closed` gets it on the platform's error event.                                       |
| 1011         | the gateway            | A handler failed or died, a frame's count could not be written, or a socket the gateway does not know sent a message. |
| 4000         | the client             | Transport refused the connection, `FormatError` or `NoSharedVersion`, or it stalled. The reason is the error's name.  |
| 3000 to 4999 | the app                | Its own `connection.close`. A client may close with 1000 or this range only.                                          |
