// Rate limit: at most `max` takes in any window of `every` milliseconds. Written against the kernel's public face only.
import { Clock, Data, Effect, Schema } from "effect";

import { emit, event, fold, read } from "../../../contenders/eventlog/kernel.ts";

export class RateLimited extends Data.TaggedError("RateLimited")<{ readonly name: string; readonly retryAfter: number }> {}

export const make = (name: string, options: { readonly max: number; readonly every: number }) => {
  // The time is in the event, because `commit.at` is 0 while the step still runs.
  const Took = event(`rate-limit/${name}/took`, Schema.Struct({ at: Schema.Number }));
  // `whole`: an undo must not hand the token back. The author of a library has to think of Undo to know this.
  const recent = fold(`rate-limit/${name}`, [] as ReadonlyArray<number>, { whole: true }).on(Took, (times, { at }) =>
    [...times, at].slice(-options.max),
  );
  const take = Effect.gen(function* () {
    const now = yield* Clock.currentTimeMillis;
    const times = yield* read(recent);
    const oldest = times.length < options.max ? undefined : times[0];
    if (oldest !== undefined && now < oldest + options.every)
      return yield* new RateLimited({ name, retryAfter: oldest + options.every - now });
    yield* emit(Took({ at: now }));
  });
  return { take, recent, Took };
};
