import { Cause, Clock, Deferred, Effect, Exit, References, Stream, Tracer } from "effect";

/**
 * What a span keeps of an outcome: a success, an interruption or a failure, and nothing more. A value, a cause or an annotation
 * can quote GitHub's answer, so a success keeps no value, a failure an empty cause, and an interruption is a new one with no
 * fiber id.
 */
const stripExit = (exit: Exit.Exit<unknown, unknown>): Exit.Exit<void> => {
  if (Exit.isSuccess(exit)) return Exit.void;

  return Cause.hasInterruptsOnly(exit.cause) ? Exit.interrupt() : Exit.failCause(Cause.empty);
};

/** Ends a span with what `stripExit` keeps of the work's outcome, and returns the caller's whole outcome outside it. */
export const inOutcomeSpan = Effect.fnUntraced(function* <A, E, R>(
  name: string,
  work: Effect.Effect<A, E, R>,
) {
  const answer = yield* Deferred.make<A, E>();
  yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(restore(work));
      yield* Deferred.done(answer, exit);
      return yield* stripExit(exit);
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

// The scope closes with the caller's own outcome. Of it, only an interruption is the read's own: the read was cut short.
const cutShort = (closed: Exit.Exit<unknown, unknown>): Exit.Exit<void> =>
  Exit.isFailure(closed) && Cause.hasInterruptsOnly(closed.cause) ? Exit.interrupt() : Exit.void;

/**
 * Runs a stream in a span that ends from the stream's own outcome, as `stripExit` keeps it: a failure or an interruption when the
 * stream failed or was cut short, a success otherwise, an early stop or a failure downstream included. The caller's own outcome
 * goes on outside it.
 */
export const inOutcomeStreamSpan =
  (name: string, options?: Tracer.SpanOptionsNoTrace) =>
  <A, E, R>(stream: Stream.Stream<A, E, R>): Stream.Stream<A, E, Exclude<R, Tracer.ParentSpan>> =>
    Stream.unwrap(
      Effect.gen(function* () {
        // What the span keeps of this run's own failure, if it failed. Made per run, so two runs never share it.
        let own: Exit.Exit<void> = Exit.void;

        // Not `Stream.withSpan`: it ends the span with the exit its scope closes with, which is the caller's own outcome.
        const span = yield* Effect.acquireRelease(Effect.makeSpan(name, options), (span, closed) =>
          endSpanWith(span, Exit.isFailure(own) ? own : cutShort(closed)),
        );

        return stream.pipe(
          Stream.catchCause((cause) => {
            own = stripExit(Exit.failCause(cause));

            return Stream.failCause(cause);
          }),
          Stream.provideService(Tracer.ParentSpan, span),
        );
      }),
    );
