# How to mount the gateway in your own Durable Object class

The gateway is not a class you extend. It is five calls your own Durable Object class makes from its own methods, so
the class stays yours: its other routes, its storage and its other sockets work as before.

You need a Worker project with `@cloudflare/workers-types` (an optional peer of this package, so add it yourself) and a
compatibility date of 2026-04-07 or later. On an older date the platform does not answer a client's close for the
gateway, and the client sees 1006.

## Build the handlers

`serve` builds the gateway's Layer from your handlers. Only `frame` is required:

```ts
const handlers = serve({
  note: Schema.Struct({ seen: Schema.Int }),
  frame: (connection, text) =>
    Effect.gen(function* () {
      const note = yield* connection.note;
      yield* connection.save({ seen: (note._tag === "Some" ? note.value.seen : 0) + 1 });
      yield* connection.send(text);
    }),
});
```

## Mount it in the class

Hold one `ManagedRuntime` built from the handlers, the platform's `Hibernation` Layer and the format. Then hand each of
the platform's calls to its slot:

```ts
import { Format } from "@kalfa/transport";
import { Gateway, Hibernation, serve } from "@kalfa/transport/cloudflare";
import { DurableObject } from "cloudflare:workers";
import { Effect, Layer, ManagedRuntime, Schema } from "effect";

export class Chat extends DurableObject<Env> {
  readonly gateway = ManagedRuntime.make(
    handlers.pipe(Layer.provide([Hibernation.layer(this.ctx), Format.layerJsonRpc])),
  );

  override fetch(request: Request) {
    if (
      new URL(request.url).pathname !== "/socket" ||
      request.headers.get("Upgrade") !== "websocket"
    ) {
      return new Response("Not found", { status: 404 });
    }
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade()));
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketMessage(ws, message)));
  }

  override webSocketClose(ws: WebSocket, code: number, reason: string, wasClean: boolean) {
    return this.gateway.runPromise(
      Gateway.use((gateway) => gateway.webSocketClose(ws, code, reason, wasClean)),
    );
  }

  override webSocketError(ws: WebSocket, error: unknown) {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketError(ws, error)));
  }
}
```

- **Route and check the request first.** The gateway knows no route and no sign-in. `fetch` decides which requests
  become sockets, and returns the `101` response `upgrade` gives.
- **The runtime needs no disposing.** It is built on the first event of each wake. The platform drops the whole object
  when it sleeps, and the gateway's Layer holds no fiber and no timer.
- **Pass the platform's `ws` as it is.** A slot takes the platform's own socket. Never keep a socket in a field or a
  map: after a sleep the platform hands you a new object for the same connection.

## Keep your own sockets apart

A socket your class accepts itself, outside `upgrade`, is not the gateway's. If a message for it reaches the gateway's
slot, the gateway closes it with 1011 and runs no handler. Tell your own sockets apart with the platform's tags and keep
them out of the slots:

```ts
override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
  if (this.ctx.getTags(ws).includes("log")) return; // a socket of the class's own
  return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketMessage(ws, message)));
}
```

## Turn off a frame's span

A connection that carries spans of its own would make a span for every frame it sends. Upgrade it with
`traceFrames: false`, and its frames run with the tracer off. `open`, `closed` and the refusals still make their spans:

```ts
return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade({ traceFrames: false })));
```

See [`Gateway` and `serve`](../reference/cloudflare.md) for every rule of the slots and the handlers.
