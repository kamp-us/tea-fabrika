# How to stream values over a real socket

The stream functions need a `Socket.Socket` and a `Format`. Any Effect socket Layer gives the first, so the chain that
runs over the memory pair runs over a real WebSocket unchanged.

## Stream over Node's WebSocket

Install `@effect/platform-node` at Effect's version, and provide its WebSocket Layer with the format:

```ts
import { NodeSocket } from "@effect/platform-node";
import { Format, Transport } from "@kalfa/transport";
import { Effect, Schema, Stream } from "effect";

const Progress = Schema.TaggedStruct("Progress", { done: Schema.Int, of: Schema.Int });

const program = Stream.make(
  Progress.make({ done: 1, of: 2 }),
  Progress.make({ done: 2, of: 2 }),
).pipe(
  Transport.encode(Progress),
  Transport.socket,
  Transport.decode(Progress),
  Stream.runForEach((progress) => Effect.log(progress)),
  Effect.provide([NodeSocket.layerWebSocket("wss://example.test/socket"), Format.layerJsonRpc]),
);
```

In a browser, provide `@effect/platform-browser`'s WebSocket Layer instead. Nothing else changes.

- `socket` sends and reads at once, so an end can answer what it reads while it is still sending.
- When your stream of values ends, nothing is closed: the far end may still send. The socket closes, with 1000, when
  the scope of the chain ends.
- A close with 1000 from the far end ends the stream cleanly. Any other close fails it with Effect's `SocketError`.

## Keep the connection connect opened

Effect dials each time a socket's reader is acquired. After [`connect`](./connect-with-a-hello.md), run the chain on the
socket it returns, so the stream uses the same connection and never dials again:

```ts
const session = Effect.gen(function* () {
  const connected = yield* Transport.connect({
    versions: [1],
    features: [],
    challenge: Challenge,
    hello,
    answer: SignIn,
  });

  yield* values.pipe(
    Transport.encode(Progress),
    Transport.socket,
    Transport.decode(Progress),
    Stream.runForEach((progress) => Effect.log(progress)),
    Effect.provideService(Socket.Socket, connected.socket),
  );
}).pipe(
  Effect.scoped,
  Effect.provide([NodeSocket.layerWebSocket("wss://example.test/socket"), Format.layerJsonRpc]),
);
```

The chain reads first the frames that came in with the answer, then the rest. Acquiring `connected.socket`'s reader a
second time fails with a `SocketError` of `SocketOpenError`.
