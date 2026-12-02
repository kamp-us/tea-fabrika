import { Duration, Effect, type Exit, Layer, Logger, Redacted, References, Tracer } from "effect";
import { FetchHttpClient, type HttpClient } from "effect/http";
import { TestClock } from "effect/testing";
import { untyped } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { liveSettings } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import type * as Settings from "./Settings.ts";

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
export const standIn = (script: Script) => {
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

export const validators = (seen: ReadonlyArray<Seen>) => seen.map((each) => each.headers["if-none-match"]);

// ---- running a program over the live Layer

/** What one run did: how it ended, what the stand-in `fetch` saw, every span it made and every log line it wrote. */
export interface Run<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly seen: ReadonlyArray<Seen>;
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
}

/**
 * What a run over the live Layer takes: the login's token (or, in `as`, an App or installation login in its place), the
 * address, and how many redirects one call follows.
 */
export interface Options {
  readonly login: string;
  readonly settings?: Settings.Values;
  readonly client?: Layer.Layer<HttpClient.HttpClient>;
  readonly as?: GitHub.Login.App | GitHub.Login.Installation;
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

export const resetBoundedRun = () => {
  hung = false;
};

/** Runs `effect`, or dies saying it ran on past `HUNG` of real time, so a law fails with a message where it would hang. */
export const bounded = <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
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

/** The live Layer over the real `FetchHttpClient.layer`, for a login's token and the settings. */
export const liveLayer = (options: Options) =>
  GitHubLive.layer({
    login: options.as ?? new GitHub.Login.Token({ token: Redacted.make(options.login) }),
    settings:
      options.settings ??
      (options.unchecked === undefined
        ? liveSettings(options)
        : { ...liveSettings(options), apiUrl: untyped(options.unchecked) }),
  }).pipe(Layer.provide(options.client ?? FetchHttpClient.layer));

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

export const API_VERSION = "2022-11-28";

/** A path as `call` writes it: a filled `{owner}` and `{repo}`, each percent-encoded. */
export const repoPath = (owner: string, repo: string): string =>
  `/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
