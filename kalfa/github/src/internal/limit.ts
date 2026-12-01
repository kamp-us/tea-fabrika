// Whether GitHub's reply is a rate limit, read from its status, its headers and its message: which limit, until when, and
// for which resource. `read` is pure, with the time handed in; `pass` reads the time from `Clock` and fails with
// `RateLimited`; `sending` runs a send, and runs it again one second past each limit's time, while all its waiting stays within
// the longest wait. Not exported from the package: the live Layer and the fake both send through `sending`, so the two cannot
// drift.
import { DateTime, Duration, Effect, Option, Predicate, Result, Schedule, Schema } from "effect";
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

/**
 * The reply as it is, or `RateLimited` when `read` says so, at the Clock's time. A limited reply's status goes on the current
 * span, since `call` reads no reply then: each try writes it again, so the span holds the last.
 */
export const pass = (operation: string, reply: GitHub.Reply): Effect.Effect<GitHub.Reply, GitHub.RateLimited> =>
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

// Octokit's margin, @octokit/plugin-throttling 11.0.5 dist-src/index.js:126: "Add one second so we retry _after_ the reset
// time". On every limit, not only the primary's: `retry-after` is whole seconds too, and one second more never sends early.
// It is GitHub's rounding, not a setting of ours.
const MARGIN = Duration.seconds(1);

/** When to send again: one second past the time GitHub gave. */
const wake = (held: GitHub.RateLimited): DateTime.Utc => DateTime.addDuration(held.until, MARGIN);

type Failure = GitHub.GitHubError | GitHub.RateLimited;

/**
 * The waits of one request: until each limit's wake, while the time from the first limit to the next send stays within
 * `longest`. A failure that is not a limit, and a wait that would pass `longest`, end it with no sleep.
 */
const waits = (longest: Duration.Duration) =>
  Schedule.forever.pipe(
    Schedule.setInputType<Failure>(),
    Schedule.modifyDelay(({ input, now }) =>
      Effect.succeed(
        Predicate.isTagged(input, "RateLimited")
          ? Duration.millis(Math.max(0, DateTime.toEpochMillis(wake(input)) - now))
          : Duration.zero,
      ),
    ),
    Schedule.while(
      ({ input, elapsed, duration }) =>
        Predicate.isTagged(input, "RateLimited") &&
        Duration.isLessThanOrEqualTo(Duration.sum(Duration.millis(elapsed), duration), longest),
    ),
    // Runs only for a wait that happens: `attempt` is how many so far, and `waited` the time from the first limit to this
    // wait's end, in ms.
    Schedule.tap(({ attempt, elapsed, duration }) =>
      Effect.annotateCurrentSpan({
        "kalfa.github.waits": attempt,
        "kalfa.github.waited": elapsed + Duration.toMillis(duration),
      }),
    ),
  );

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
 * What the span keeps of the limit a request gave up on: the limit, GitHub's time, and the resource when its name is recognized.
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
 * Runs `send`, and again one second past each rate limit's time, while all the waiting stays within `longest`; past it, fails
 * with the last limit read. Each try runs `send` again, so it reads its own reply (and, above a login, asks for its token
 * again). A zero budget sends once even if the wake time has already passed. Nothing but `RateLimited` is sent again.
 */
export const sending = (
  send: Effect.Effect<GitHub.Reply, Failure>,
  longest: Duration.Duration,
): Effect.Effect<GitHub.Reply, Failure> =>
  (Duration.isZero(longest) ? send : Effect.retry(send, waits(longest))).pipe(
    Effect.tapError((failed) => (Predicate.isTagged(failed, "RateLimited") ? noted(failed) : Effect.void)),
  );
