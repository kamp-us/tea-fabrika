import { expect } from "@effect/vitest";
import { Deferred, Effect, Queue } from "effect";
import { Socket } from "effect/socket";

export const bytes = (s: string) => new TextEncoder().encode(s);
export const text = (s: Uint8Array) => new TextDecoder().decode(s);
export const json = (v: unknown) => JSON.stringify(v) + "\n";
export const initialize = json({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-11-25",
    capabilities: {},
    clientInfo: { name: "test", version: "1" },
  },
});
export const ready = json({ jsonrpc: "2.0", method: "notifications/initialized" });
export const list = json({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
export const call = (id: number, name: string, args: object, _meta: object = {}) =>
  json({ jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args, _meta } });

const close = new Socket.SocketError({ reason: new Socket.SocketCloseError({ code: 1000 }) });

/** The test controls each batch separately from the peer's half-close. */
export const peer = Effect.gen(function* () {
  const incoming = yield* Queue.unbounded<
    readonly [Uint8Array, ...Uint8Array[]],
    Socket.SocketError
  >();
  const outgoing = yield* Queue.unbounded<Uint8Array>();
  const writes: Uint8Array[] = [];
  const acquired = yield* Deferred.make<void>();
  const closed = yield* Deferred.make<void>();
  const ended = yield* Deferred.make<void>();
  const state = { readers: 0, fail: false };
  const write: Socket.Writer["write"] = (chunk) =>
    Effect.gen(function* () {
      if (Socket.isCloseEvent(chunk)) return yield* close;
      if (state.fail)
        return yield* new Socket.SocketError({
          reason: new Socket.SocketWriteError({ cause: "closed" }),
        });
      const buf = typeof chunk === "string" ? bytes(chunk) : chunk;
      writes.push(buf);
      yield* Queue.offer(outgoing, buf);
    });
  const socket = Socket.make({
    reader: Effect.acquireRelease(
      Effect.gen(function* () {
        state.readers++;
        yield* Deferred.succeed(acquired, undefined);
        return { pull: Queue.take(incoming), upgrade: Socket.SocketUpgradeError.unsupported };
      }),
      () => Deferred.succeed(closed, undefined),
    ),
    writer: Effect.acquireRelease(
      Effect.succeed({
        write,
        writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
      }),
      () => Deferred.succeed(ended, undefined),
    ),
  });
  return {
    socket,
    state,
    writes,
    acquired: Deferred.await(acquired),
    closed: Deferred.await(closed),
    ended: Deferred.await(ended),
    give: (...batch: [Uint8Array, ...Uint8Array[]]) => Queue.offer(incoming, batch),
    eof: Queue.fail(incoming, close),
    read: Queue.take(outgoing),
    reply: (id: number, expected: unknown) =>
      Effect.gen(function* () {
        const value: unknown = JSON.parse(text(yield* Queue.take(outgoing)));
        expect(value).toMatchObject({ id, result: expected });
      }),
  };
});
