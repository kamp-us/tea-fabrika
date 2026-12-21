import { Effect, Pull, Queue, Stream } from "effect";

import type { Turn } from "./serviceChange.ts";
import type { Message } from "./step.ts";

/** What a life takes next: a message of the input, or a nudge that a timer may be due. */
type Event =
  | Turn
  | { readonly _tag: "message"; readonly value: Message }
  | { readonly _tag: "wake" };

/**
 * The feed of one process: its input, pulled once, by one fiber in the process's scope, into a queue its lives take from in turn; a due timer nudges the
 * life through the same queue, so a life waiting for its next message wakes for a timer and no pull is ever cut. The pump pulls a message only
 * when a life asks for its next event and none is on its way, so the input runs no further ahead of the steps than the old inline pull did, and
 * nothing is pulled before a life is ready. A life that dies holds no message the next one cannot get: the one it was on is in the journal,
 * one asked for is in the queue, and the rest are still in the input. It notes when the input failed on its own, since what feeds a process is
 * not the process, and its failure restarts nothing.
 */
export interface Feed {
  /** The next event; once the input ended, the end, and once it failed, its failure. */
  readonly take: Effect.Effect<Event, unknown>;
  /** Ask the current life to check a replacement between two deliveries. */
  readonly offer: (turn: Turn) => Effect.Effect<boolean>;
  /** A nudge to look at the timers. Harmless when nothing is due. */
  readonly wake: Effect.Effect<void>;
  /** Whether the input failed on its own. */
  readonly failed: () => boolean;
}

/** The feed over one process's input, its pump running in the caller's scope. */
export const feedOf = (
  input: Stream.Stream<Message, unknown, unknown>,
): Effect.Effect<Feed, never, unknown> =>
  Effect.gen(function* () {
    const events = yield* Queue.bounded<Event, unknown>(1);
    const asks = yield* Queue.bounded<void>(1);
    const pull = yield* Stream.toPull(Stream.rechunk(input, 1));
    // A message was asked for and not yet taken: a second ask would pull one more ahead.
    let asked = false;
    let failed = false;

    const pumpOne = Effect.andThen(
      Queue.take(asks),
      Effect.flatMap(pull, (chunk) =>
        Effect.forEach(chunk, (value) => Queue.offer(events, { _tag: "message", value })),
      ),
    );

    yield* Effect.forever(pumpOne).pipe(
      Effect.catchCause((cause) =>
        Pull.isDoneCause(cause)
          ? Queue.end(events)
          : Effect.suspend(() => {
              failed = true;

              return Queue.failCause(events, cause);
            }),
      ),
      Effect.forkScoped,
    );

    const ask = Effect.suspend(() => {
      if (asked) {
        return Effect.void;
      }

      asked = true;

      return Queue.offer(asks, undefined);
    });

    return {
      take: Effect.andThen(ask, Queue.take(events)).pipe(
        Effect.tap((event) =>
          Effect.sync(() => {
            if (event._tag === "message") {
              asked = false;
            }
          }),
        ),
      ),
      offer: (turn) => Queue.offer(events, turn),
      wake: Effect.asVoid(Queue.offer(events, { _tag: "wake" })),
      failed: () => failed,
    };
  });
