/**
 * The keepalive of a connection `connect` made: a pinger that writes the ping each interval, and the pong taken out of each batch the
 * connection's read loop reads, as it comes.
 *
 * **Details**
 *
 * One flag says whether the last ping is still unanswered. Each tick of the pinger fails the connection as stalled when it is, and
 * otherwise writes the ping and sets it; only the exact pong text clears it. A stall writes a close of 4000 with the reason `Stalled`,
 * then completes a `Deferred` the reader races. The pinger is forked in the reader's scope, so it ends with the chain.
 *
 * @internal
 */
import { Deferred, Effect, Ref, Schedule } from "effect";
import type { Duration, Scope } from "effect";
import { Socket } from "effect/socket";

import type { Frame } from "../Frame.ts";
import { Stalled } from "../Ping.ts";

/**
 * What a connection pings with: the interval the gateway named, and the two fixed frames.
 *
 * @internal
 */
export interface Keepalive {
  readonly interval: Duration.Duration;
  readonly ping: Frame;
  readonly pong: Frame;
}

/**
 * A running keepalive: `pongs` takes the pongs out of a batch read, and `read` runs a read that fails with the stall once a ping has gone
 * unanswered past the next, even when the stall's own close is what ended the read.
 *
 * @internal
 */
export interface Running {
  readonly pongs: (frames: ReadonlyArray<Frame>) => Effect.Effect<Array<Frame>>;
  readonly read: <A>(
    read: Effect.Effect<A, Socket.SocketError>,
  ) => Effect.Effect<A, Socket.SocketError>;
}

/**
 * Starts the pinger in the current scope, writing through `writer` and closing with `code` on a stall.
 *
 * @internal
 */
export const start = Effect.fnUntraced(function* (
  keepalive: Keepalive,
  writer: Socket.Writer,
  code: number,
): Effect.fn.Return<Running, never, Scope.Scope> {
  const unanswered = yield* Ref.make(false);
  // Set before the stall's close is written, so a read that close fails knows it was the stall.
  const stalling = yield* Ref.make(false);
  const stall = yield* Deferred.make<never, Socket.SocketError>();

  // The stall leaves the socket as Effect's own read failure, as Effect RPC carries its ping timeout; `Transport.socket` takes the
  // `Stalled` out of it.
  const stalled = new Stalled({ waiting: "pong" });
  const failure = new Socket.SocketError({
    reason: new Socket.SocketReadError({ cause: stalled }),
  });

  // One tick: whether the pinger goes on. A write that fails means the socket closed, which the reader sees for itself.
  const tick = Effect.gen(function* () {
    if (yield* Ref.get(unanswered)) {
      // The close first, so the far end reads this one and not the chain's own close as it ends; a read the close fails still fails with the stall.
      yield* Ref.set(stalling, true);
      yield* Effect.ignore(writer.write(new Socket.CloseEvent(code, stalled._tag)));
      yield* Deferred.fail(stall, failure);

      return false;
    }

    yield* Ref.set(unanswered, true);

    return yield* writer.write(keepalive.ping).pipe(
      Effect.as(true),
      Effect.orElseSucceed(() => false),
    );
  });

  // The first ping waits one interval, as each after it does; the pinger stops at a stall or a closed socket.
  yield* Effect.forkScoped(
    Effect.scheduleFrom(
      tick,
      true,
      Schedule.spaced(keepalive.interval).pipe(Schedule.while(({ input }) => input === true)),
    ),
  );

  return {
    pongs: (frames) =>
      Effect.suspend(() => {
        const rest = frames.filter((frame) => frame !== keepalive.pong);

        return rest.length === frames.length
          ? Effect.succeed(rest)
          : Effect.as(Ref.set(unanswered, false), rest);
      }),
    read: (read) =>
      Effect.raceFirst(
        Deferred.await(stall),
        Effect.catch(read, (error) =>
          Effect.flatMap(Ref.get(stalling), (stalls) =>
            stalls ? Deferred.await(stall) : Effect.fail(error),
          ),
        ),
      ),
  };
});
