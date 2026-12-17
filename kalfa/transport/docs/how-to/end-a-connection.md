# How to end a connection

## Close it from a handler

Call `close` on the connection, with a code and a reason:

```ts
yield * connection.close(CloseCode.make(4001), CloseReason.make("signed out"));
```

- The code is 1000, or 3000 to 4999. `CloseCode.make` refuses any other. With no code, `close` uses 1000.
- The reason is at most 123 bytes of UTF-8. `CloseReason.make` refuses a longer one.
- The client sees that code and reason. A client's `Transport.socket` stream ends cleanly on 1000, and fails with a
  `SocketError` holding any other code. Your `closed` handler runs once, in the same call.
- A `send` after the close does nothing and fails nothing.

To read text that came from outside, decode it rather than calling `make`, so a bad value is an error and not a defect:

```ts
const code = yield * Schema.decodeUnknownEffect(CloseCode)(asked);
```

## Know what a failing handler does

A handler that fails or dies closes the connection with 1011 and no reason. `closed` then runs once, with that close.
The platform sees every event succeed, so no error reaches it.

To close with your own code instead, catch the failure in the handler and call `close`:

```ts
frame: (connection, text) =>
  handle(text).pipe(
    Effect.catchTag("Unauthorized", () => connection.close(CloseCode.make(4003), CloseReason.make("not allowed"))),
  ),
```

## React to the end

`closed` gets the code and reason the connection ended with, whoever started it:

```ts
closed: (connection, { code, reason }) => Effect.log("ended", connection.id, code),
```

The `closed` span says who started the end in `kalfa.transport.close.origin`: `app` for your `close`, `failure` for a
handler that failed, `client` for the client's close, and `error` when the platform reported the socket broken. See
[spans](../reference/spans.md).
