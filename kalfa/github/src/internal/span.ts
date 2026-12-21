import type { Tracer } from "effect";
import { Cause, Deferred, Effect, Exit, Stream } from "effect";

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

/** Runs a stream in a span that ends with void success or empty failure; the caller's own failure goes on outside it. */
export const inOutcomeStreamSpan =
  (name: string, options?: Tracer.SpanOptions) =>
  <A, E, R>(stream: Stream.Stream<A, E, R>): Stream.Stream<A, E, Exclude<R, Tracer.ParentSpan>> =>
    Stream.suspend(() => {
      // This run's failure, held outside the span. Made per run, so two runs never share it.
      let failed: Cause.Cause<E> | undefined;

      return stream.pipe(
        Stream.catchCause((cause) => {
          failed = cause;

          return Stream.failCause(Cause.empty);
        }),
        Stream.withSpan(name, options),
        Stream.catchCause((cause) => Stream.failCause(failed ?? cause)),
      );
    });
