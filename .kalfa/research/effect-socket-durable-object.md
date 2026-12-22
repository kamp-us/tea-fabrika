---
summary: What Effect 4.1.3 ships for a socket over a Durable Object's hibernating WebSocket and over the browser's, what Cloudflare's hibernation API asks of us, what this repo already built, and what is missing; every claim cited
---

# A socket over a Durable Object WebSocket: what Effect gives and what is missing

Question ([3184](https://github.com/kamp-us/tea-fabrika/issues/3184)): `@kalfa/transport` speaks over Effect's
`Socket.Socket`. To push outputs to a page and take presses back, live, we need the server side over a Durable Object's
WebSocket, with hibernation, and a browser side. What does Effect 4 ship for each, what does the hibernation API need,
and what is missing?

Read on 2026-12-03 from Effect 4.1.3's source in `node_modules` (the repo's patched copy), Alchemy
`@alchemy.run/cloudflare` 2.0.0-beta.85's source, Cloudflare's docs, and this repo at commit `3b6b97bea`. A line marked
"my reading" is mine, not a source's claim.

## Answer

- **Browser side: Effect ships it, nothing is missing.** `BrowserSocket.layerWebSocket(url)` in
  `@effect/platform-browser` is `Socket.makeWebSocket` over the global `WebSocket`. `@kalfa/transport` already runs on
  any Effect socket Layer, and `next/` already uses `Socket.layerWebSocketConstructorGlobal` in the browser.
- **Durable Object side: Effect ships nothing, and a `Socket.Socket` is the wrong shape there.** Effect's socket is a
  reader you hold open in a scope and pull from. A hibernating object has no live fiber to hold it: the platform throws
  memory away and calls `webSocketMessage` once per frame on a fresh instance. So the server side must be per-event
  handlers, not a `Socket`.
- **This repo already built that side.** `@kalfa/transport/cloudflare` has `serve({ open, frame, closed })`, a
  `Gateway` whose four slots a Durable Object class spreads into its shape, a per-connection note kept in the socket's
  attachment, and a memory stand-in that sleeps like workerd. The same laws run on the stand-in and on real workerd.
- **What is missing for need 9 of [3177](https://github.com/kamp-us/tea-fabrika/issues/3177):** (1) the gateway only
  sends from inside a handler, so the object cannot push to its open pages when a stream grows (no `getWebSockets`, no
  tags); (2) no keepalive through `setWebSocketAutoResponse`, so each ping wakes the object; (3) it reaches Cloudflare
  only through Alchemy, and the first outside user deploys with wrangler, which clashes with
  [0018](../decisions/0018-cloudflare-only-through-alchemy.md); (4) it is `private: true` like every kalfa package.

## What Effect 4.1.3 ships

### The `Socket` shape

`Socket` is two scoped effects: `reader: Effect<Reader, SocketError, Scope>` and `writer: Effect<Writer, never, Scope>`.
A `Reader` has `pull`, which waits for the next batch of frames
(`effect/src/socket/Socket.ts`, lines 104 to 147). `Socket.make` says the reader "must fail a suspended pull when its
acquisition scope closes" (lines 182 to 203).

### `fromWebSocket`, `makeWebSocket`, `layerWebSocket`

- `WebSocketLike` is the structural subset Effect needs: `readyState`, `addEventListener` and `removeEventListener` for
  `open`, `message`, `error` and `close`, `close(code, reason)` and `send` (lines 813 to 828).
- `fromWebSocket(acquire)` runs `acquire` when a reader is acquired, attaches listeners, waits for open, and buffers
  frames until `pull` takes them (lines 952 to 1089). `makeWebSocket(url)` dials a new socket for each reader
  acquisition and closes it with 1000 when that scope ends (lines 909 to 942).
- `layerWebSocketConstructorGlobal` builds sockets with `globalThis.WebSocket` and refuses a headers object, since a
  browser cannot set handshake headers (lines 892 to 907).

### The browser

`@effect/platform-browser/src/BrowserSocket.ts` is the whole browser story: `layerWebSocket(url, options)` is
`Layer.effect(Socket.Socket, Socket.makeWebSocket(url, options))` over `Socket.layerWebSocketConstructorGlobal`.

### The server, and Cloudflare

- The only server-side way into a `Socket` is `HttpServerRequest.upgrade`. A request made with
  `HttpServerRequest.fromWeb(request)`, which is how a Worker's `Request` becomes one, fails `upgrade` with
  "Not an upgradeable ServerRequest" (`effect/src/http/HttpServerRequest.ts`, `fromWeb` at line 463, the failure at
  line 700).
- No file in `effect/src` names `acceptWebSocket` or hibernation. Cloudflare comes up only as gotchas: timers in
  `Scheduler.ts` (lines 109 and 165), I/O outside a request in `http/HttpClient.ts` (line 3107), and "build the handler
  at module scope" in `http/HttpRouter.ts` (line 1469), which also says to prefer "a Durable Object's supported
  lifecycle APIs, not indefinite background execution".
- My reading: `fromWebSocket` would accept the server end of a `WebSocketPair` after `server.accept()`, since that end
  has `addEventListener`. But Cloudflare says that API "prevents hibernation" (below), and the open reader fiber would
  keep the object awake anyway. I did not run it.

## What Cloudflare's hibernation API asks

From [WebSockets best practices](https://developers.cloudflare.com/durable-objects/best-practices/websockets/),
[Durable Object state](https://developers.cloudflare.com/durable-objects/api/state/) and
[the base class](https://developers.cloudflare.com/durable-objects/api/base/):

- **Accept with `ctx.acceptWebSocket(ws, tags?)`, not `ws.accept()`.** "Unlike `ws.accept()`,
  `state.acceptWebSocket(ws)` allows the Durable Object to be hibernated." "The Web Standard WebSocket API prevents
  hibernation." Hibernation works only when the object is the WebSocket server.
- **Events come as class methods:** `webSocketMessage(ws, message: string | ArrayBuffer)`,
  `webSocketClose(ws, code, reason, wasClean)`, `webSocketError(ws, error)`.
- **Memory does not survive.** After idle time the object is evicted, "In-memory state is reset", and on the next event
  "the Durable Object is re-initialized and its `constructor` runs".
- **State that must survive goes in the attachment:** `serializeAttachment`, at most 16,384 bytes serialized.
- **Finding sockets again:** `ctx.getWebSockets(tag?)`. Up to 10 tags per socket, 256 characters each. Up to 32,768
  hibernatable sockets per object.
- **Keepalive without waking:** `setWebSocketAutoResponse(pair)` answers a matching request on every socket "without
  waking WebSockets in hibernation" and with no duration charge. `getWebSocketAutoResponseTimestamp(ws)` gives the last
  time it answered.
- **Closing:** before compatibility date 2026-04-07, `webSocketClose` must call `ws.close(code, reason)` or the client
  sees 1006. From that date the runtime finishes the close handshake itself (`web_socket_auto_reply_to_close`).
- `setHibernatableWebSocketEventTimeout` caps how long one event may run, up to 7 days.

## What Alchemy wraps

`@alchemy.run/cloudflare` 2.0.0-beta.85 (`src/Workers/`):

- `DurableObjectState.ts` wraps `acceptWebSocket`, `getWebSockets`, `setWebSocketAutoResponse`,
  `getWebSocketAutoResponse` and `getWebSocketAutoResponseTimestamp` as Effects (lines 61 to 71 and 138 to 145).
- `WebSocket.ts` wraps the raw socket with Effect `send`, `close`, `getAttachment` and `setAttachment`, the last two
  failing with `WebSocketAttachmentError` (lines 16 to 122). `upgrade(options?)` makes a `WebSocketPair`, accepts the
  server end with optional tags and returns the 101 response (lines 129 to 164).
- `RpcWebSocket.ts` is an internal `RpcServer.Protocol` over hibernating sockets. Its comment says it "exclusively owns
  the object's WebSocket auto-response pair" (lines 46 to 52). So an object that uses Alchemy's RPC socket cannot also
  set its own auto-response.

## What this repo has today

### `@kalfa/transport/cloudflare` (the shared package)

[`kalfa/transport/README.md`](../../kalfa/transport/README.md), section "The Cloudflare gateway", and
[`kalfa/transport/src/cloudflare/`](../../kalfa/transport/src/cloudflare/):

- `Hibernation` is the one seam to the platform: `upgrade` gives the 101 response and a `HeldSocket`, which is
  `Pick<Cloudflare.WebSocket, "send" | "close" | "getAttachment" | "setAttachment">`. `Hibernation.layer` calls
  Alchemy's `Cloudflare.upgrade()` ([`Hibernation.ts`](../../kalfa/transport/src/cloudflare/Hibernation.ts)).
- `Gateway` has `upgrade`, `webSocketMessage`, `webSocketClose` and `webSocketError` with Alchemy's signatures
  ([`Gateway.ts`](../../kalfa/transport/src/cloudflare/Gateway.ts), lines 32 to 55). `serve({ note, open, frame,
  closed })` builds it. Frames for one connection run one at a time, in order. A handler failure closes with 1011.
- A `Connection` has `id`, `send`, `close`, `note` and `save`
  ([`Connection.ts`](../../kalfa/transport/src/cloudflare/Connection.ts)). The note and the connection id live in the
  attachment, so they survive sleep.
- `@kalfa/transport/cloudflare/memory` is a stand-in object that sleeps after about 10 idle seconds and keeps the
  attachment rules. The same laws run on it and on workerd (`GatewayLaws.integration.test.ts`,
  `PlatformLaws.integration.test.ts`).
- The handshake (challenge, hello, answer) has a gateway side of three pure functions of one frame
  (`Transport.challenge`, `Transport.accept`, `Transport.answer`), so it fits per-event handlers.
- A grep of `kalfa/transport/src` outside tests finds no `getWebSockets`, no tags and no `setWebSocketAutoResponse`.
  Alchemy and `alchemy` are optional peers, needed only by the `/cloudflare` entry points.

### `next/` (fabrika's own object)

[`next/packages/libfabrika/src/cloudflare/connection.ts`](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/next/packages/libfabrika/src/cloudflare/connection.ts)
does not use the transport gateway. It accepts with tags `[session, tab, key]`, sets a `ping`/`pong` auto-response,
reads the auto-response timestamp as the last ping, and pushes to sockets it finds with `ctx.getWebSockets(tag)`
(lines 154 to 440). Its browser side uses Effect's `Socket.layerWebSocketConstructorGlobal`
([`next/apps/fabrika/src/entry/browser.tsx`](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/next/apps/fabrika/src/entry/browser.tsx), line 28, and
[`next/packages/libfabrika/src/client/Headless.ts`](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/next/packages/libfabrika/src/client/Headless.ts)).

`kalfa/ledger` has no WebSocket code: a grep for `webSocketMessage`, `acceptWebSocket` and `layerWebSocket` under
`kalfa/` finds only `kalfa/transport`.

## What is missing, against need 9

Need 9 of [3177's needs table](https://github.com/kamp-us/tea-fabrika/issues/3177#issuecomment-7401886399) asks for "a
`Socket` layer for a Durable Object's WebSocket, hibernation included, and one for the browser side if Effect's own
doesn't fit". The user's spec says "Each open page holds a WebSocket, and the object pushes to it when the stream grows."

1. **A `Socket` layer for the object should not be built.** My reading: hibernation and a held reader cannot both hold.
   The gateway's handler shape is the right one, and the need should be restated as "the gateway, published".
2. **Push from outside a handler.** Today `send` exists only on the `Connection` a handler gets. A ledger `wait` or an
   alarm that fires with no frame in hand has no way to reach the open pages. Cloudflare's answer is `getWebSockets`
   with tags, and Alchemy wraps it. `next/` already does this by hand. Cost: a design ticket on the gateway (how a
   connection is found again: by tag, by `ConnectionId`, or both), then about one file and its laws.
3. **Keepalive.** The hello's answer already carries a `ping` interval, but the gateway sets no auto-response, so every
   ping wakes the object and bills duration. The gateway should own one auto-response pair. It clashes with Alchemy's
   RPC socket, which claims the same pair, so one object cannot use both.
4. **Alchemy or plain wrangler.** `Hibernation.layer` and `HeldSocket` are typed by Alchemy. A wrangler app has the raw
   `DurableObjectState` and raw `WebSocket`. Two ways out: the outside app takes Alchemy as a peer, or `Hibernation`
   gets a second Layer over the raw platform object, which [0018](../decisions/0018-cloudflare-only-through-alchemy.md)
   forbids for `next/` code. This is the 0018 clash the map already names.
5. **Publishing.** `@kalfa/transport` is `private: true` and exports `.ts` sources, as the map's facts say for every
   kalfa package.
6. **Close on old dates.** The gateway's tests run at compatibility date 2026-10-12, after the 2026-04-07 auto close
   reply. On a client's close the gateway runs `ended(..., "client")`, and `closesSocket` is false for `client`, so it
   does not echo the close ([`Gateway.ts`](../../kalfa/transport/src/cloudflare/Gateway.ts), lines 77 and 364). An
   outside app on a date before 2026-04-07 would see its clients get 1006. The README should state the minimum date,
   or the gateway should echo the close.

## What this cannot tell us

- I did not run `Socket.fromWebSocket` over a `server.accept()` end in workerd; the claim that it works but never
  sleeps is from the docs and the code.
- I read `Gateway.ts`'s service type and its three event slots, not every helper. The claim that it cannot push or set
  an auto-response rests on its service type (four slots, no broadcast) and a grep, not on a test.
- Cloudflare's pages are read as of today and change without notice; Effect's socket module is marked
  `@stability unstable`.
- Whether the outside user will accept Alchemy as a peer is a person's call, not something sources can answer.

## Sources

- Effect 4.1.3: `effect/src/socket/Socket.ts`, `effect/src/http/HttpServerRequest.ts`, `effect/src/http/HttpRouter.ts`,
  `effect/src/Scheduler.ts`, `effect/src/http/HttpClient.ts`; `@effect/platform-browser/src/BrowserSocket.ts`. Upstream:
  [Effect-TS/effect-smol](https://github.com/Effect-TS/effect-smol).
- Alchemy 2.0.0-beta.85: `@alchemy.run/cloudflare/src/Workers/WebSocket.ts`, `DurableObjectState.ts`,
  `RpcWebSocket.ts`.
- Cloudflare: [WebSockets best practices](https://developers.cloudflare.com/durable-objects/best-practices/websockets/),
  [Durable Object state](https://developers.cloudflare.com/durable-objects/api/state/),
  [Durable Object base class](https://developers.cloudflare.com/durable-objects/api/base/).
- This repo: [`kalfa/transport/`](../../kalfa/transport/),
  [`next/packages/libfabrika/src/cloudflare/connection.ts`](https://github.com/kamp-us/tea-fabrika/blob/3b6b97bea6f5a96fa26e734abcea29d0f08907a7/next/packages/libfabrika/src/cloudflare/connection.ts),
  [0018](../decisions/0018-cloudflare-only-through-alchemy.md),
  [3177](https://github.com/kamp-us/tea-fabrika/issues/3177),
  [3179](https://github.com/kamp-us/tea-fabrika/issues/3179).
