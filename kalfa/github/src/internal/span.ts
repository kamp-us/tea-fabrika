import { Cause, Deferred, Effect, Exit } from "effect";

import type * as GitHub from "../GitHub.ts";

/** Runs `work` in the span `github.call`. The span reports success or failure without keeping the caller's value or cause. */
export const inCallSpan = Effect.fnUntraced(function* <A, R>(
  work: Effect.Effect<A, GitHub.GitHubError | GitHub.RateLimited, R>,
) {
  const answer = yield* Deferred.make<A, GitHub.GitHubError | GitHub.RateLimited>();
  yield* Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
      const exit = yield* Effect.exit(restore(work));
      yield* Deferred.done(answer, exit);
      if (Exit.isFailure(exit)) return yield* Effect.failCause(Cause.empty);
    }).pipe(Effect.withSpan("github.call"), Effect.exit, Effect.asVoid),
  );
  return yield* Deferred.await(answer);
});
