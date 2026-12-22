/**
 * Redelivery on GitHub: a pass over the webhook deliveries GitHub could not hand over, which asks it to send each of them again. GitHub tries a
 * delivery once and never again by itself, but it keeps a list of them and sends one again, under the same delivery id, when it is asked.
 *
 * **Details**
 *
 * An App has one webhook URL for every repository it is installed in, so a pass covers the whole App: it may ask for the delivery of a repository
 * the caller does not listen to, and the receiver answers that one as it answers any other.
 */
import * as GitHub from "@kalfa/github";
import { Clock, DateTime, Duration, Effect, Result, Schema, Semaphore, Stream } from "effect";

import { HostRefused, HostUnavailable, type ReadError } from "../Errors.ts";
import { readError } from "./Client.ts";
import { events } from "./Deliveries.ts";

// GitHub's largest page.
const PAGE = 100;

/**
 * One attempt at a delivery, as GitHub lists it. GitHub's docs do not say what `status` reads for a 202, so the code goes by `status_code`.
 */
const Attempt = Schema.Struct({
  id: Schema.Finite,
  /** The delivery's own id, the same for each attempt at it. */
  guid: Schema.String,
  delivered_at: Schema.DateTimeUtcFromString,
  redelivery: Schema.Boolean,
  /** Zero, null or none where nothing answered. */
  status_code: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  event: Schema.String,
});
type Attempt = typeof Attempt.Type;

const ListDeliveries = GitHub.route("GET /app/hook/deliveries", {
  auth: "app",
  query: { per_page: Schema.Int },
  success: Schema.Array(Attempt),
});
const Redeliver = GitHub.route("POST /app/hook/deliveries/{delivery_id}/attempts", {
  auth: "app",
});

const taken: ReadonlySet<string> = new Set(events.map(({ name }) => name));
const at = (attempt: Attempt) => DateTime.toEpochMillis(attempt.delivered_at);
/** GitHub's own line between a delivery that got through and one that did not. */
const failed = ({ status_code: code }: Attempt) =>
  code === undefined || code === null || code < 200 || code > 399;

/**
 * How far a pass looks, and how it treats GitHub.
 *
 * @category models
 */
export interface RedeliveryOptions {
  /** How far back the first pass looks. GitHub keeps a delivery for 3 days. */
  readonly window: Duration.Duration;
  /** How far before the last complete pass the next one looks again, for an attempt GitHub listed late. */
  readonly overlap: Duration.Duration;
  /** The least time from the end of one request to send one again to the next, in any pass. GitHub asks for a second between writes. */
  readonly pause: Duration.Duration;
  /** How long one request may take before GitHub counts as unavailable. */
  readonly timeout: Duration.Duration;
}

/**
 * Makes the passes over the App's failed deliveries, over a `GitHub` service logged in as the App or as an installation of it.
 *
 * **Details**
 *
 * A pass asks once for each delivery that is one of the six `events`, that GitHub marks as failed and that was never tried again. It keeps in
 * memory how far it got, so a later pass reads only what is new; made anew, it reads the whole window, and what GitHub lists as tried again
 * stays done. A pass that fails gives its error, and the next one covers all of it again. A refusal to send one delivery again, for any reason
 * but `login`, is not such a failure: it is that delivery's answer. The pass logs a warning with the reason, goes on, and does not ask for it
 * again while the memory lasts; `requested` counts only what GitHub accepted.
 *
 * Passes take turns: one that begins while another runs waits for it. Every request waits out what is left of `pause` since the last one ended,
 * in the same pass or an earlier one, and whether that one was answered, failed or was canceled.
 *
 * **Gotchas**
 *
 * A new attempt that GitHub does not list yet, after the memory was lost, is asked for once more. The receiver drops it by its delivery id.
 * The time of the last request is only in memory too, so the first request of a new redeliverer does not wait.
 *
 * @category constructors
 */
export const redeliverer = Effect.fnUntraced(function* (
  options: RedeliveryOptions,
): Effect.fn.Return<
  { readonly pass: Effect.Effect<{ readonly requested: number }, ReadError> },
  never,
  GitHub.GitHub
> {
  const github = yield* GitHub.GitHub;
  const window = Duration.toMillis(options.window);
  const overlap = Duration.toMillis(options.overlap);
  /** When the last pass that ended well began. */
  let mark: number | undefined;
  /** What was asked for, by guid, with the time of the delivery: GitHub may list the new attempt later. */
  const asked = new Map<string, number>();
  /** When the last request ended, on the clock that nobody can set back. */
  let last: bigint | undefined;
  const turn = Semaphore.makeUnsafe(1);

  const late = () => new HostUnavailable({});

  /** Every attempt since `from`, and the rest of the page `from` is on. GitHub's own redelivery script relies on the list being newest first. */
  const listed = (from: number) =>
    GitHub.pages(ListDeliveries, { query: { per_page: PAGE } }).pipe(
      Stream.mapError(readError),
      // (`Stream.timeout` would end the list there, as if it were whole)
      Stream.timeoutOrElse({ duration: options.timeout, orElse: () => Stream.fail(late()) }),
      Stream.takeUntil((page) => page.some((attempt) => at(attempt) < from)),
      Stream.runCollect,
      Effect.map((pages) => pages.flat()),
    );

  const rest = Effect.gen(function* () {
    if (last === undefined) return;
    const since = Duration.nanos((yield* Clock.monotonicTimeNanos) - last);
    if (Duration.isLessThan(since, options.pause))
      yield* Effect.sleep(Duration.subtract(options.pause, since));
  });

  const ask = (id: number) =>
    GitHub.call(Redeliver, { params: { delivery_id: id } }).pipe(
      Effect.mapError(readError),
      Effect.timeoutOrElse({ duration: options.timeout, orElse: () => Effect.fail(late()) }),
      // (from its end, not its beginning: the client may have waited out a rate limit and sent it again)
      Effect.ensuring(
        Effect.map(Clock.monotonicTimeNanos, (now) => {
          last = now;
        }),
      ),
    );

  const pass = Effect.gen(function* () {
    const began = yield* Clock.currentTimeMillis;
    const from = Math.max(began - window, mark === undefined ? -Infinity : mark - overlap);
    for (const [guid, when] of asked) if (when < from) asked.delete(guid);

    const attempts = yield* listed(from);
    const tries = new Map<string, number>();
    for (const { guid } of attempts) tries.set(guid, (tries.get(guid) ?? 0) + 1);
    const wanted = attempts
      .filter(
        (attempt) =>
          at(attempt) >= from &&
          taken.has(attempt.event) &&
          failed(attempt) &&
          !attempt.redelivery &&
          tries.get(attempt.guid) === 1 &&
          !asked.has(attempt.guid),
      )
      .toReversed();

    let requested = 0;
    for (const attempt of wanted) {
      // Past 2^53 the number read here may be another delivery's.
      if (!Number.isSafeInteger(attempt.id)) {
        yield* Effect.logWarning("A webhook delivery was not asked for: its id is too large");
        continue;
      }
      yield* rest;
      const answer = yield* Effect.result(ask(attempt.id));
      if (Result.isSuccess(answer)) requested += 1;
      else {
        const { failure } = answer;
        if (!Schema.is(HostRefused)(failure) || failure.reason === "login")
          return yield* Effect.fail(failure);
        yield* Effect.logWarning(
          `A webhook delivery will not be asked for again: GitHub refused it (${failure.reason})`,
        );
      }
      asked.set(attempt.guid, at(attempt));
    }
    mark = began;
    return { requested };
  }).pipe(turn.withPermit, Effect.provideService(GitHub.GitHub, github));

  return { pass };
});
