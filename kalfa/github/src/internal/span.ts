import { Cause, Deferred, Effect, Exit } from "effect";

/** Ends a span with void success or empty failure and returns the caller's outcome outside it. */
export const inOutcomeSpan = Effect.fnUntraced(function* <A, E, R>(
  name: string,
  work: Effect.Effect<A, E, R>,
) {
  const answer = yield* Deferred.make<A, E>();
  yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(restore(work));
      yield* Deferred.done(answer, exit);
      if (Exit.isFailure(exit)) return yield* Effect.failCause(Cause.empty);
    }).pipe(Effect.withSpan(name), Effect.exit, Effect.asVoid),
  );
  return yield* Deferred.await(answer);
});

/** Runs a GitHub API call in the shared call span. */
export const inCallSpan = <A, E, R>(work: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  inOutcomeSpan("github.call", work);
