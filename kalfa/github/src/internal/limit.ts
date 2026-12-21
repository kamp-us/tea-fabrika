// Whether GitHub's reply is a rate limit, read from its status, its headers and its message: which limit, until when, and
// for which resource. `pass` also works out how long to wait from that same reply. The live Layer and the fake both use
// `sending`, so the two cannot drift.
import {
  Clock,
  DateTime,
  Duration,
  Effect,
  Option,
  Predicate,
  Result,
  Schedule,
  Schema,
} from "effect";
import { Headers } from "effect/http";

import * as GitHub from "../GitHub.ts";
import * as wire from "./wire.ts";

/** What a reply says about a rate limit: which one, until when, and the resource GitHub named. */
export interface Limit {
  readonly limit: "primary" | "secondary";
  readonly until: DateTime.Utc;
  readonly wait?: Duration.Duration;
  readonly resource?: string;
}

// Octokit's own test, @octokit/plugin-throttling 11.0.5 dist-src/index.js:111.
const SECONDARY = /\bsecondary rate\b/i;

// GitHub's docs: "wait for at least one minute". Octokit's fallbackSecondaryRateRetryAfter is 60 seconds. It is GitHub's
// number, not a setting of ours.
const FALLBACK = Duration.minutes(1);

// x-ratelimit-reset: whole epoch seconds, digits only, so an empty text, `0x10` or `1e3` is no reset.
const Reset = Schema.String.check(Schema.isPattern(/^\d+$/u)).pipe(
  Schema.decodeTo(Schema.FiniteFromString),
);

/** A time `millis` from the epoch, or none when `DateTime` cannot hold it. */
const at = (millis: number): Option.Option<DateTime.Utc> => DateTime.make(millis);

// Octokit's margin (@octokit/plugin-throttling 11.0.5 dist-src/index.js:126): send after the reset. Apply it to every
// limit, not just primary, since Retry-After can be in whole seconds too.
const MARGIN = Duration.seconds(1);

const delay = (from: DateTime.Utc, to: DateTime.Utc) =>
  Duration.max(Duration.zero, DateTime.distance(from, to));

/** Whether a reply is a rate limit, read from its status, headers and message. Pure: `now` is handed in. */
export const read = (reply: GitHub.Reply, now: DateTime.Utc): Option.Option<Limit> => {
  if (reply.status !== 403 && reply.status !== 429) {
    return Option.none();
  }

  const header = (name: string) => Option.fromUndefinedOr(reply.headers[name]);
  const secondaryText = SECONDARY.test(wire.errorBody(reply.body).message ?? "");
  const spent = reply.headers["x-ratelimit-remaining"] === "0";

  const reset = spent
    ? header("x-ratelimit-reset").pipe(
        Option.flatMap(Schema.decodeUnknownOption(Reset)),
        Option.flatMap((seconds) => at(seconds * 1000)),
        Option.getOrUndefined,
      )
    : undefined;

  const from = DateTime.toEpochMillis(now);
  const retryAfter = header("retry-after").pipe(
    Option.flatMap((value) => Result.getSuccess(Headers.parseRetryAfter(value))),
    // Keep the same supported range as the diagnostic timestamp.
    Option.flatMap((value) =>
      Option.map(at(from + Duration.toMillis(Headers.retryAfterDelay(value, from))), (until) => ({
        value,
        until,
      })),
    ),
    Option.getOrUndefined,
  );

  if (!secondaryText && !spent && retryAfter === undefined && reply.status !== 429) {
    return Option.none();
  }

  const limit = !secondaryText && spent ? "primary" : "secondary";
  const resetUntil = reset === undefined ? undefined : DateTime.max(reset, now);
  const diagnostic =
    limit === "primary" ? (resetUntil ?? retryAfter?.until) : (retryAfter?.until ?? resetUntil);
  const until = diagnostic ?? DateTime.addDuration(now, FALLBACK);
  const resource = reply.headers["x-ratelimit-resource"];

  const retry = retryAfter?.value;
  const relative = retry?._tag === "Duration" ? retry.duration : undefined;
  const absolute =
    retry?._tag === "DateTime"
      ? reset === undefined
        ? retry.dateTime
        : DateTime.max(reset, retry.dateTime)
      : reset;
  const date = header("date").pipe(
    Option.flatMap((value) => Result.getSuccess(Headers.parseHttpDate(value))),
    Option.getOrUndefined,
  );
  const wait =
    absolute === undefined
      ? (relative ?? FALLBACK)
      : date !== undefined
        ? Duration.max(relative ?? Duration.zero, delay(date, absolute))
        : relative === undefined
          ? undefined
          : Duration.max(relative, delay(now, until));

  return Option.some({
    limit,
    until,
    ...(wait === undefined ? {} : { wait: Duration.sum(wait, MARGIN) }),
    ...(resource === undefined || resource === "" ? {} : { resource }),
  });
};

