// Drive GitHub's live and fake senders without a socket, recording requests and synthetic waits.
import {
  Clock,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Logger,
  Option,
  Queue,
  Redacted,
  References,
  Tracer,
} from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import { untyped } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { liveSettings, reply, type Step } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import type * as Settings from "./Settings.ts";
import * as GitHubTest from "./TestGitHub.ts";

// ---- the stand-in for `fetch`

/** What the stand-in `fetch` was handed for one request, read back from the real `Request` it made. */
export interface Seen {
  readonly url: string;
  readonly method: string;
  /** Each header by its lowercase name, as a real `Request` holds them. */
  readonly headers: Readonly<Record<string, string>>;
  /** How the request said a redirect is followed: `fetch` follows by itself unless it is `manual`. */
  readonly redirect: string;
  readonly body: string | undefined;
}

/** What the stand-in answers for a request: a `Response`, or a throw or a rejection, which `fetch` does for a failed exchange. */
export type Script = (seen: Seen, index: number) => Response | Promise<Response>;

/** A `fetch` that makes a real `Request`, records it, and answers as `script` says, with every request it saw. */
const standIn = (script: Script) => {
  const seen: Array<Seen> = [];

  const fetch: typeof globalThis.fetch = async (input, init) => {
    // As the real `fetch` does first: a header value it cannot carry throws here, and the message holds the value.
    const request = new Request(input, init);
    const body = request.body === null ? undefined : await request.text();

    const entry: Seen = {
      url: request.url,
      method: request.method,
      headers: Object.fromEntries(request.headers),
      redirect: request.redirect,
      body,
    };

    const index = seen.push(entry) - 1;

    // A turn of the event loop before each answer, so a law whose code sends again with no wait still lets `bounded`'s real
    // timer fire: a loop of Promises alone would starve it, and the law would hang with no message.
    await new Promise((resolve) => setImmediate(resolve));

    return script(entry, index);
  };

  return { fetch, seen };
};

/** The `If-None-Match` each request carried, in order: `undefined` where it carried none. */
export const validators = (seen: ReadonlyArray<Seen>) =>
  seen.map((each) => each.headers["if-none-match"]);

// ---- running a program over the live Layer

/** What one run did: how it ended, what the stand-in `fetch` saw, every span it made and every log line it wrote. */
export interface Run<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly seen: ReadonlyArray<Seen>;
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
}

/**
 * What a run over the live Layer takes: the login's token (or, in `as`, another login in its place), the address, and how many
 * redirects one call follows. `layer`, when given, makes the live Layer from the settings in place of the plain one, as an app
 * writes it; the run puts `FetchHttpClient.layer` under it.
 */
interface Options {
  readonly login: string;
  readonly as?: GitHub.Login.Login;
  readonly layer?: (
    settings: Settings.Values,
  ) => Layer.Layer<GitHub.GitHub, GitHub.GitHubError | GitHub.RateLimited, HttpClient.HttpClient>;
  /** The settings whole, in place of the ones made from `apiUrl`, `redirects` and `longestWait`. */
  readonly settings?: Settings.Values;
  readonly apiUrl?: string;
  /** An address put in past its brand by a cast, as a caller who skipped the types could: the Layer takes it as it is. */
  readonly unchecked?: string;
  readonly redirects?: number;
  /** The longest wait, as the setting's text: `0 seconds` unless given, so a limit fails at once. */
  readonly longestWait?: string;
}

/** How long, on the real clock, one run may take: a loop that never waits never moves `TestClock`, so it would hang the law. */
const HUNG = Duration.seconds(10);

const HUNG_TEXT = "the run did not end within 10 seconds of real time: it loops with no wait";

// Whether a run of the law now running has hung. Once one has, every later run of that law (fast-check's shrinks) dies at once,
// so the law fails in about 10 seconds, not after a hung run per shrink. Each law starts clear.
let hung = false;

export const resetBounded = () => {
  hung = false;
};

/** Runs `effect`, or dies saying it ran on past `HUNG` of real time, so a law fails with a message where it would hang. */
const bounded = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
  Effect.suspend(() =>
    hung
      ? Effect.die(HUNG_TEXT)
      : Effect.raceFirst(
          effect,
          TestClock.withLive(Effect.sleep(HUNG)).pipe(
            Effect.andThen(
              Effect.suspend(() => {
                hung = true;

                return Effect.die(HUNG_TEXT);
              }),
            ),
          ),
        ),
  );

