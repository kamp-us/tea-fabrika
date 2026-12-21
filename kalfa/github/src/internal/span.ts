import { Cause, Channel, Deferred, Effect, Exit, Scope, Stream, Tracer } from "effect";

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

/**
 * Runs a whole stream in a span that ends with void success or empty failure, as `inOutcomeSpan` does for one effect. The span
 * is made in a scope of its own, so it never keeps what the stream gave or failed with.
 */
export const inOutcomeStream = <A, E, R>(
  name: string,
  attributes: Record<string, unknown>,
  stream: Stream.Stream<A, E, R>,
): Stream.Stream<A, E, Exclude<R, Tracer.ParentSpan>> =>
  Stream.fromChannel(
    Channel.acquireUseRelease(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const span = yield* Scope.provide(Effect.makeSpanScoped(name, { attributes }), scope);

        return { scope, span };
      }),
      ({ span }) => Channel.provideService(stream.channel, Tracer.ParentSpan, span),
      ({ scope }, exit) =>
        Scope.close(scope, Exit.isSuccess(exit) ? Exit.void : Exit.failCause(Cause.empty)),
    ),
  );
