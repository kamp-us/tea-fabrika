import { Cause, Channel, type Duration, Effect, Exit, Queue, Scope, Stream, Tracer } from "effect";

import type { Read, Wake } from "../Read.ts";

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

/**
 * A woken poll: it reads at once, then after `every` or the first sign, whichever comes first, and only while pulled. The signs are
 * subscribed before the first read, so none is lost; many signs before the next read are one read, and a sign while nobody pulls waits
 * for the next pull. When the signs end, the wait is the interval alone. The watch's scope lets go of the signs.
 */
export const woken = <A, E>(
  once: Effect.Effect<A, E>,
  every: Duration.Duration,
  wake: Wake,
): Stream.Stream<A, E> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const pending = yield* Queue.sliding<void>(1);
      const signs = yield* wake;
      yield* Effect.forkScoped(Stream.runForEach(signs, () => Queue.offer(pending, undefined)));
      const next = Effect.raceFirst(Effect.sleep(every), Queue.take(pending)).pipe(
        Effect.andThen(once),
      );
      return Stream.concat(Stream.fromEffect(once), Stream.fromEffectRepeat(next));
    }),
  );
