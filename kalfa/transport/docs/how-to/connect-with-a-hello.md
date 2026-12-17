# How to connect with a hello

A new connection starts with three frames: the gateway's challenge, the client's hello and the gateway's answer.
Transport carries the challenge, the proof and the answer for your app and reads none of them: each is your own schema.
Your app decides what a proof is, how to check it, and what an answer says.

## Connect as a client

Give `connect` your protocol versions, your features, and your three schemas. `hello.make` turns the challenge into
your proof, as an Effect, since signing often needs a key:

```ts
const Challenge = Schema.Struct({ nonce: Schema.String });
const Proof = Schema.Struct({ signed: Schema.String });
const SignIn = Schema.Union([
  Schema.TaggedStruct("admitted", { name: Schema.String }),
  Schema.TaggedStruct("refused", {}),
]);
```

```ts
const connected =
  yield *
  Transport.connect({
    versions: [1, 2],
    features: ["spans"],
    challenge: Challenge,
    hello: {
      schema: Proof,
      make: (challenge) => Effect.succeed({ signed: `signed ${challenge.nonce}` }),
    },
    answer: SignIn,
  }).pipe(Effect.provideServiceEffect(Socket.Socket, object.connect()));
console.log(connected.version, Duration.format(connected.ping), connected.answer);
```

```text
2 30s { _tag: 'admitted', name: 'ada' }
```

- `connect` needs a `Socket.Socket`, a `Format` and a `Scope`. The connection stays open until the scope ends.
- It fails with `NoSharedVersion` when the two ends share no version, with `FormatError` when a frame does not fit, with
  the socket's `SocketError`, or with your own failure from `make`, passed through as it is.
- A failed `connect` closes the connection at once: with 4000 and the error's name for Transport's own refusals, and
  with 1000 for your failure and the socket's.

To go on sending on the same connection, see
[How to stream values over a real socket](./stream-over-a-real-socket.md#keep-the-connection-connect-opened).

## Answer the hello on the gateway

The gateway's side is three functions of one frame that touch no socket: `Transport.challenge` writes the first frame,
`Transport.accept` reads the hello and picks the version, and `Transport.answer` writes the answer. In `serve`, send the
challenge from `open` and keep it in the note, so it lives through a sleep until the hello comes:

```ts
const Seen = Schema.Struct({ nonce: Schema.String, version: Schema.optionalKey(Schema.Int) });

const handlers = serve({
  note: Seen,
  open: (connection) =>
    Effect.gen(function* () {
      const nonce = "k3J9w"; // a fresh random value in a real app
      yield* connection.save({ nonce });
      yield* connection.send(yield* Transport.challenge(Challenge)({ nonce }));
    }),
  frame: (connection, frame) =>
    Effect.gen(function* () {
      const seen = yield* connection.note;
      if (Option.isNone(seen) || seen.value.version !== undefined) return; // after the hello: the app's own frames
      const hello = yield* Transport.accept({ versions: [1, 2], hello: Proof })(frame).pipe(
        Effect.catchTag("NoSharedVersion", (refusal) =>
          Effect.andThen(
            Effect.flatMap(Transport.answer(SignIn)(refusal), connection.send),
            Effect.fail(refusal),
          ),
        ),
      );
      const reply =
        hello.proof.signed === `signed ${seen.value.nonce}`
          ? SignIn.members[0].make({ name: "ada" })
          : SignIn.members[1].make({});
      yield* connection.save({ nonce: seen.value.nonce, version: hello.version });
      yield* connection.send(
        yield* Transport.answer(SignIn)({
          version: hello.version,
          ping: Duration.seconds(30),
          answer: reply,
        }),
      );
    }),
});
```

- `accept` picks the highest version both ends list, and fails with `NoSharedVersion` when there is none. Send that
  refusal back with `answer`, so the client's `connect` fails with the two lists.
- A hello that does not fit fails `accept` with `FormatError`. Left unhandled, the handler fails and the gateway closes
  the connection with 1011.
- The ping is whole milliseconds above 0 on the wire, and a `Duration` on both ends.
- Keep the challenge only in the note. A sleep drops all memory, so a challenge kept in a variable is gone by the
  time the hello comes, and the proof matches nothing. The connection id stays the same across the sleep.

The client above connects to this gateway through the [in-memory stand-in](./test-a-gateway-in-memory.md):
`object` is `yield* MemoryGateway.make(handlers.pipe(Layer.provide(Format.layerJsonRpc)))`.
