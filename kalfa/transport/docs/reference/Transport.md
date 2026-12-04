# `Transport`

`@kalfa/transport` exports the namespace `Transport`: five stream functions, the client's `connect`, and the gateway's
three functions of the hello.

```ts
import { Transport } from "@kalfa/transport";
```

## The stream functions

Each is a plain function of streams, for `Stream.pipe`. None keeps anything from one frame to the next. A schema's own
services join the stream's needs.

| Function               | Takes                     | Gives                                                 |
| ---------------------- | ------------------------- | ----------------------------------------------------- |
| `encode(schema)`       | `Stream<A, E, R>`         | `Stream<Frame, E \| FormatError, R \| Format>`        |
| `encodeTraced(schema)` | `Stream<Traced<A>, E, R>` | `Stream<Frame, E \| FormatError, R \| Format>`        |
| `decode(schema)`       | `Stream<Frame, E, R>`     | `Stream<A, E \| FormatError, R \| Format>`            |
| `decodeTraced(schema)` | `Stream<Frame, E, R>`     | `Stream<Traced<A>, E \| FormatError, R \| Format>`    |
| `socket`               | `Stream<Frame, E, R>`     | `Stream<Frame, E \| SocketError, R \| Socket.Socket>` |

- **`encode`** writes each value as one frame, with no trace. A value the schema cannot write as JSON (a function, a
  cycle, `undefined` inside an array) fails with `FormatError` of `value` and writes no frame.
- **`encodeTraced`** writes the value's trace too. A trace whose ids are no W3C ids writes no trace key. A trace id
  shorter than 32 digits is padded on the left with zeros.
