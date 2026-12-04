# @kalfa/transport

Move typed values over a socket, with Effect. A value becomes one frame, a frame comes back as a typed value, and the
sender's trace rides along. The socket is Effect's own `Socket.Socket`, so any Effect socket Layer works: Node's
WebSocket, the browser's, or the memory pair the package ships for tests. The `/cloudflare` half is a gateway that a
plain Durable Object class mounts, so it holds client sockets while the object sleeps.

```ts
import { Effect, Schema, Stream } from "effect";
import { NodeSocket } from "@effect/platform-node";
import { Format, Transport } from "@kalfa/transport";

const Progress = Schema.TaggedStruct("Progress", { done: Schema.Int, of: Schema.Int });

const program = Stream.make(Progress.make({ done: 1, of: 2 }), Progress.make({ done: 2, of: 2 })).pipe(
  Transport.encode(Progress), // each value becomes one frame
  Transport.socket, // the frames go out, and the frames the far end sends come in
  Transport.decode(Progress), // each frame comes back as a Progress, or fails with FormatError
  Stream.runForEach((progress) => Effect.log(progress)),
  Effect.provide([NodeSocket.layerWebSocket("wss://example.test/socket"), Format.layerJsonRpc]),
);
```

## Install

Use Node 26 or newer. The package needs `effect` as a peer, at the version it is built with, 4.1.3 today. The root entry imports
no Node module and no other package; only `/cloudflare` needs `@kalfa/diagnostics`, and only `/Settings` needs `@kalfa/config`. Bring the socket Layer your platform needs, such as `@effect/platform-node`'s
`NodeSocket`. The `/cloudflare` half runs in a Worker: it reads the platform's types from `@cloudflare/workers-types`,
and needs a compatibility date of 2026-04-07 or later.

```sh
npm install @kalfa/transport effect@4.1.3 @effect/platform-node@4.1.3
```

It is not on npm yet. Until its first release, pack it with `@kalfa/diagnostics` from a checkout of its source
repository, and install both archives:

```sh
pnpm install
pnpm --filter @kalfa/transport pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
npm install ~/kalfa-packs/kalfa-transport-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3
```

The transport archive holds the package's TypeScript source today. Node does not run TypeScript inside `node_modules`,
so run your program through a tool that compiles it, such as `tsx`, or a bundler such as Wrangler's.

## Entry points meant for outside use

| Import                               | What it gives                                                                                            |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------- |
| `@kalfa/transport`                   | `Transport`, the stream functions and the hello; `Format` and its JSON-RPC Layer; the errors and models. |
| `@kalfa/transport/memory`            | `pair`, two joined sockets in memory, for tests.                                                         |
| `@kalfa/transport/cloudflare`        | `Gateway` and `serve`, which a Durable Object class mounts; `Hibernation`, the seam to the platform.     |
| `@kalfa/transport/cloudflare/memory` | `make`, a stand-in Durable Object that holds a gateway in memory and sleeps when told, for tests.        |
| `@kalfa/transport/Settings`          | The ping interval and the connect wait as `@kalfa/config` settings; the one entry that loads config.     |

`@kalfa/transport/package.json` is exported for tools that read the manifest. `internal/` and the test files are
private.

## Documentation

- [Tutorial](./docs/tutorials/index.md): send typed values across a pair of sockets in memory, then watch the far end
  refuse a value that does not fit.
- [How-to guides](./docs/how-to/index.md): mount the gateway in your own Durable Object class, keep a note on a
  connection, push to open connections, connect with a hello, stream values over a real socket, carry a trace, keep a
  connection alive, and test a gateway in memory.
- [Reference](./docs/reference/index.md): every export of the five entry points, the wire format, the close codes and
  the spans.
- [Explanation](./docs/explanation/index.md): why a socket is one more stage in a stream, why the gateway keeps nothing
  in memory, and why no frame is ever shown.

The words the package uses are in [GLOSSARY.md](./GLOSSARY.md).
