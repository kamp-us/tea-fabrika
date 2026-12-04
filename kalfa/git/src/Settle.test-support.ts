import { Effect } from "effect";

// Lets every fiber that can run, run, before the clock moves.
export const settle = Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow, {
  concurrency: 1,
  discard: true,
});