- **`decode`** reads each frame as a value and drops its trace. It fails with `FormatError` of `text`, `message`,
  `method` or `value` (see [errors](./errors.md#formaterror)), and never with a defect.
- **`decodeTraced`** reads the trace too. A broken trace gives `Option.none()`, never an error.
- **`socket`** sends the frames it is given and gives the frames the socket reads, both ways at once. A frame of bytes
  is read as text on its own, so half a character at the end of one frame is no part of the next.

### How `socket` ends

- A close with 1000 from the far end ends the stream cleanly, after every frame read before it.
- Any other close fails the stream with Effect's `SocketError`, holding a `SocketCloseError` with that code and reason.
- A failure of the stream you gave stays that failure, never wrapped, even when it is a `SocketError` of close 1000.
- When the stream you gave ends, nothing is closed, since the far end may still send.
- The socket closes, with 1000, when the scope of the chain ends.
- On a socket `connect` gave, a stall fails the stream with `Stalled`, the error itself (see [the ping](#the-ping)).

## The client's hello

```ts
Transport.connect(options): Effect<
  Connected<A>,
  NoSharedVersion | SocketError | FormatError | Stalled | E,
  Socket.Socket | Format | Scope | R
>
```

| Option      | Type                                                   | Meaning                                                  |
| ----------- | ------------------------------------------------------ | -------------------------------------------------------- |
| `versions`  | `ReadonlyArray<number>`                                | The protocol versions the client speaks, each 1 or more. |
| `features`  | `ReadonlyArray<string>`                                | What the client can do.                                  |
| `challenge` | `Schema`                                               | The app's schema of the gateway's first frame.           |
| `hello`     | `{ schema, make: (challenge) => Effect<Proof, E, R> }` | The app's proof: its schema, and how it is made.         |
| `answer`    | `Schema`                                               | The app's schema of the gateway's answer.                |

1. It reads the first frame as the challenge, method word `challenge`.
2. It calls `make` with the challenge, and sends the hello, method word `hello`, with its versions, features and proof,
   and the trace of its own span.
3. It reads the answer, method word `answer`, and gives `Connected`: the version, the ping and the app's answer, and
   `socket`, the open connection.

- The connection is dialed once, in the caller's `Scope`. A chain provided `socket` reads the frames that came in the
  answer's batch first and never dials again. Acquiring `socket`'s reader a second time fails with `SocketError` of
  `SocketOpenError`.
- A gateway that answers `NoSharedVersion`, or names a version the client did not list, fails `connect` with
  `NoSharedVersion`. In the second case it holds the one version the gateway named.
- `make`'s failure and needs join `connect`'s. Its failure passes through as it is.
- It waits `ConnectWait` for the challenge, and again for the answer; a frame that has not come fails it with
  `Stalled`, `waiting` set to `challenge` or `answer`.
- A failed `connect` closes the connection at once. `FormatError`, `NoSharedVersion` and `Stalled` close with 4000 and
  the error's name as the reason; `make`'s failure and the socket's close with 1000.

## The gateway's hello

Three functions of one frame. They touch no socket, no clock and no state.

| Function                             | Takes                            | Gives                                                          |
| ------------------------------------ | -------------------------------- | -------------------------------------------------------------- |
| `challenge(schema)(value)`           | the app's challenge              | `Effect<Frame, FormatError, Format>`                           |
| `accept({ versions, hello })(frame)` | the client's hello frame         | `Effect<Hello<Proof>, NoSharedVersion \| FormatError, Format>` |
| `answer(schema)(reply)`              | `Answer<A>` or `NoSharedVersion` | `Effect<Frame, FormatError, Format>`                           |

- `challenge` and `answer` write no trace.
- `accept` picks the highest version both lists hold. With none in common it fails with `NoSharedVersion`, holding the
  two lists as given. It decodes the proof with the app's schema only, and ignores extra keys in the hello, so a later
  field breaks no older gateway.
- `answer` writes the version, the ping as whole milliseconds above 0, and the app's answer whole. Given a
  `NoSharedVersion`, it writes that refusal instead.

## On the wire

A protocol version is a whole number of 1 or more. The ping is whole milliseconds above 0, read into a `Duration`.

```text
{"jsonrpc":"2.0","method":"challenge","params":{"value":{"nonce":"k3J9w"}}}
{"jsonrpc":"2.0","method":"hello","params":{"value":{"versions":[1,2],"features":["spans"],"proof":{"signed":"…"}},"_meta":{"traceparent":"00-…-01"}}}
{"jsonrpc":"2.0","method":"answer","params":{"value":{"_tag":"Answer","version":2,"ping":30000,"answer":{"_tag":"admitted","name":"ada"}}}}
{"jsonrpc":"2.0","method":"answer","params":{"value":{"_tag":"NoSharedVersion","client":[3],"gateway":[1,2]}}}
```

The format is [`Format.layerJsonRpc`](./Format.md); another format writes other text.

## The ping

- A socket `connect` gave pings at the interval the answer named, while a chain reads it. The first ping goes one
  interval in. A ping still unanswered at the next fails the chain with `Stalled`, `waiting: "pong"`, and closes the
  socket with 4000 and the reason `Stalled`.
- Only the exact pong text clears a ping, and the chain never reads a pong. Every other frame reaches it.
- A pong counts when it comes, even while a stage is busy: the socket is read on a loop of its own, which holds up to 64
  batches the chain has not asked for yet. A chain that falls further behind holds back its pongs too, and stalls.
- `ConnectWait` is a `Context.Reference` of a `Duration`, 10 seconds by default. `ConnectWait.layer(wait)` sets it.
- `Transport.pingFrames: Effect<{ ping: Frame; pong: Frame }, never, Format>` gives the two fixed frames. In JSON-RPC:

```json
{"jsonrpc":"2.0","method":"ping","params":{"value":null}}
{"jsonrpc":"2.0","method":"pong","params":{"value":null}}
```

## Settings

`@kalfa/transport/Settings` is the one entry point that loads `@kalfa/config`.

| Export            | Meaning                                                                                       |
| ----------------- | --------------------------------------------------------------------------------------------- |
| `pingInterval`    | The setting `transport.ping-interval`, a `PingInterval`, default `30 seconds`.                |
| `connectWait`     | The setting `transport.connect-wait`, a `ConnectWaitText`, default `10 seconds`.              |
| `all`             | Both, to join into an app's own group.                                                        |
| `durations`       | `(values) => { ping, connectWait }`, both as a `Duration`.                                    |
| `PingInterval`    | Config's duration text above zero, branded.                                                   |
| `ConnectWaitText` | The same, branded for the wait.                                                               |
| `Values`          | What `durations` reads: a record with `pingInterval` and `connectWait`, each checked already. |
