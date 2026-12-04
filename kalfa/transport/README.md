# @kalfa/transport

Move typed values over a socket. A value becomes one frame, a frame comes back as a typed value, and the sender's trace
rides along. The socket is Effect's own `Socket.Socket`, so any Effect socket Layer works (Node's WebSocket, the
browser's, the memory pair below) and Transport writes no socket code. Its core imports no other package of its repo, no Node
module and no Telemetry, so anything can import it. [`GLOSSARY.md`](./GLOSSARY.md) has the words.

## The chain

```ts
import { Effect, Schema, Stream } from "effect";
import { NodeSocket } from "@effect/platform-node";
import { Format, Transport } from "@kalfa/transport";

const Progress = Schema.TaggedStruct("Progress", { done: Schema.Int, of: Schema.Int });

clicks.pipe(
  Stream.map(count), // a stage: a plain stream function standing in for a program
  Transport.encode(Progress), // Stream<Frame, E | FormatError, R | Format>
  Transport.socket, // Stream<Frame, E | FormatError | SocketError, R | Format | Socket.Socket>
  Transport.decode(Progress), // Stream<Progress, E | FormatError | SocketError, R | Format | Socket.Socket>
  Stream.map(badge), // a stage
  Stream.runDrain,
  Effect.provide([NodeSocket.layerWebSocket(url), Format.layerJsonRpc]),
);
```

Each of the five functions keeps nothing from one frame to the next. A schema's own services join the stream's needs.

- `encode(schema)` writes each value as one frame, with no trace. A value the schema cannot write as JSON (a function, a
  cycle, `undefined` inside an array) fails with `FormatError` of `value` and writes no frame.
- `decode(schema)` reads each frame as a value and drops its trace. A frame that is no JSON fails with `FormatError` of
  `text`. JSON that is not one notification, or has an `id`, a `result` or an `error`, or has no `params.value`, fails
  with `message`. Another method word fails with `method`. A value the schema refuses fails with `value`. Never a defect.
- `encodeTraced` and `decodeTraced` are the same for `Traced<A>`, a value with `trace: Option<Tracer.ExternalSpan>`.
- `socket` sends the frames it is given and gives the frames it reads, both ways at once, so an end can answer what it
  reads while it is still sending. It makes one span, `transport.socket`, with Effect's own calls.

## The close

