# How to keep a connection alive

A connection `connect` opened pings its gateway on its own, at the interval the gateway named in its answer. When a
ping gets no pong by the next one, the connection fails with `Stalled`. The gateway answers each ping while its object
sleeps, so a ping wakes nothing. Your app sets two lengths of time, and decides what to do after a stall.

## Name the ping interval on the gateway

The gateway names the interval in its answer, so each app picks its own:

```ts
yield *
  connection.send(
    yield *
      Transport.answer(SignIn)({
        version: hello.version,
        ping: Duration.seconds(30),
        answer: reply,
      }),
  );
```

`serve` sets the ping and its pong as the object's auto-response when it builds. The platform then answers the exact
ping text with the exact pong text, awake or asleep, and no handler sees it. The two texts are fixed:

```text
{"jsonrpc":"2.0","method":"ping","params":{"value":null}}
{"jsonrpc":"2.0","method":"pong","params":{"value":null}}
```

- The platform compares text only. The ping sent as bytes, with a trailing space or with a trace is a plain frame, and
  reaches `frame`.
- The gateway owns the object's auto-response. A class that calls `ctx.setWebSocketAutoResponse` itself replaces the
  gateway's, and every ping then reaches `frame` and gets no pong. Alchemy's RPC socket sets its own pair too, so one
  object cannot hold both it and the gateway.

## Read the stall on the client

The first ping goes one interval after `connect` gave the socket, while a chain reads it. A ping still unanswered at
the next one closes the socket with 4000 and the reason `Stalled`, and the chain fails with the `Stalled` itself:

```ts
const program = values.pipe(
  Transport.encode(Value),
  Transport.socket,
  Transport.decode(Value),
  Stream.runForEach(show),
  Effect.provideService(Socket.Socket, connected.socket),
  Effect.catchTag("Stalled", ({ waiting }) => Effect.log(`no ${waiting} came`)),
);
```

- Only the exact pong text counts. A pong never reaches your stream, and any other frame does not count as one.
- Transport never connects again by itself. To try again, run `connect` again in a new scope.
- The pinger ends with the chain, so a socket no chain reads sends no ping.

## Set how long `connect` waits

`connect` waits for the gateway's challenge, and then for its answer, 10 seconds each. A frame that has not come in time
fails `connect` with `Stalled`, `waiting` set to `challenge` or `answer`, and closes the socket with 4000. Each wait
starts when its read starts, so the time your `make` takes never counts. Provide your own:

```ts
Transport.connect(options).pipe(Effect.provide(ConnectWait.layer(Duration.seconds(5))));
```

## Read both from settings

`@kalfa/transport/Settings` declares the two as `@kalfa/config` settings, so an app checks them when it starts:

| Key                       | Default      | Read by                            |
| ------------------------- | ------------ | ---------------------------------- |
| `transport.ping-interval` | `30 seconds` | The gateway, in its answer.        |
| `transport.connect-wait`  | `10 seconds` | The client, through `ConnectWait`. |

```ts
import * as TransportSettings from "@kalfa/transport/Settings";

const group = SettingGroup.make("board", ...TransportSettings.all, ...ownSettings);
const { ping, connectWait } = TransportSettings.durations(yield * group);
```

Only this entry point loads `@kalfa/config`. A browser client that reads no settings imports the root alone and gets
the 10 seconds `ConnectWait` holds by default.
