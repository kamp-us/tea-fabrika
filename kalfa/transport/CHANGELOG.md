# @kalfa/transport

## 0.1.2

### Patch Changes

- Updated dependencies [1e14792]
- Updated dependencies [92053d4]
  - @kalfa/config@0.2.0

## 0.1.1

### Patch Changes

- 98c017d: npm's Homepage link goes to the package's own folder. kalfa packages depend on each other by a caret range (^0.1.x), so a patch to one no longer forces a new release of the rest.
- Updated dependencies [98c017d]
  - @kalfa/diagnostics@0.1.1
  - @kalfa/config@0.1.1

## 0.1.0

### Minor Changes

- ee63b05: First release: typed values over an Effect socket, a socket pair in memory, the Cloudflare gateway and its stand-in, and
  the transport settings. `@cloudflare/workers-types` is an optional peer, since only the Cloudflare half's types name it.
- 0a7b354: The gateway pushes to open connections from outside a handler. `upgrade({ tags })` gives a connection up to 9 `Tag`s, and `push(to, schema, value)` sends one value, as one frame, to every open connection a `Target` picks: a tag, or one connection's id. It asks the platform for the sockets every time, so it works after the object slept. `Hibernation.layer` now needs `ctx.getWebSockets` too, and the stand-in gains `accept(tags)` and `call(use)`.
- 3c253bd: A connection `connect` opened pings its gateway at the interval the gateway named, and fails with the new `Stalled` error when a ping gets no pong by the next one, closing with 4000. `connect` waits `ConnectWait` (10 seconds unless provided) for the challenge and for the answer. `serve` sets the ping and its pong as the object's auto-response, so the platform answers a ping while the object sleeps, and `Hibernation.layer` now uses `setWebSocketAutoResponse` too. The new `@kalfa/transport/Settings` entry declares `transport.ping-interval` and `transport.connect-wait` with `@kalfa/config`.
- f900094: The Cloudflare gateway runs in a plain Durable Object class and uses the platform's own types, with no Alchemy. `Hibernation.layer` takes the object's `ctx`, `upgrade` gives the platform's `Response`, and a `HeldSocket` is four calls of the platform's own socket, so a class passes its own `ws` to each slot. `effect` is the one required peer: `@alchemy.run/cloudflare` and `alchemy` are no longer peers.

### Patch Changes

- 0a21a82: The docs read right for someone who installs from npm: install lines and peers match each entry point, every link
  stays inside the package or goes to a public page, and code samples compile.
- Updated dependencies [3e9c5ec]
- Updated dependencies [265af84]
- Updated dependencies [3084875]
- Updated dependencies [0a21a82]
  - @kalfa/config@0.1.0
  - @kalfa/diagnostics@0.1.0