A close with code 1000 (RFC 6455's normal close) ends the stream cleanly, after every frame read before it. Any other
close fails the stream with Effect's own `SocketError` holding `SocketCloseError` with that code and reason. A failure of
the stream you gave to `socket` stays that failure and is never wrapped, even when it is a `SocketError` of close 1000: only
the close the socket itself reported ends the stream cleanly. When your stream ends nothing is closed, since
the far end may still send. The socket closes, with code 1000, when the scope of the chain ends.

## The format

`Format` is a service: how a value becomes data (`codecFor`), how data becomes a frame (`write`) and how a frame becomes
data (`read`). `Format.layerJsonRpc` is the one Transport ships, JSON-RPC 2.0, one notification in each frame:

```json
{"jsonrpc":"2.0","method":"value","params":{"value":{"_tag":"Progress","done":3,"of":10},"_meta":{"traceparent":"00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"}}}
```

- The method word is always `value`. Other words are for other messages of the protocol, and `decode` refuses them.
- The value is under `params.value`, never spread into `params`, so a bare string, a number or a value with its own
  `_meta` key all fit. It is written by Effect's JSON codec (`Schema.toCodecJson`), so a `BigInt` is a string and a
  `Uint8Array` is base64. Effect's codec writes `-0` as `0`, so `-0` comes back `0`.
- `Format.write` of data no JSON holds (a `BigInt`, a cycle) fails with `FormatError` of `value`. The stream functions
  never reach it, since the codec writes only JSON.
- Another format is another Layer of `Format`. No stream function changes.

## The trace

`encodeTraced` writes the span of a `Traced` value as `params._meta.traceparent`, with `tracestate` beside it when there
is one, as MCP carries trace context. `decodeTraced` reads it back as an `ExternalSpan` with the same trace id, span id
and sampled flag.

- The W3C `tracestate` has no field on Effect's `ExternalSpan`, so it is kept in the span's `annotations` under the
  `TraceState` key.
- A trace id shorter than 32 digits is written padded on the left with zeros. An id that is no W3C id (a capital letter, a
  dash, the wrong length, all zeros) writes no trace key at all, since the reader would drop it.
- A `tracestate` that is empty, longer than 512 characters or not printable ASCII is dropped, and its trace still crosses.
- A frame with a broken `traceparent` is a value with no trace, never an error. Plain `encode` writes no trace and plain
  `decode` drops one.

## The hello

A new connection starts with three frames, each one notification of the format: the gateway's `challenge`, the client's
`hello`, and the gateway's `answer`. Transport carries the challenge, the proof and the answer for the app and reads none
of them: each is the app's own schema.

```ts
import { Effect, Schema, Stream } from "effect";
import { NodeSocket } from "@effect/platform-node";
import { Format, Transport } from "@kalfa/transport";

const program = Effect.gen(function* () {
  const connected = yield* Transport.connect({
    versions: [1, 2],
    features: ["spans"],
    challenge: Challenge, // the app's schema
    hello: { schema: Proof, make: (challenge) => sign(challenge) }, // make is an Effect: signing needs a key
    answer: SignInAnswer, // the app's schema: admitted, waiting or refused
  });
  // connected: { version: 2, ping: Duration (30 seconds), answer: SignInAnswer["Type"], socket: Socket }

  yield* values.pipe(
    Transport.encode(Message),
    Transport.socket,
    Transport.decode(Message),
    Stream.runDrain,
    Effect.provideService(Socket.Socket, connected.socket), // the same open connection, no second dial
  );
}).pipe(Effect.scoped, Effect.provide([NodeSocket.layerWebSocket(url), Format.layerJsonRpc]));
```

```json
{"jsonrpc":"2.0","method":"challenge","params":{"value":{"nonce":"k3J9w"}}}
{"jsonrpc":"2.0","method":"hello","params":{"value":{"versions":[1,2],"features":["spans"],"proof":{"key":"ed25519:AAAA","signature":"c2ln"}},"_meta":{"traceparent":"00-0af7651916cd43dd8448eb211c80319c-b7ad6b7169203331-01"}}}
{"jsonrpc":"2.0","method":"answer","params":{"value":{"_tag":"Answer","version":1,"ping":30000,"answer":{"_tag":"admitted","name":"ada"}}}}
{"jsonrpc":"2.0","method":"answer","params":{"value":{"_tag":"NoSharedVersion","client":[3],"gateway":[1,2]}}}
```

- A protocol version is a whole number of 1 or more. The gateway picks the highest version both ends list. When they share
  none, the gateway's answer is `NoSharedVersion` with the two lists, and the client's `connect` fails with it. A gateway
  that names a version the client never listed fails `connect` with `NoSharedVersion` too, holding the one version it named.
- The hello says `features`, a list of what the client can do. Extra keys in a hello are ignored, so a later field breaks
  no older gateway. The ping is whole milliseconds above 0, read into a `Duration`.
- `connect` dials once. Effect dials every time a socket's reader is acquired, so a handshake and the stream that follows
  must share one acquisition. `connect` acquires the reader in the caller's `Scope` and returns that open connection as
  `socket`. A chain provided `socket` reads first the frames that came in the same batch as the answer, then the rest,
  and never dials again. Acquiring `socket`'s reader a second time fails with `SocketError` of `SocketOpenError`.
- `hello.make` returns an Effect, since signing needs a key. Its failure and its needs join `connect`'s, and its failure
  passes through as it is: Transport adds none of its own.
- A failed `connect` closes the connection at once. Transport's own refusals (`FormatError`, `NoSharedVersion`) close with
  the refusal close code, 4000, and the error's name as the reason. The app's own failure in `make` and a socket that
  failed close with 1000. A client may close with 1000 or a code of 3000 to 4999 only, so every protocol still works
  from a browser tab.
- The gateway's side is three functions of one frame, with no socket: `Transport.challenge(schema)(value)` writes the
  first frame, `Transport.accept({ versions, hello })(frame)` reads the hello and picks the version, and
  `Transport.answer(schema)(reply)` writes the answer or the `NoSharedVersion`.
- Spans: `connect` makes `transport.connect` with a child for each step it reaches (`transport.connect.challenge`,
  `transport.connect.hello`, `transport.connect.answer`), and each failure ends the step where it happened. `accept`,
  `challenge` and `answer` make `transport.accept`, `transport.challenge` and `transport.answer`. `transport.connect` and
  `transport.accept` carry `kalfa.transport.version`, `kalfa.transport.versions` and `kalfa.transport.features` on
  success, and no span holds the challenge, the proof or the answer. The hello carries the trace of its own span; the
  gateway's two frames carry none.

## The memory pair

```ts
import * as MemorySocket from "@kalfa/transport/memory";

const [left, right] = yield* MemorySocket.pair; // Effect<readonly [Socket, Socket], never, Scope>
```

Two joined sockets for a test: what one end writes, the other end reads, in order. Closing the reader scope of an end
fails a pull waiting on it, and the far end reads every frame written before, then a close of code 1000. A `CloseEvent`
written to an end closes both with its code and reason, when a browser's `WebSocket.close` takes the code (1000, or 3000 to
4999) and the end is the client's, the first of the pair: any other code fails the write with a `SocketWriteError` that holds an
`InvalidAccessError`, and closes nothing. The second end stands in for the gateway and sends any code a server sends. A write to an end that closed itself fails with `SocketWriteError`. A write to an end whose far end closed is dropped and
fails nothing, as a WebSocket drops it, and the close reaches the reader. There is no
capacity, as a browser's `WebSocket.send` has none.

