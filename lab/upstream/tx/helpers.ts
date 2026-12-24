import { Effect } from "effect";

/**
 * Runs an effect on a brand new root fiber, so it does NOT inherit the caller's
 * `Effect.Transaction` service. A probe uses it to commit a rival transaction
 * from inside a transaction body, at an exact point.
 */
export const outside = <A>(effect: Effect.Effect<A>): Effect.Effect<A> =>
  Effect.promise(() => Effect.runPromise(effect));

/** Yields to the scheduler `n` times: a stand-in for I/O latency. */
export const yields = (n: number): Effect.Effect<void> =>
  Effect.repeat(Effect.yieldNow, { times: Math.max(0, n - 1) }).pipe(Effect.asVoid);