/** The live Layer over the real `FetchHttpClient.layer`, for a login's token (or `layer`'s own) and the settings. */
const liveLayer = (options: Options) => {
  const settings =
    options.settings ??
    (options.unchecked === undefined
      ? liveSettings(options)
      : { ...liveSettings(options), apiUrl: untyped(options.unchecked) });
  const live =
    options.layer === undefined
      ? GitHubLive.layer({
          login: options.as ?? new GitHub.Login.Token({ token: Redacted.make(options.login) }),
          settings,
        })
      : options.layer(settings);

  return live.pipe(Layer.provide(FetchHttpClient.layer));
};

/** Runs `program` over the live Layer on the stand-in `fetch`, under a recording tracer and a recording logger at every level. */
export const through = <A, E>(
  program: Effect.Effect<A, E, GitHub.GitHub>,
  options: Options,
  script: Script,
): Effect.Effect<Run<A, E | GitHub.GitHubError | GitHub.RateLimited>> =>
  Effect.gen(function* () {
    const stand = standIn(script);
    const spans: Array<Tracer.Span> = [];
    const logs: Array<string> = [];

    const delegate = yield* Tracer.Tracer;

    const tracer = Tracer.make({
      span(spanOptions) {
        const span = delegate.span(spanOptions);
        spans.push(span);

        return span;
      },
    });

    const logger = Logger.map(Logger.formatStructured, (entry) => {
      logs.push(JSON.stringify(entry));
    });

    const exit = yield* program.pipe(
      Effect.provide(liveLayer(options)),
      Effect.provideService(FetchHttpClient.Fetch, stand.fetch),
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "All"),
      Effect.exit,
    );

    return { exit, seen: stand.seen, spans, logs };
  }).pipe(bounded);

/** A recording tracer over the current one, and the spans it made. */
const recording = Effect.map(Tracer.Tracer, (delegate) => {
  const spans: Array<Tracer.Span> = [];

  const tracer = Tracer.make({
    span(spanOptions) {
      const span = delegate.span(spanOptions);
      spans.push(span);

      return span;
    },
  });

  return { tracer, spans };
});

/** How a driven run ended, and how long each wait it started was, in ms, in order. */
interface Driven<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly slept: ReadonlyArray<number>;
}

/** The most waits a driven run may start before it is stopped: no case of these laws waits more than four times. */
const MOST_WAITS = 10;

/** The wall shift at a read; `sampled` marks an effectful millisecond read. */
type WallOffset = (millis: number, sampled: boolean) => number;

/** Keep the first effectful wall sample unchanged, then shift only wall time for later reads. */
export const stepWallAfterSample = (millis: number): WallOffset => {
  let shifted = false;

  return (_at, sampled) => {
    const offset = shifted ? millis : 0;
    shifted ||= sampled;

    return offset;
  };
};

/**
 * Runs `program` in a fiber of its own, on a Clock that tells each wait as it starts, and moves `TestClock` by each wait, so the
 * fiber wakes exactly when its wait ends, until the program ends. A wait is told only once the program has reached it, so a reply
 * read from a Promise (the stand-in's) is read at the time it was sent. `moved` runs before each move, with its length.
 */
const drive = <A, E>(
  program: Effect.Effect<A, E>,
  moved: (millis: number) => Effect.Effect<void> = () => Effect.void,
  wallOffset?: WallOffset,
): Effect.Effect<Driven<A, E>> =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const asleep = yield* Queue.unbounded<number>();

    const wall = (sampled = false) => {
      const now = clock.currentTimeMillisUnsafe();

      return now + (wallOffset?.(now, sampled) ?? 0);
    };
    const wallNanos = () => BigInt(wall()) * 1_000_000n;
    const telling: Clock.Clock = {
      ...clock,
      ...(wallOffset === undefined
        ? {}
        : {
            currentTimeMillis: Effect.sync(() => wall(true)),
            currentTimeMillisUnsafe: () => wall(),
            currentTimeNanos: Effect.sync(wallNanos),
            currentTimeNanosUnsafe: wallNanos,
          }),
      sleep: (duration) =>
        Queue.offer(asleep, Duration.toMillis(duration)).pipe(
          Effect.andThen(clock.sleep(duration)),
        ),
    };

    const fiber = yield* Effect.forkChild(
      program.pipe(Effect.provideService(Clock.Clock, telling)),
    );
    const slept: Array<number> = [];

    for (;;) {
      const next = yield* Effect.raceFirst(
        Queue.take(asleep).pipe(Effect.asSome),
        Fiber.await(fiber).pipe(Effect.as(Option.none())),
      );

      if (Option.isNone(next)) {
        break;
      }

      slept.push(next.value);

      if (slept.length > MOST_WAITS) {
        yield* Fiber.interrupt(fiber);

        return { exit: Exit.die(`still waiting after ${MOST_WAITS} waits`), slept };
      }

      // Anything else that keeps time (auth-app's `Date`, in a law that fakes it) moves first, while the program sleeps.
      yield* moved(next.value);
      yield* TestClock.adjust(next.value);
    }

    return { exit: yield* Fiber.await(fiber), slept };
  }).pipe(bounded);