## The Cloudflare gateway

`@kalfa/transport/cloudflare` is the half of the package that runs in a Durable Object. `@kalfa/transport/cloudflare/memory`
is a stand-in Durable Object for tests. Both use the platform's own types (`@cloudflare/workers-types`) and nothing of
any other Cloudflare library: `effect` is the one peer. The `/cloudflare` half needs one package of this repository,
`@kalfa/diagnostics`, for `Hidden.Cause`, the hidden cause of a `NoteError`. Set a compatibility date of 2026-04-07 or
later: on an older date the platform does not answer a client's close for the gateway, and the client sees 1006.

A `Gateway` is four calls a plain Durable Object class makes from its own methods, and `push`, which it calls from
anywhere it runs. The class holds one `ManagedRuntime`
built from the gateway's Layer, and each method passes its own arguments straight to a slot:

```ts
import { DurableObject } from "cloudflare:workers";
import { Layer, ManagedRuntime } from "effect";
import { Format } from "@kalfa/transport";
import { Gateway, Hibernation, serve } from "@kalfa/transport/cloudflare";

const handlers = serve({ frame: (connection, text) => connection.send(text) });

export class Chat extends DurableObject<Env> {
  // Built on the first event of each wake; the platform drops it when the object sleeps.
  readonly gateway = ManagedRuntime.make(
    handlers.pipe(Layer.provide([Hibernation.layer(this.ctx), Format.layerJsonRpc])),
  );

  fetch(request: Request) {
    // the app routes and checks `request` first; Transport knows no route
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade()));
  }
  webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketMessage(ws, message)));
  }
  webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketClose(ws, code, reason, wasClean)));
  }
  webSocketError(ws: WebSocket, error: unknown) {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketError(ws, error)));
  }
}
```

The runtime needs no disposing: the platform drops the whole object when it sleeps, and the gateway's Layer holds no
fiber and no timer.

`Hibernation` is the seam to the platform. `Hibernation.layer(this.ctx)` makes a `WebSocketPair`, accepts its server end
with `ctx.acceptWebSocket` and the socket's tags, and gives the `101` response holding the client end. Its `find(tag)`
is `ctx.getWebSockets(tag)`. The server's end is a `HeldSocket`:
four calls of the platform's own socket (`send`, `close`, `serializeAttachment` and `deserializeAttachment`), so a
class's own `ws` fits every slot as it is.

### serve: the three handlers

`serve` makes the Layer of a `Gateway` from three handlers. The app writes no slot and no socket code:

