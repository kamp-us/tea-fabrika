/**
 * One dialed connection, read frame by frame, and handed on as a socket.
 *
 * **Details**
 *
 * Effect dials every time a socket's reader is acquired, so a handshake and the stream that follows must share one acquisition. `open` acquires the reader once and reads it one frame at a time. `handOn` gives the same open connection to a chain, with the keepalive the answer named: its first frames are the ones that came in a batch with the last frame read, it pings while a chain reads it, reads the socket on a loop of its own so each pong counts when it comes, and its second acquisition fails.
 *
 * @internal
 */
import { Array as Arr, Effect, Exit, Predicate, Queue, Scope } from "effect";
import { Socket } from "effect/socket";

import type { Frame } from "../Frame.ts";
import * as Keepalive from "./keepalive.ts";

/**
 * The close code of a refusal of Transport's own, and of a stall. A client may close with 1000 or with a code of 3000 to 4999 only, as a browser's `WebSocket.close` refuses any other, so the refusal takes the first code of the range an app's own protocol may use.
 *
 * @internal
 */
export const REFUSED = 4000;

/**
 * The text of a chunk a socket gave: a frame of text as it is, and a frame of bytes as the text of its own bytes (a decoder for each frame, so half a character at the end of one is no part of the next).
 *
 * @internal
 */
export const text = (chunk: string | Uint8Array): Frame =>
  Predicate.isString(chunk) ? chunk : new TextDecoder().decode(chunk);

/**
 * An open connection.
 *
 * @internal
 */
export interface Connection {
  readonly next: Effect.Effect<Frame, Socket.SocketError>;
  readonly write: (frame: Frame) => Effect.Effect<void, Socket.SocketError>;
  readonly close: (code: number, reason?: string) => Effect.Effect<void>;
  readonly handOn: (keepalive: Keepalive.Keepalive) => Socket.Socket;
}

/**
 * Acquires the reader of a socket once, in a child of the caller's scope.
 *
 * @internal
 */
export const open = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const parent = yield* Scope.Scope;
  const child = yield* Scope.fork(parent);
  const { pull } = yield* socket.reader.pipe(Scope.provide(child));
  const writer = yield* socket.writer;

  // The frames of a batch that were not read yet, in order.
  const kept: Array<Frame> = [];

  const next = Effect.suspend(() => {
    const first = kept.shift();

    return first === undefined
      ? Effect.map(pull, (chunk) => {
          const [head, ...rest] = Arr.map(chunk, text);
          kept.push(...rest);

          return head;
        })
      : Effect.succeed(first);
  });

  const close = (code: number, reason?: string) =>
    Effect.ignore(writer.write(new Socket.CloseEvent(code, reason))).pipe(
      Effect.andThen(Scope.close(child, Exit.void)),
    );

  let taken = false;

  // The frames read next: those left from the batch of the last frame read, else a new batch.
  const batch = Effect.suspend(() => {
    const left = kept.splice(0);

    return Arr.isArrayNonEmpty(left) ? Effect.succeed(left) : Effect.map(pull, Arr.map(text));
  });

  const handOn = (keepalive: Keepalive.Keepalive) =>
    Socket.make({
      reader: Effect.suspend(() => {
        if (taken) {
          return Effect.fail(
            new Socket.SocketError({
              reason: new Socket.SocketOpenError({
                kind: "Unknown",
                cause: "the connection is already read",
              }),
            }),
          );
        }

        taken = true;

        return Effect.gen(function* () {
          yield* Effect.addFinalizer((exit: Exit.Exit<unknown, unknown>) =>
            Effect.ignore(writer.write(new Socket.CloseEvent(1000))).pipe(
              Effect.andThen(Scope.close(child, exit)),
            ),
          );

          // Started after the finalizer above, so it ends first, before the close is written.
          const running = yield* Keepalive.start(keepalive, writer, REFUSED);

          // The socket is read on a loop of its own, all the time, apart from the chain's demand, as Effect RPC reads it: a pong counts
          // when it comes, even while a stage is busy. The other frames wait for the chain with no bound, since a browser's WebSocket
          // holds no frame back either. A batch of pongs alone is passed over, so a pull keeps its promise of a frame. The loop is forked
          // after the finalizers above, so it ends first.
          const ahead = yield* Queue.unbounded<
            Arr.NonEmptyReadonlyArray<Frame>,
            Socket.SocketError
          >();

          // Effect's reader contract: closing the reader's scope fails a pull that waits. It fails as Effect's own WebSocket reader does
          // when its scope closes, with 1006.
          yield* Effect.addFinalizer(() =>
            Queue.fail(
              ahead,
              new Socket.SocketError({ reason: new Socket.SocketCloseError({ code: 1006 }) }),
            ),
          );

          yield* Effect.forkScoped(
            Effect.flatMap(batch, running.pongs).pipe(
              Effect.flatMap((rest) =>
                Arr.isArrayNonEmpty(rest) ? Queue.offer(ahead, rest) : Effect.void,
              ),
              Effect.forever,
              Effect.catch((error) => Queue.fail(ahead, error)),
            ),
          );

          return {
            pull: running.read(Queue.take(ahead)),
            upgrade: Socket.SocketUpgradeError.unsupported,
          };
        });
      }),
      writer: Effect.succeed(writer),
    });

  return { next, write: (frame: Frame) => writer.write(frame), close, handOn } satisfies Connection;
});
