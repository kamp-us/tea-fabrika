// The pack builder reads the watch contract without loading the handler.
import { Context, Duration, type Effect, Schema } from "effect";

import type { Argument } from "./program.ts";

const Watch = Schema.Struct({
  pullRequest: Schema.Int,
  maxAge: Schema.Duration,
});

export class ReviewWatch extends Context.Service<
  ReviewWatch,
  {
    readonly watchReviews: Effect.Effect<typeof Watch.Type>;
  }
>()("@kalfa/fabrika/ReviewWatch") {
  static readonly id = "review-updates.v1";
  static readonly inputs = { watch_reviews: Watch };
  static readonly events = {
    reviewed: Schema.Struct({
      patchSet: Schema.String,
      account: Schema.String,
      says: Schema.String,
    }),
  };
  static readonly continuing = true;
  static readonly minRefreshInterval = Schema.Duration.annotateKey({ operation: this });

  static forRole<const R extends string>(
    role: R,
    options: { maxAge: Duration.Duration | Argument<Duration.Duration> },
  ) {
    const key = `${ReviewWatch.key}/${role}` as const;
    const service = Context.Service<typeof key, ReviewWatch["Service"]>(key);
    return Object.assign(service, {
      role,
      operation: ReviewWatch,
      maxAge: options.maxAge,
    });
  }
}
