// Whether GitHub's reply is a rate limit, read from its status, its headers and its message: which limit, until when, and
// for which resource. `read` is pure, with the time handed in; `pass` reads the time from `Clock` and fails with
// `RateLimited`. Nothing here waits or sends again. Not exported from the package: the live Layer and the fake use it.
import { DateTime, Duration, Effect, Option, Result, Schema } from "effect";
import { Headers } from "effect/http";
import * as GitHub from "../GitHub.ts";
import * as wire from "./wire.ts";

/** What a reply says about a rate limit: which one, until when, and the resource GitHub named. */
export interface Limit {
  readonly limit: "primary" | "secondary";
  readonly until: DateTime.Utc;
  readonly resource?: string;
}

// Octokit's own test, @octokit/plugin-throttling 11.0.5 dist-src/index.js:111.
const SECONDARY = /\bsecondary rate\b/i;

// GitHub's docs: "wait for at least one minute". Octokit's fallbackSecondaryRateRetryAfter is 60 seconds. It is GitHub's
// number, not a setting of ours.
const FALLBACK = Duration.minutes(1);

// x-ratelimit-reset: whole epoch seconds, digits only, so an empty text, `0x10` or `1e3` is no reset.
const Reset = Schema.String.check(Schema.isPattern(/^\d+$/u)).pipe(Schema.decodeTo(Schema.FiniteFromString));

/** A time `millis` from the epoch, or none when `DateTime` cannot hold it. */
const at = (millis: number): Option.Option<DateTime.Utc> => DateTime.make(millis);

/** The later of a time and now, so a reset already past gives the reply's own time. */
const notBefore = (now: DateTime.Utc) => (time: DateTime.Utc) => DateTime.max(time, now);

/** Whether a reply is a rate limit, read from its status, headers and message. Pure: `now` is handed in. */
export const read = (reply: GitHub.Reply, now: DateTime.Utc): Option.Option<Limit> => {
  if (reply.status !== 403 && reply.status !== 429) {
    return Option.none();
  }

  const header = (name: string) => Option.fromUndefinedOr(reply.headers[name]);
  const secondaryText = SECONDARY.test(wire.errorBody(reply.body).message ?? "");
  const spent = reply.headers["x-ratelimit-remaining"] === "0";

  const reset = header("x-ratelimit-reset").pipe(
    Option.flatMap(Schema.decodeUnknownOption(Reset)),
    Option.flatMap((seconds) => at(seconds * 1000)),
    Option.map(notBefore(now)),
  );

  const retryAfter = header("retry-after").pipe(
    Option.flatMap((value) => Result.getSuccess(Headers.parseRetryAfter(value))),
    Option.flatMap((value) => {
      const from = DateTime.toEpochMillis(now);

      // Never before now: Effect's delay is never below zero, and its parser refuses a negative number.
      return at(from + Duration.toMillis(Headers.retryAfterDelay(value, from)));
    }),
  );

  const limit: Option.Option<Limit["limit"]> = secondaryText
    ? Option.some("secondary")
    : spent
      ? Option.some("primary")
      : Option.isSome(retryAfter) || reply.status === 429
        ? Option.some("secondary")
        : Option.none();

  const fallback = DateTime.addDuration(now, FALLBACK);
  const resource = reply.headers["x-ratelimit-resource"];

  return Option.map(limit, (kind) => ({
    limit: kind,
    until:
      kind === "primary"
        ? Option.getOrElse(
            Option.orElse(reset, () => retryAfter),
            () => fallback,
          )
        : Option.getOrElse(
            Option.orElse(retryAfter, () => (spent ? reset : Option.none())),
            () => fallback,
          ),
    ...(resource === undefined || resource === "" ? {} : { resource }),
  }));
};

/** The reply as it is, or `RateLimited` when `read` says so, at the Clock's time. */
export const pass = (operation: string, reply: GitHub.Reply): Effect.Effect<GitHub.Reply, GitHub.RateLimited> =>
  Effect.map(DateTime.now, (now) => read(reply, now)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(reply),
        onSome: (held) => Effect.fail(new GitHub.RateLimited({ operation, ...held })),
      }),
    ),
  );
