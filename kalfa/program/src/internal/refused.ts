import { Cause, Clock, Context, Duration, Effect, Option, Random, Schema } from "effect";

import { Private, type Reason, refusal } from "./schemas.ts";
import { mayRetry } from "./tool.ts";

/**
 * The ending `ask` asks for when a provider refuses. The runner ends a program that answers once on it: others read only that it ended, and
 * the reason goes to whoever asked. Every other typed error leaves its process open.
 */
export class Refused extends Schema.TaggedError<Refused>()("Refused", {
  ...refusal,
  waited: Private.fields.waited,
}) {}

/** The refusal a step ended with, as the journal keeps it for whoever asked. None for any other typed error,
 * a program's own that is also named `Refused` included. */
export const refusalIn = (cause: Cause.Cause<unknown>): Option.Option<Private> =>
  Option.map(
    Option.filter(Cause.findErrorOption(cause), (error) => error instanceof Refused),
    ({ reason, waited }) => ({ reason, ...(waited === undefined ? {} : { waited }) }),
  );

/** How long `ask` asks an unavailable provider again: one minute. */
export const AskWait = Context.Reference<Duration.Duration>("@kalfa/program/AskWait", {
  defaultValue: () => Duration.minutes(1),
});

type NotNow =
  | { readonly _tag: "unavailable" }
  | { readonly _tag: "failed"; readonly reason: Reason };
const isNotNow = Schema.is(
  Schema.Union([Schema.TaggedStruct("unavailable", {}), Schema.TaggedStruct("failed", refusal)]),
);

/**
 * Asks a provider for its answer, and again while it is `unavailable`, for as long as `AskWait` says. The last try comes at the limit itself.
 * Each try is the same request, with the same delivery id. Access is checked before each one after the first. A refusal, and a provider that is
 * still unavailable at the limit, fail with `Refused`, so what comes out is one of the program's own results.
 *
 * @category combinators
 */
export const ask = <A extends { readonly _tag: string }, E, R>(
  request: () => Effect.Effect<A, E, R>,
): Effect.Effect<Exclude<A, NotNow>, E | Refused, R> =>
  Effect.gen(function* () {
    const limit = Duration.toMillis(yield* AskWait);
    const end = (yield* Clock.currentTimeMillis) + limit;
    for (let delay = 100; ; delay = Math.min(delay * 1.5, 5000)) {
      const answer = yield* request();
      if (!isNotNow(answer)) return answer as Exclude<A, NotNow>;
      const reason = answer._tag === "failed" ? answer.reason : answer._tag;
      const left = end - (yield* Clock.currentTimeMillis);
      if (reason !== "unavailable") return yield* new Refused({ reason });
      if (left <= 0) return yield* new Refused({ reason, ...(limit > 0 ? { waited: limit } : {}) });
      const jittered = Math.round(delay * (yield* Random.nextBetween(0.8, 1.2)));
      yield* Effect.sleep(Math.min(jittered, left));
      if (!(yield* mayRetry)) return yield* new Refused({ reason: "denied" });
    }
  });