/**
 * The reply as it is, or `RateLimited` when `read` says so, at the Clock's time. A limited reply's status goes on the current
 * span, since `call` reads no reply then: each try writes it again, so the span holds the last.
 */
export const pass = (
  operation: string,
  reply: GitHub.Reply,
): Effect.Effect<GitHub.Reply, GitHub.RateLimited> =>
  Effect.map(DateTime.now, (now) => read(reply, now)).pipe(
    Effect.flatMap(
      Option.match({
        onNone: () => Effect.succeed(reply),
        onSome: (held) =>
          Effect.annotateCurrentSpan({ "http.response.status_code": reply.status }).pipe(
            Effect.andThen(Effect.fail(new GitHub.RateLimited({ operation, ...held }))),
          ),
      }),
    ),
  );

type Failure = GitHub.GitHubError | GitHub.RateLimited;

const retryDelay = (held: GitHub.RateLimited, now: number) =>
  held.wait ??
  Duration.millis(
    Math.max(0, DateTime.toEpochMillis(DateTime.addDuration(held.until, MARGIN)) - now),
  );

/**
 * When a limited request may go again, in epoch milliseconds, read at `now`: after the wait the reply gave, or after its
 * diagnostic time plus the margin.
 */
export const retryAt = (held: GitHub.RateLimited, now: number): number =>
  now + Duration.toMillis(retryDelay(held, now));

/**
 * The waits of one request. A failure that is not a limit, a wait that would pass `longest`, or one that would end at or after
 * `until`, ends it with no sleep. Schedule's elapsed time is a wall-clock difference, so measure the budget separately.
 */
const waits = (longest: Duration.Duration, until: DateTime.Utc | undefined) => {
  let firstLimit: bigint | undefined;

  return Schedule.forever.pipe(
    Schedule.setInputType<Failure>(),
    Schedule.modifyDelay(({ input, now }) =>
      Effect.succeed(
        Predicate.isTagged(input, "RateLimited") ? retryDelay(input, now) : Duration.zero,
      ),
    ),
    Schedule.while(({ input, attempt, duration }) => {
      if (!Predicate.isTagged(input, "RateLimited")) {
        return false;
      }

      return Effect.gen(function* () {
        const tick = yield* Clock.monotonicTimeNanos;
        firstLimit ??= tick;
        const waited = Duration.sum(Duration.nanos(tick - firstLimit), duration);

        if (!Duration.isLessThanOrEqualTo(waited, longest)) {
          return false;
        }

        if (
          until !== undefined &&
          retryAt(input, yield* Clock.currentTimeMillis) >= DateTime.toEpochMillis(until)
        ) {
          return false;
        }

        yield* Effect.annotateCurrentSpan({
          "kalfa.github.waits": attempt,
          "kalfa.github.waited": Duration.toMillis(waited),
        });

        return true;
      });
    }),
  );
};

// Only documented GitHub resource names can go in telemetry.
const traceResources: ReadonlySet<string> = new Set([
  "actions_runner_registration",
  "code_scanning_autofix",
  "code_scanning_upload",
  "code_search",
  "core",
  "dependency_sbom",
  "dependency_snapshots",
  "graphql",
  "integration_manifest",
  "scim",
  "search",
  "source_import",
]);

/**
 * What the span keeps of the limit a request gave up on: the limit, its diagnostic time, and the resource when recognized.
 * Written once, from the last limit: a span attribute cannot be taken away, so an earlier try's resource would stay.
 */
const noted = (held: GitHub.RateLimited) =>
  Effect.annotateCurrentSpan({
    "kalfa.github.limit": held.limit,
    "kalfa.github.until": DateTime.formatIso(held.until),
    ...(held.resource !== undefined && traceResources.has(held.resource)
      ? { "kalfa.github.resource": held.resource }
      : {}),
  });

/**
 * Runs `send`, then waits out each rate limit while the wait fits within `longest` and, given `until`, ends before it; past
 * either, fails with the last limit read, with no sleep. Each try runs `send` again, so it reads its own reply (and, above a login, asks for its token
 * again). A zero budget sends once even if the wake time has already passed. Nothing but `RateLimited` is sent again.
 */
export const sending = (
  send: Effect.Effect<GitHub.Reply, Failure>,
  longest: Duration.Duration,
  until?: DateTime.Utc,
): Effect.Effect<GitHub.Reply, Failure> =>
  (Duration.isPositive(longest)
    ? Effect.suspend(() => Effect.retry(send, waits(longest, until)))
    : send
  ).pipe(
    Effect.tapError((failed) =>
      Predicate.isTagged(failed, "RateLimited") ? noted(failed) : Effect.void,
    ),
  );
