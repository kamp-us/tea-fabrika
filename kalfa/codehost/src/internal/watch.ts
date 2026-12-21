import { Cause, Channel, Effect, Exit, Scope, Stream, Tracer } from "effect";

import type { Read } from "../Read.ts";

/**
 * A watch over a host's answers to one read: each answer that differs from the last one given, a failure that stays failed on the next
 * pull, and one `codehost.watch` span over the watch's whole life.
 */
export const watched = <A, E, R>(
  read: Read<A>,
  answers: Stream.Stream<A, E, R>,
): Stream.Stream<A, E, R> =>
  traceWatch(
    read,
    answers.pipe(
      Stream.changes,
      // Close the failed source and make subsequent pulls return the same failure.
      Stream.catchCause(Stream.failCause),
    ),
  );

/**
 * The span of a watch, with the read's attributes. A host settings watch closes its span in its own scope, so the span never keeps the
 * consumer's answer or the settings error.
 */
const traceWatch = <A, E, R>(
  read: Read<A>,
  source: Stream.Stream<A, E, R>,
): Stream.Stream<A, E, R> => {
  const attributes = { ...read.attributes, "kalfa.codehost.read": read.name };
  if (read.name !== "hostSettings")
    return Stream.withSpan(source, "codehost.watch", { attributes });

  // Close the span in its own scope so it never retains the consumer's result or the settings error.
  return Stream.fromChannel(
    Channel.acquireUseRelease(
      Effect.gen(function* () {
        const scope = yield* Scope.make();
        const span = yield* Scope.provide(
          Effect.makeSpanScoped("codehost.watch", { attributes }),
          scope,
        );
        return { scope, span };
      }),
      ({ span }) => Channel.provideService(source.channel, Tracer.ParentSpan, span),
      ({ scope }, exit) =>
        Scope.close(scope, Exit.isSuccess(exit) ? Exit.void : Exit.failCause(Cause.empty)),
    ),
  );
};