```ts
import { Effect, Schema } from "effect";
import { serve } from "@kalfa/transport/cloudflare";

const handlers = serve({
  note: Schema.Struct({ seen: Schema.Int }), // the note's schema; leave it out for a connection with no note
  open: (connection) => connection.send("welcome"),
  frame: (connection, text) =>
    Effect.gen(function* () {
      const note = yield* connection.note; // Effect<Option<{ seen }>, NoteError>
      yield* connection.save({ seen: (note._tag === "Some" ? note.value.seen : 0) + 1 });
      yield* connection.send(text);
    }),
  closed: (connection, { code, reason }) => Effect.void, // `open` and `closed` may be left out
});
```

- `open` runs once, when the socket is accepted, before any frame. `frame` runs once for each frame, with its text
  (bytes are read as UTF-8), in the order sent, and never two at once for one connection. `closed` runs once, when the
  connection ends, with the code and reason it ended with.
- A `Connection` has an `id` (a `ConnectionId`, the same in every call across every sleep), `send`, `close`, and the
  note: `note` reads it, `save` writes it.
- The note is the small value the app keeps with one connection. It lives in the socket's attachment, so it lives
  through the gateway sleeping, and it ends with the connection. A note that does not fit its schema, one the platform
  refuses (above 16,384 bytes of JSON, or not cloneable) and a saved note the schema no longer reads fail `save` or
  `note` with a `NoteError` of `encode`, `write` or `decode`. The connection stays open and the note before stays. The
  cause of a `NoteError` is hidden (`Redacted`), since the platform's error can quote the note.
- A handler that fails or dies closes the connection with 1011 and no reason, and `closed` runs once with that close.
  So does a frame whose count cannot be written, as when the note fills the attachment while the count gains a digit:
  the frame is not handled, and a refusal span records it. `closed` runs once even when the closing mark cannot be written.
  `close` from a handler ends the client's stream with the code and reason given (1000, or 3000 to 4999, and a reason of
  at most 123 bytes: `CloseCode` and `CloseReason` refuse the rest), and `closed` runs in that same call, once. The
  platform's close event that follows leaves a `transport.close.after` event on its span and runs nothing.
- Each `open`, `frame`, `closed` and refusal makes one span named `transport.serve`, with `kalfa.transport.event`,
  `kalfa.transport.connection` and, on `closed`, `kalfa.transport.frames` (the count of frames), `kalfa.transport.close.code` and
  `kalfa.transport.close.origin` (who started the end: `app`, `client`, `failure` or `error`). The reason text stays out. A frame's span is a
  child of the frame's own trace. `upgrade({ traceFrames: false })` runs the frames of that connection with the tracer
  off, and `open`, `closed` and the refusals still make their spans.
- A message to a socket that `serve` did not accept closes it with 1011 and runs no handler. No frame, note, close
  reason or trace text is written to a span, a log line or the attachment, apart from the note itself.

The hello on a served gateway: `open` makes the challenge, saves it as the note, and sends it with
`Transport.challenge`. The object may sleep before the hello comes, and a sleep drops all memory, so the challenge lives
only in the note. `frame` reads the note, runs `Transport.accept` on the hello, checks the proof against the saved
challenge, and sends `Transport.answer`. The client's `connect` gets the app's answer whole, and every call has the same
connection id across the sleep. A challenge kept in a variable instead is gone after the sleep, and the proof matches
nothing.

### Pushing to open connections

`push` sends one value, as one frame, to the open connections a target picks, from outside any handler: an alarm, an
RPC method or a plain `fetch`. A connection gets its tags at `upgrade`, once; the platform cannot change them later.

```ts
import { Gateway, Tag, Target } from "@kalfa/transport/cloudflare";

export class Board extends DurableObject<Env> {
  // the runtime, `webSocketMessage`, `webSocketClose` and `webSocketError` as above

  fetch(request: Request) {
    const pane = Tag.make(`pane:${paneOf(request)}`); // the app routes and checks the request first
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade({ tags: [pane] })));
  }

  // Called when a pane's output grows: no socket event is running.
  shown(pane: string, entry: typeof Shown.Type) {
    return this.gateway.runPromise(
      Gateway.use((gateway) => gateway.push(Target.cases.tag.make({ tag: Tag.make(`pane:${pane}`) }), Shown, entry)),
    );
  }
}
```

