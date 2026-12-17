import { Cause, Channel, Deferred, Effect, Exit, HashMap, Scope, Stream, Tracer } from "effect";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { HostRefused, type ReadError } from "../Errors.ts";
import type { HostSettings } from "../HostSettings.ts";
import type { Name, Read, Reads } from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import type { Most } from "../Settings.ts";

export interface HeldHost<Host> {
  readonly cell: SubscriptionRef.SubscriptionRef<Host>;
  readonly most: Most;
}

interface HeldSettings {
  readonly hostSettings: HashMap.HashMap<RepositoryPath, HostSettings>;
  readonly failing: ReadonlyMap<Name, ReadError>;
}

export const readSettings = (repository: RepositoryPath) => (host: HeldSettings) => {
  const failure = host.failing.get("hostSettings");
  if (failure !== undefined) return Effect.fail(failure);
  return Effect.fromOption(
    HashMap.get(host.hostSettings, repository),
    () => new HostRefused({ reason: "missing" }),
  );
};

export const traceSettings = Effect.fnUntraced(function* <R>(
  read: Effect.Effect<HostSettings, ReadError, R>,
  repository: RepositoryPath,
) {
  const answer = yield* Deferred.make<HostSettings, ReadError>();
  yield* Effect.uninterruptibleMask((restore) =>
    Effect.withSpan(Effect.asVoid(Deferred.into(restore(read), answer)), "codehost.hostSettings", {
      attributes: { "kalfa.codehost.repository": repository },
    }),
  );
  return yield* Deferred.await(answer);
});

export const watchRead = <A, Host, R>(
  read: Read<A>,
  held: Effect.Effect<HeldHost<Host>, never, R>,
  readsFrom: (host: Effect.Effect<Host>) => Reads,
): Stream.Stream<A, ReadError, R> => {
  const source = Stream.unwrap(
    Effect.map(held, ({ cell, most }) =>
      SubscriptionRef.changes(cell).pipe(
        Stream.mapEffect((observed) => read.from(readsFrom(Effect.succeed(observed)), most)),
        Stream.changes,
      ),
    ),
  ).pipe(
    // Close the failed source and make subsequent pulls return the same failure.
    Stream.catchCause(Stream.failCause),
  );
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
