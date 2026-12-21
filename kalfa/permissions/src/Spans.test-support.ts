// Record spans in memory and inspect how each ended.
import { Effect, Exit, Option, Predicate, Tracer } from "effect";

/** What one run did: how it ended and every span it made, in the order they started. */
interface Traced<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly spans: ReadonlyArray<Tracer.Span>;
}

/** Runs `program` under a tracer that keeps every span, whatever its name. */
export const traced = <A, E, R>(
  program: Effect.Effect<A, E, R>,
): Effect.Effect<Traced<A, E>, never, R> =>
  Effect.gen(function* () {
    const delegate = yield* Tracer.Tracer;
    const spans: Array<Tracer.Span> = [];

    const tracer = Tracer.make({
      span(options) {
        const span = delegate.span(options);
        spans.push(span);

        return span;
      },
    });

    const exit = yield* program.pipe(Effect.withTracer(tracer), Effect.exit);

    return { exit, spans };
  });

/** Whether a span ended, and how: a failure, a success, or not ended. */
export const endedAs = (span: Tracer.Span): "failure" | "success" | "open" =>
  Predicate.isTagged(span.status, "Ended")
    ? Exit.isFailure(span.status.exit)
      ? "failure"
      : "success"
    : "open";

/** The id of the span a span began under, or undefined. */
export const parentId = (span: Tracer.Span): string | undefined =>
  Option.getOrUndefined(span.parent)?.spanId;