- A `Target` is `tag` (every open connection carrying the tag) or `connection` (the one connection with an id, such as
  the page that pressed). `push` gives `Effect<void, FormatError>`: a value the schema refuses fails it with a
  `FormatError` of `value`, and no frame is sent.
- The frame is the notification `Transport.encode` writes, so a page reads it with `Transport.decode` or
  `Transport.decodeTraced` on the stream it already has. It carries the trace of the push's own span.
- `push` asks the platform for the sockets every time, so it finds them after a sleep. It skips a socket the gateway did
  not accept, one whose connection is closing, and one that is not the connection an id names; it closes none of them.
  A send that throws is dropped, and the rest still get the frame. It takes no connection's lock, so a slow `frame`
  handler never holds it up.
- A connection takes at most 9 distinct tags (a repeat counts once), each 1 to 254 bytes of UTF-8: `Tag` refuses the
  rest, and `upgrade` dies on more than 9. The gateway owns the platform's tag space: it stores an app's tag as
  `t:<tag>` and the connection's id as `c:<id>`, so an app's tag never reaches a connection by its id. A class that
  reads `ctx.getTags(ws)` itself sees these forms.
- Each push makes one span, `transport.push`, a child of the caller's, with `kalfa.transport.push.to` (`tag` or
  `connection`) and the counts `found`, `sent`, `skipped` and `dropped` under the same prefix. No tag, id or value is
  written to it, since a tag may hold a person's key.

### The stand-in

```ts
import * as MemoryGateway from "@kalfa/transport/cloudflare/memory";

const object = yield* MemoryGateway.make(handlers); // Effect<MemoryGateway, never, Scope>
const client = yield* object.connect(); // a Socket: the client's end, as the app's route would call gateway.upgrade()
yield* object.sleep; // the Layer and all its memory are dropped, and built again on the next event
```

It keeps the platform's rules, and the same laws run on it and on real workerd:

- An object with only hibernatable sockets sleeps after about 10 idle seconds (real workerd slept after 12), and its
  sockets stay open. `sleep` does it at once. Attachments live through it, and memory does not: the next event builds the
  Layer again.
- A message is delivered as soon as the client writes it, even while an earlier call still runs, one call for each
  message, in the order written.
- An attachment is stored as a `structuredClone` of its encoded value, so a change after the write is not seen. It is
  refused above 16,384 bytes of JSON text in UTF-8, or when it cannot be cloned: the stand-in's socket throws, as the
  platform's does, and the value before stays. Its socket is a plain object with the platform's four synchronous calls,
  so the gateway reads and writes it as it reads and writes the platform's.
- A socket is a new object for each event. The platform does not promise that (real workerd hands the same object to the
  events of one wake), so a gateway that keys on a socket's identity fails here, and nothing may.
- After a server `close`, `send` throws a `TypeError` and the attachment can still be read. The platform's close event
  comes in an event of its own, at any point after the close, with the server's own code, no
  reason and the attachment kept. A second `close` changes nothing. After a client `close`, one event comes, with the
  client's code and reason, and a `close()` that answers it gives no second event.
- A null or undefined attachment reads back as `missing`, and a value read is a clone too: what the reader changes is not
  seen by the next read.
- A socket is accepted with tags as workerd takes them: at most 10 distinct, a repeat counting once, each at most 256
  bytes of UTF-8 (workerd's message says characters, and it counts bytes). More throws, and no socket is accepted.
  `find` lists a socket under each of its tags, in the order accepted, through every sleep, until its close or error
  event has run, so a socket the server closed is still listed until then.
- `stranger` is a socket accepted outside the gateway, with no attachment, and `accept(tags)` is one with raw platform
  tags. `call(use)` runs a call of the gateway outside any socket event, as an alarm or an RPC method would.
  `drop(socket)` is the one call only the stand-in has: the platform reports the socket broken, and the object gets an
  error event.

## What never shows a frame

A frame can hold a person's secret, such as the app's sign-in proof. `FormatError` and `NoSharedVersion` hold their
reason or their two lists and nothing else: no frame, no value and no cause. The spans of the hello hold no challenge, proof
or answer, and Transport writes no log line. So the rendered error, the span and the logs never hold a frame.
