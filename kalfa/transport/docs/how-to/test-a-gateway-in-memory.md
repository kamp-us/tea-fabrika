# How to test a gateway in memory

`@kalfa/transport/cloudflare/memory` is a stand-in Durable Object. It runs your handlers in Node, keeps the platform's
rules, and sleeps when you tell it to, so a test sees what a sleep does to your gateway without a Worker.

## Run your handlers in the stand-in

Give `make` the Layer of your handlers, with the format provided. `connect` is one client connecting, as your route
would call `upgrade`. Its end is a `Socket.Socket`, so the stream functions work on it:

```ts
const handlers = serve({
  note: Schema.Struct({ seen: Schema.Int }),
  frame: (connection) =>
    Effect.gen(function* () {
      const note = yield* connection.note;
      const seen = (note._tag === "Some" ? note.value.seen : 0) + 1;
      yield* connection.save({ seen });
      yield* connection.send(`seen ${seen}`);
    }),
});

const program = Effect.gen(function* () {
  const object = yield* MemoryGateway.make(handlers.pipe(Layer.provide(Format.layerJsonRpc)));
  const client = yield* object.connect();

  const replies = yield* Stream.make("a", "b").pipe(
    Stream.tap(() => object.sleep), // the object sleeps before each frame: its memory goes, the note stays
    Transport.socket,
    Stream.take(2),
    Stream.runCollect,
    Effect.provideService(Socket.Socket, client),
  );

  console.log(replies); // [ 'seen 1', 'seen 2' ]
});
```

The note counted across both sleeps. `sleep` drops the gateway's Layer and everything it built, as the platform drops
the object; a count kept there would start again after each sleep.

## Use the stand-in's other calls

- `object.connect({ traceFrames: false })` connects as `upgrade({ traceFrames: false })` would.
- `object.stranger` is a socket the class accepted itself, outside the gateway. A message on it shows what your gateway
  does with a socket it does not know: it closes it with 1011.
- `object.drop(client)` has the platform report the socket broken, so the object gets an error event. Only the stand-in
  can do this.

The stand-in is stricter than the platform in one way: it hands your gateway a new socket object for every event, so a
gateway that keys on a socket's identity fails here. The platform does not promise the same object either, so such a
gateway would break there without warning.

## Test a client without a gateway

For code that only needs a far end, `@kalfa/transport/memory`'s `pair` gives two joined sockets. The first end is the
client's, the second stands in for the gateway's. See the [tutorial](../tutorials/first-values.md) for a full program, and
[the memory pair](../reference/memory.md) for its rules.
