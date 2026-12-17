# The gateway

`@kalfa/transport/cloudflare` is the half of the package that runs in a Durable Object. It uses the platform's own
types (`@cloudflare/workers-types`) and nothing of any other Cloudflare library. It needs a compatibility date of
2026-04-07 or later.

```ts
import {
  CloseCode,
  CloseReason,
  ConnectionId,
  Gateway,
  Hibernation,
  NoteError,
  serve,
  Tag,
  Target,
} from "@kalfa/transport/cloudflare";
import type { Connection, HeldSocket } from "@kalfa/transport/cloudflare";
```

## `Gateway`

The service a Durable Object class mounts: one slot for each thing the platform calls, and `push`.

| Slot                                         | Shape                                              | Called from the class's                                             |
| -------------------------------------------- | -------------------------------------------------- | ------------------------------------------------------------------- |
| `upgrade(options?)`                          | `Effect<Response>`                                 | `fetch`, once the app has routed and checked the request            |
| `push(to, schema, value)`                    | `Effect<void, FormatError, S["EncodingServices"]>` | any method outside a socket event: an RPC method, an alarm, `fetch` |
| `webSocketMessage(ws, message)`              | `Effect<void>`                                     | `webSocketMessage`                                                  |
| `webSocketClose(ws, code, reason, wasClean)` | `Effect<void>`                                     | `webSocketClose`                                                    |
| `webSocketError(ws, error)`                  | `Effect<void>`                                     | `webSocketError`                                                    |

- `upgrade` accepts a new socket through `Hibernation` and gives the `101` response to return from `fetch`. Its
  options: `traceFrames: false` runs that connection's frames with the tracer off, and `tags` gives it up to 9 distinct
  `Tag`s (a repeat counts once), set once. An option that is not there, or more than 9 distinct tags, dies before any
  socket is accepted.
- The platform stores a connection's tags as `t:<tag>`, after its own id as `c:<id>`, so an app's tag never reaches a
  connection by its id. `ctx.getTags(ws)` on a gateway socket shows these forms.
- Each slot takes the platform's own socket as a `HeldSocket`. The socket may be the same object for each event of one
  wake, or a new one, so the gateway never keys on a socket's identity.
- No slot fails: a handler's failure closes its connection, and the platform never sees it. `upgrade` dies, and so does
  not return, on an option that is not there or when the platform refuses the socket (see `Hibernation`).

### `push(to, schema, value)`

Sends one value, as one frame, to every open connection the `Target` picks.

- The value is written once, as the notification `Transport.encode` writes, carrying the trace of the push's own
  span. A value the schema refuses fails the push with a `FormatError` of `value`, and no frame is sent.
- It asks the platform for the sockets with the target's tag on every call (`Hibernation`'s `find`), so it finds them
  after a sleep. It keeps nothing in memory.
- It skips a socket the gateway did not accept or whose state it cannot read, a connection that is closing, and, for a
  `connection` target, a socket whose own state holds another id. It closes none of them.
- A send that throws is dropped, and the rest still get the frame.
- It takes no connection's lock, so a held `frame` handler does not hold it up.
- A `Target` a cast lets through, which the schema refuses, makes it die.

## `serve(options)`

`Layer<Gateway, never, Hibernation | Format | R>`. Builds a `Gateway` from handlers. The handlers' needs join the
Layer's; their failures close the connection. Each build sets the ping and its pong as the object's auto-response, so
the platform answers a ping, awake or asleep, and no handler sees it.

| Option   | Type                                                           | Required | Runs                                                      |
| -------- | -------------------------------------------------------------- | -------- | --------------------------------------------------------- |
| `note`   | `Schema`                                                       | no       | The note's schema. Left out, the connection has no note.  |
| `open`   | `(connection) => Effect<void, E, R>`                           | no       | Once, when the socket is accepted, before any frame.      |
| `frame`  | `(connection, frame: Frame) => Effect<void, E, R>`             | yes      | Once for each frame, in the order sent.                   |
| `closed` | `(connection, event: Socket.CloseEvent) => Effect<void, E, R>` | no       | Once, when the connection ends, with its code and reason. |

- A frame of bytes is read as UTF-8 text. One connection's handlers never run two at once.
- A handler that fails or dies closes the connection with 1011 and no reason, and `closed` runs once with that close.
- A frame whose count cannot be written, as when the note fills the attachment while the count gains a digit, is not
  handled: the connection closes with 1011 and a refusal span records it.
