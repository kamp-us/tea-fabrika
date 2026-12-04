# Send your first values across a socket

In this tutorial we will write a small program that makes two joined sockets in memory. One end sends three progress
values, and the other end reads them back as typed values. Then we will send a value that does not fit the reader's
schema, and watch the reader refuse it.

You need Node 26 or newer, pnpm, and a terminal.

## Make a folder for the program

The package is not on npm until its first release, so first we pack it from a checkout of its source repository,
together with `@kalfa/diagnostics`, the one package it depends on. In the checkout, run:

```sh
pnpm install
pnpm --filter @kalfa/transport pack --pack-destination ~/kalfa-packs
pnpm --filter @kalfa/diagnostics pack --pack-destination ~/kalfa-packs
```

Then make an empty folder and install the two archives with `effect`, the package's peer:

```sh
mkdir demo && cd demo
npm init -y
npm pkg set type=module
npm install ~/kalfa-packs/kalfa-transport-0.0.0.tgz ~/kalfa-packs/kalfa-diagnostics-0.0.0.tgz effect@4.1.3
npm install --save-dev tsx
```

Today the transport archive holds the package's TypeScript source, and Node does not run TypeScript inside
`node_modules`, so we run the program with `tsx`.

## Send three values

Make a file named `values.ts` with this text:

```ts
import { Effect, Schema, Stream } from "effect";
import { Socket } from "effect/socket";
import { Format, Transport } from "@kalfa/transport";
import * as MemorySocket from "@kalfa/transport/memory";

const Progress = Schema.Struct({ done: Schema.Int, of: Schema.Int });

const program = Effect.gen(function* () {
  const [left, right] = yield* MemorySocket.pair;

  const send = Stream.make({ done: 1, of: 3 }, { done: 2, of: 3 }, { done: 3, of: 3 }).pipe(
    Transport.encode(Progress),
    Transport.socket,
    Stream.runDrain,
    Effect.provideService(Socket.Socket, left),
  );

  const read = Stream.never.pipe(
    Transport.socket,
    Transport.decode(Progress),
    Stream.take(3),
    Stream.runForEach((value) => Effect.log("read", value)),
    Effect.provideService(Socket.Socket, right),
  );

  yield* Effect.all([send, Effect.scoped(read)], { concurrency: "unbounded" });
}).pipe(Effect.scoped, Effect.provide(Format.layerJsonRpc));

Effect.runPromise(program);
```

Run it:

```sh
npx tsx values.ts
```

The reader logs each value as it arrives, each line after the time, then the program ends:

```text
INFO (#4): read { done: 1, of: 3 }
INFO (#4): read { done: 2, of: 3 }
INFO (#4): read { done: 3, of: 3 }
```

The left end turned each value into one frame and sent it. The right end sends nothing (`Stream.never`), reads the
frames, and turns each back into a `Progress`. Once it has read three, its scope ends and it closes its end with the
normal close code, 1000. The left end sees that close and ends cleanly too.

## Send a value that does not fit

Now the sender will use a looser schema than the reader. Make a file named `refuse.ts`:

```ts
import { Effect, Schema, Stream } from "effect";
import { Socket } from "effect/socket";
import { Format, Transport } from "@kalfa/transport";
import * as MemorySocket from "@kalfa/transport/memory";

const Progress = Schema.Struct({ done: Schema.Int, of: Schema.Int });
const Loose = Schema.Struct({ done: Schema.Number, of: Schema.Number });

const program = Effect.gen(function* () {
  const [left, right] = yield* MemorySocket.pair;

  const send = Stream.make({ done: 1, of: 3 }, { done: 1.5, of: 3 }).pipe(
    Transport.encode(Loose),
    Transport.socket,
    Stream.runDrain,
    Effect.provideService(Socket.Socket, left),
  );

  const read = Stream.never.pipe(
    Transport.socket,
    Transport.decode(Progress),
    Stream.take(2),
    Stream.runForEach((value) => Effect.log("read", value)),
    Effect.catchTag("FormatError", (error) => Effect.log("refused", error.reason)),
    Effect.provideService(Socket.Socket, right),
  );

  yield* Effect.all([send, Effect.scoped(read)], { concurrency: "unbounded" });
}).pipe(Effect.scoped, Effect.provide(Format.layerJsonRpc));

Effect.runPromise(program);
```

Run it:

```sh
npx tsx refuse.ts
```

```text
INFO (#4): read { done: 1, of: 3 }
INFO (#4): refused value
```

The first value fits and comes through. The second, `1.5`, crossed the socket fine, but the reader's schema wants a
whole number, so `decode` failed the stream with a `FormatError` whose reason is `value`. The error says only why: it
holds no frame and no value, since a frame can hold a secret.

## What we did

We joined two sockets in memory, sent typed values from one end and read them back at the other, and saw a value the
reader's schema refuses come out as a typed `FormatError`, never a crash.

The same chain runs over a real socket: swap the memory pair for a socket Layer, as in
[How to stream values over a real socket](../how-to/stream-over-a-real-socket.md). Every stream function is in the
[reference](../reference/Transport.md).
