import { Cause, Clock, Deferred, Effect, Exit, References, Stream, Tracer } from "effect";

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

// Ends a span with `exit` at the time the tracer reads, as Effect ends its own spans; a span already ended stays as it was.
const endSpanWith = (span: Tracer.Span, exit: Exit.Exit<void>) =>
  Effect.gen(function* () {
    if (span.status._tag === "Ended") return;

    const timed = yield* References.TracerTimingEnabled;

    span.end(timed ? yield* Clock.currentTimeNanos : 0n, exit);
  });

/**
 * Runs a stream in a span that ends from the stream's own outcome: empty failure when the stream failed, void success otherwise,
 * an early stop or a failure downstream included. The caller's own outcome goes on outside it.
 */
export const inOutcomeStreamSpan =
  (name: string, options?: Tracer.SpanOptionsNoTrace) =>
  <A, E, R>(stream: Stream.Stream<A, E, R>): Stream.Stream<A, E, Exclude<R, Tracer.ParentSpan>> =>
    Stream.unwrap(
      Effect.gen(function* () {
        // Whether this run of the stream failed. Made per run, so two runs never share it.
        let failed = false;

        // Not `Stream.withSpan`: it ends the span with the exit its scope closes with, which is the caller's own outcome.
        const span = yield* Effect.acquireRelease(Effect.makeSpan(name, options), (span) =>
          endSpanWith(span, failed ? Exit.failCause(Cause.empty) : Exit.void),
        );

        return stream.pipe(
          Stream.catchCause((cause) => {
            failed = true;

            return Stream.failCause(cause);
          }),
          Stream.provideService(Tracer.ParentSpan, span),
        );
      }),
    );