/** What one waited run did: how it ended, its waits, when each request was sent (ms on the Clock) and what it was, and its spans. */
interface Waited<A, E> extends Driven<A, E> {
  readonly sent: ReadonlyArray<{ readonly at: number; readonly request: unknown }>;
  readonly spans: ReadonlyArray<Tracer.Span>;
}

/** The stand-in's answer to request `index` of a script: the step's reply, or `fetch`'s rejection. Past the script, a rejection. */
export const stepAnswer = (steps: ReadonlyArray<Step>) => (_seen: Seen, index: number) => {
  const step = steps[index];

  return step === undefined || step === "fails"
    ? Promise.reject(
        new TypeError(step === undefined ? "the script has no step here" : "fetch failed"),
      )
    : reply(step.body === "" ? null : step.body, step.status, step.headers);
};

/** A fake answer for `route` that gives the script's replies in order; past the script, or at a failed exchange, it dies. */
export const stepped = (route: GitHub.RouteName, steps: ReadonlyArray<Step>): GitHubTest.Answer => {
  let index = 0;

  return {
    route,
    reply: () => {
      const step = steps[index];
      index += 1;

      if (step === undefined || step === "fails") {
        throw new Error("the fake cannot give this step");
      }

      return { status: step.status, headers: step.headers, body: step.body };
    },
  };
};

/** Runs `program` over the live Layer on the stand-in `fetch`, driven, with when each request was sent and what the stand-in saw. */
export const waitedLive = <A, E>(
  program: Effect.Effect<A, E, GitHub.GitHub>,
  options: Options,
  script: Script,
  moved?: (millis: number) => Effect.Effect<void>,
  wallOffset?: WallOffset,
): Effect.Effect<Waited<A, E | GitHub.GitHubError | GitHub.RateLimited>> =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const { tracer, spans } = yield* recording;
    const stand = standIn(script);
    const times: Array<number> = [];

    const fetch: typeof globalThis.fetch = (input, init) => {
      times.push(clock.currentTimeMillisUnsafe());

      return stand.fetch(input, init);
    };

    const run = yield* drive(
      program.pipe(
        Effect.provide(liveLayer(options)),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.withTracer(tracer),
      ),
      moved,
      wallOffset,
    );

    return {
      ...run,
      sent: stand.seen.map((request, index) => ({ at: times[index] ?? -1, request })),
      spans,
    };
  });

/** Runs `program` over a `GitHub` Layer of the law's own, driven, with every span it made. The Layer records its own sends. */
export const waitedService = <A, E>(
  program: Effect.Effect<A, E, GitHub.GitHub>,
  service: Layer.Layer<GitHub.GitHub>,
): Effect.Effect<Driven<A, E> & { readonly spans: ReadonlyArray<Tracer.Span> }> =>
  Effect.gen(function* () {
    const { tracer, spans } = yield* recording;
    const run = yield* drive(program.pipe(Effect.provide(service), Effect.withTracer(tracer)));

    return { ...run, spans };
  });

/** Runs `program` over the fake of these answers, driven, with when each request was asked and what it was. */
export const waitedFake = <A, E>(
  program: Effect.Effect<A, E, GitHub.GitHub>,
  answers: ReadonlyArray<GitHubTest.Answer>,
  longestWait: Duration.Input | undefined,
  wallOffset?: WallOffset,
): Effect.Effect<Waited<A, E | GitHub.GitHubError | GitHub.RateLimited>> =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    const { tracer, spans } = yield* recording;
    const sent: Array<{ readonly at: number; readonly request: unknown }> = [];

    const recorded = answers.map((each): GitHubTest.Answer => ({
      route: each.route,
      reply: (request) => {
        sent.push({ at: clock.currentTimeMillisUnsafe(), request });

        return each.reply(request);
      },
    }));

    // The setting's default when no longest wait is given: the fake is built as a caller builds it.
    const layer =
      longestWait === undefined
        ? GitHubTest.layer(recorded)
        : GitHubTest.layer(recorded, { longestWait });

    const run = yield* drive(
      program.pipe(Effect.provide(layer), Effect.withTracer(tracer)),
      undefined,
      wallOffset,
    );

    return { ...run, sent, spans };
  });
