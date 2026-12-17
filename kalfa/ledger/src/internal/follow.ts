/**
 * A follow made of a read and a wait: how every provider that holds its log in its own process, or reaches it by a call that answers once, follows a stream.
 */
import { Effect, Stream } from "effect";

import type { Entry, Revision } from "../Entry.ts";
import type { Failure } from "../Errors.ts";
import type { RemoteLedger } from "../Ledger.ts";

/**
 * The follow of a ledger that can read and wait: it reads the stream past the last revision it gave (`after` at first), then waits until the stream grows
 * past it, then reads again, until its caller stops it. Each entry comes once, oldest first, since each read starts past the last one given. The read's and
 * the wait's own guards are the follow's: an `after` past the types dies with the Ledger's text, and a stream name no append would take reads nothing and
 * waits until interrupted. A read is sent no types, so it never fails `EmptyTypes`.
 *
 * @category constructors
 */
export const followByWaiting =
  (ledger: Pick<RemoteLedger["Service"], "read" | "wait">) =>
  (stream: string, after: Revision): Stream.Stream<Entry, Failure> =>
    Stream.suspend(() => {
      let last = after;

      // Each turn reads past `last` as it is when the turn starts, then waits past `last` as the read left it.
      const read = Stream.suspend(() => ledger.read(stream, last)).pipe(
        Stream.catchTag("EmptyTypes", (empty) => Stream.die(empty)),
        Stream.tap((entry) =>
          Effect.sync(() => {
            last = entry.revision;
          }),
        ),
      );
      const grown = Stream.drain(
        Stream.fromEffect(Effect.suspend(() => ledger.wait(stream, last))),
      );

      return Stream.forever(Stream.concat(read, grown));
    });