- `closed` runs once. When the mark that says it ran cannot be written, the gateway remembers it in memory instead,
  which holds for the rest of that wake only. After a close the gateway started, the
  platform's close event leaves a `transport.close.after` event on its span and runs nothing.
- A message to a socket `serve` did not accept closes it with 1011 and runs no handler.
- `serve` keeps nothing of a connection in memory but a lock. The id, the note and the frame count live in the socket's
  attachment.

## `Connection<N>`

What a handler is given for one socket. It is a small record of calls, built again for each event.

| Field                   | Shape                          | Does                                                                                        |
| ----------------------- | ------------------------------ | ------------------------------------------------------------------------------------------- |
| `id`                    | `ConnectionId`                 | The same in every call across every sleep. A reconnect gets a new one.                      |
| `send(frame)`           | `Effect<void>`                 | Sends a frame. After the connection ended it does nothing and fails nothing.                |
| `close(code?, reason?)` | `Effect<void>`                 | Closes with the code (1000 when none) and reason, and runs `closed` once, in the same call. |
| `note`                  | `Effect<Option<N>, NoteError>` | Reads the note. `Option.none()` until the first `save`.                                     |
| `save(note)`            | `Effect<void, NoteError>`      | Writes the note. On failure the note before stays.                                          |

A connection is reached from inside its own handlers, or by a [`push`](#pushto-schema-value) to its id or a tag it
carries.

## Values

| Export         | Schema of                                                                           | Refuses                                 |
| -------------- | ----------------------------------------------------------------------------------- | --------------------------------------- |
| `CloseCode`    | A code a socket may be closed with: 1000, or 3000 to 4999                           | Every other number                      |
| `CloseReason`  | The reason of a close: at most 123 bytes of UTF-8                                   | A longer string                         |
| `ConnectionId` | The id of one connection, a branded string made by the gateway                      | Any non-string                          |
| `Tag`          | A word a push picks a connection by: 1 to 254 bytes of UTF-8                        | The empty string, and 255 bytes or more |
| `Target`       | Who a push goes to: `tag` (`{ tag: Tag }`) or `connection` (`{ id: ConnectionId }`) | Any other shape                         |

`NoteError` is on [errors](./errors.md#noteerror).

Each is a schema and a type of the same name. `CloseCode.make(1002)` throws on a code it refuses; decode outside text
with `Schema.decodeUnknownEffect(CloseCode)`.

## `Hibernation`

The service that accepts a socket the object may sleep with, finds the sockets it holds, and sets the object's
auto-response: `upgrade: (tags) => Effect<readonly [Response, HeldSocket]>`,
`find: (tag) => Effect<ReadonlyArray<HeldSocket>>` and `autoRespond: (request: string, response: string) => Effect<void>`.
`upgrade` and `find` take the platform's raw tags; the gateway makes and checks them.

- `Hibernation.layer(ctx)` is its Cloudflare Layer, made from the object's own `ctx`: it uses `acceptWebSocket`,
  `getWebSockets` and `setWebSocketAutoResponse` only. `upgrade` makes a `WebSocketPair`, hands its server end to
  `ctx.acceptWebSocket` with the tags, and gives a `101` response holding the client end. `find` is
  `ctx.getWebSockets(tag)`.
- A `ctx` that refuses the socket throws, and `upgrade` dies: at the platform's limit of sockets for one object, or of
  tags (read in order: any entry once 10 distinct are held, a repeat too, or one over 256 bytes of UTF-8).
- `find` lists a socket until its close or error event has run, so a socket it gives may be closing.
- The platform delivers no message to the object until `fetch` returns, so what a gateway sends before that arrives
  before any frame can.
- The stand-in's Layer is made by [`@kalfa/transport/cloudflare/memory`](./cloudflare-memory.md).

## `HeldSocket`

`Pick<WebSocket, "send" | "close" | "serializeAttachment" | "deserializeAttachment">` of the platform's own socket. The
platform's socket fits as it is, so a class passes its own `ws` straight to every slot.

## The note

The note lives in the socket's attachment, beside the gateway's own id and frame count.

- It is stored as its schema's encoded value, so it lives through the object sleeping, and it ends with the connection.
- The platform refuses an attachment above 16,384 bytes of JSON, or one it cannot clone.
- `save` and `note` fail with [`NoteError`](./errors.md#noteerror). The connection stays open.
- No frame, close reason or trace text is written to the attachment, a span or a log line. The note itself is the only
  app value in the attachment.
