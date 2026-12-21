import * as NodeSocketServer from "@effect/platform-node/NodeSocketServer";
import {
  Deferred,
  Effect,
  FileSystem,
  Layer,
  Path,
  PlatformError,
  Redacted,
  Ref,
  Sink,
  Stdio,
  Stream,
} from "effect";
import { McpProtocol, McpServer } from "effect/ai";
import { Socket } from "effect/socket";

import { mint } from "../internal/delivery.ts";
import type { Server } from "../mcp/index.ts";
import { acknowledgment, handshake } from "./relay.ts";

/** A stdio server descriptor for the harness, private to one session. */
export interface Launch {
  name: string;
  command: string;
  args: string[];
  env: Array<{ name: string; value: string }>;
}

const serve = Effect.fnUntraced(function* (
  server: Server,
  version: string,
  input: Stream.Stream<Uint8Array, Socket.SocketError>,
  writer: Socket.Writer,
) {
  // Effect retries failed stdio streams. End this connection instead, without replaying input.
  const failed = yield* Deferred.make<never, Socket.SocketError>();
  const stop = (e: Socket.SocketError) =>
    Deferred.fail(failed, e).pipe(Effect.andThen(Effect.never));
  const io = Stdio.make({
    stdin: input.pipe(Stream.catch((e) => Stream.fromEffect(stop(e)))),
    stdout: () =>
      Sink.forEach((chunk: string | Uint8Array) => writer.write(chunk).pipe(Effect.catch(stop))),
    stderr: () => Sink.drain,
    args: Effect.succeed([]),
  });
  const layer = McpServer.layerStdio({ ...server, version, protocols: [McpProtocol.v2025_11_25] });
  // The stdio protocol interrupts its own creating fiber after draining. Isolate that fiber here.
  return yield* Effect.raceFirst(
    Deferred.await(failed),
    Layer.launch(layer).pipe(Effect.provideService(Stdio.Stdio, io)),
  );
});

/** Serve one authorized connection until the caller closes its scope. */
export const open = Effect.fn("program.mcp.open")(function* (
  server: Server,
  options: { readonly version: string },
) {
  const span = yield* Effect.currentSpan.pipe(Effect.orDie);
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const module = yield* paths
    .fromFileUrl(new URL(import.meta.resolve("@kalfa/program/pipe")))
    .pipe(Effect.mapError((reason) => new PlatformError.PlatformError(reason)));
  const path = paths.join(yield* fs.makeTempDirectoryScoped(), "m");
  const socket = yield* NodeSocketServer.make({ path, allowHalfOpen: true });
  const token = Redacted.make<string>(yield* mint);
  const spent = yield* Ref.make(false);
  const handle = Effect.fnUntraced(
    function* (connection: Socket.Socket) {
      const pull = yield* Socket.readerBytes(connection);
      const { input } = yield* handshake(pull, token);
      if (yield* Ref.getAndSet(spent, true)) return;
      const writer = yield* connection.writer;
      yield* writer.write(acknowledgment(span));
      return yield* serve(server, options.version, input, writer);
    },
    Effect.scoped,
    Effect.catchTag("PipeRefused", () => Effect.void),
  );
  yield* Effect.forkScoped(socket.run(handle), { startImmediately: true });
  return Redacted.make<Launch>({
    name: server.name,
    command: process.execPath,
    args: [module],
    env: [
      { name: "KALFA_MCP_SOCKET", value: path },
      { name: "KALFA_MCP_TOKEN", value: Redacted.value(token) },
    ],
  });
});
