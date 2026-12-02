/**
 * The live `GitHub` service: it sends each request to GitHub over Effect's `HttpClient`.
 *
 * **Details**
 *
 * A plain token is not checked when the Layer is built; an App or an installation login is (`GET /app`, or one token ask),
 * so the Layer fails when the login does. The token is checked when a request is sent, and a request that is turned back
 * (a token a header cannot carry) sends nothing. No client span is made, so no span holds a path or a query, and no trace header
 * goes to GitHub. `fetch` follows no redirect itself: the client follows each by hand, and drops the token, `proxy-authorization`
 * and `cookie` for good once a hop leaves the address's origin, so a token never reaches another host. The token is in no URL, no
 * span, no log line and no error. The client waits out a rate limit using {@link GitHub.RateLimited}'s `wait` contract and
 * resends through the login only within `github.longest-wait`. A query list goes out as its
 * key with `[]` after it, once per item (`exclude[]=a&exclude[]=b`), as GitHub's description writes it; an empty list sends nothing.
 */
import { Context, Effect, Equal, Layer, Option, Predicate, type Redacted, Result, Schema } from "effect";
import {
  FetchHttpClient,
  HttpClientError,
  HttpClient,
  HttpClientRequest,
  type HttpClientResponse,
  Url,
  UrlParams,
} from "effect/http";
import * as GitHub from "./GitHub.ts";
import * as limit from "./internal/limit.ts";
import { type Failure, logIn, type Sent } from "./internal/login.ts";
import * as remembered from "./internal/remembered.ts";
import * as wire from "./internal/wire.ts";
import type * as Login from "./Login.ts";
import type * as Settings from "./Settings.ts";

// A header cannot carry every text, and Node's `fetch` puts the bad value, the token, in its own error message: so the token is
// checked against RFC 6750's `token68` (letters, digits and - . _ ~ + /, then = padding; not empty) before `fetch` sees it.
const FitsHeader = Schema.is(Schema.Redacted(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._~+/-]+=*$/u))));

const USER_AGENT = "kalfa-github";

const JSON_UTF8 = "application/json; charset=utf-8";

// The same for every exchange: no client span (it holds the path and the query, and writes trace headers GitHub should not
// get), and `fetch` hands back each redirect, since the client follows it by hand.
const exchange = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  );

const selectionFor = (
  request: HttpClientRequest.HttpClientRequest,
  bearer: Redacted.Redacted<string> | undefined,
): remembered.Selection | undefined => {
  if (request.method !== "GET" || request.headers.range !== undefined) return undefined;

  // These Vary fields are covered only while the agent is fixed and Host comes from the URL.
  if (request.headers["user-agent"] !== USER_AGENT || request.headers.host !== undefined) return undefined;

  const target = Url.make(request.url, request.urlParams, Option.getOrUndefined(request.hash));
  const { accept, "x-github-api-version": apiVersion } = request.headers;
  if (Result.isFailure(target) || accept === undefined || apiVersion === undefined) return undefined;

  target.success.hash = "";
  return [target.success.href, accept, apiVersion, bearer];
};

// A 304 can carry Location as metadata, not as a redirect to follow.
const stopOn304 = (response: HttpClientResponse.HttpClientResponse) =>
  response.status === 304 && response.headers.location ? Effect.fail(response) : Effect.succeed(response);

/**
 * The live `GitHub` service, for a login and the app's settings.
 *
 * **When to use**
 *
 * Use to let `call` reach the real GitHub, with the HTTP client the app provides, such as `FetchHttpClient.layer`.
 *
 * **Details**
 *
 * A request that got no answer fails as `Unavailable`, whose cause is what `fetch` raised and never the HTTP client's error,
 * which holds the request's headers. A 3xx past `github.redirects` comes back as the reply. A Layer of a plain token fails
 * with nothing; a Layer of an App or an installation fails with `GitHubError`, whose reason is `LoginFailed`, when the key or
 * the App id is refused, and with `RateLimited` at once when GitHub says to wait: the check at build does not wait. For a
 * rate limit during a call, including an installation's token ask, the client spends the reply's `wait` or uses the
 * best-effort fallback described by {@link GitHub.RateLimited}. It resends with the login's current token if the delay
 * fits the budget remaining under `github.longest-wait`. Otherwise it returns the last `RateLimited` without sleeping.
 *
 * @category layers
 */
export const layer = <L extends Login.Login>(options: {
  readonly login: L;
  readonly settings: Settings.Values;
}): Layer.Layer<GitHub.GitHub, Failure<L>, HttpClient.HttpClient> =>
  Layer.effect(
    GitHub.GitHub,
    Effect.gen(function* () {
      const supplied = yield* HttpClient.HttpClient;
      // A supplied wrapper can rewrite the request in postprocess. Only the exact stock client already built in this
      // Layer graph proves that no such middleware runs before Fetch. Reading the memo map does not build another client.
      const memoMap = yield* Effect.serviceOption(Layer.CurrentMemoMap);
      const stock = Option.isSome(memoMap) ? memoMap.value.get(FetchHttpClient.layer, yield* Effect.scope) : undefined;
      const answers =
        stock !== undefined && Context.get(yield* stock, HttpClient.HttpClient) === supplied
          ? remembered.make(options.settings.rememberedAnswers)
          : undefined;
      const client = supplied.pipe(HttpClient.mapRequest(HttpClientRequest.prependUrl(options.settings.apiUrl)));
      const longest = Schema.decodeSync(Schema.DurationFromString)(options.settings.longestWait);

      const send = Effect.fnUntraced(function* (request: Sent) {
        const undecodable = (message: string) =>
          new GitHub.GitHubError({
            operation: request.route,
            reason: new GitHub.Undecodable({ side: "input", message }),
          });

        const token = request.auth._tag === "Token" ? request.auth.token : undefined;

        if (token !== undefined && !FitsHeader(token)) {
          return yield* undecodable("the token is not RFC 6750 token68 text, so no header can carry it");
        }

        const built = HttpClientRequest.make(request.method)(request.path, {
          urlParams: UrlParams.make(wire.queryPairs(request.query)),
          headers: {
            accept: request.accept ?? "application/vnd.github+json",
            "x-github-api-version": GitHub.apiVersion,
            "user-agent": USER_AGENT,
          },
        }).pipe(
          token === undefined ? (self) => self : HttpClientRequest.bearerToken(token),
          request.body === undefined
            ? (self) => self
            : HttpClientRequest.bodyText(JSON.stringify(request.body), JSON_UTF8),
        );

        // What the exchange failed with: the error under the client's own, which holds the request and so its headers.
        const unavailable = (error: HttpClientError.HttpClientError) =>
          new GitHub.GitHubError({
            operation: request.route,
            reason: new GitHub.Unavailable({
              // A request that could not be built never left; any other failure may have been carried out.
              mayHaveApplied: wire.mayHaveApplied(
                request.method,
                !Predicate.isTagged(error.reason, "EncodeError") &&
                  !Predicate.isTagged(error.reason, "InvalidUrlError"),
              ),
              cause: error.reason.cause ?? error.reason._tag,
            }),
          });

        // The selection can only use the redacted bearer supplied by login, not a middleware replacement.
        const select = (outgoing: HttpClientRequest.HttpClientRequest) =>
          request.method === "GET" && outgoing.headers.authorization === built.headers.authorization
            ? selectionFor(outgoing, token)
            : undefined;

        let firstHop = true;
        let pairing:
          | { selection: remembered.Selection; sent: ReturnType<NonNullable<typeof answers>["validator"]> }
          | undefined;

        // Resolve each redirect hop before handing it to a supplied client that can retry the same request effect.
        const redirecting = HttpClient.makeWith(
          (hop: ReturnType<typeof client.preprocess>) =>
            Effect.flatMap(hop, (outgoing) => {
              const selection = firstHop && answers !== undefined ? select(outgoing) : undefined;
              firstHop = false;
              const sent = selection === undefined ? undefined : answers?.validator(selection);
              pairing = selection === undefined ? undefined : { selection, sent };
              const prepared =
                sent === undefined
                  ? HttpClientRequest.removeHeader(outgoing, "if-none-match")
                  : HttpClientRequest.setHeader(outgoing, "if-none-match", sent.etag);
              return client.postprocess(Effect.succeed(prepared)).pipe(Effect.flatMap(stopOn304));
            }),
          client.preprocess,
        ).pipe(HttpClient.followRedirects(options.settings.redirects));
        const response = yield* exchange(redirecting.execute(built)).pipe(
          Effect.catch((error) =>
            HttpClientError.isHttpClientError(error) ? Effect.fail(unavailable(error)) : Effect.succeed(error),
          ),
        );
        const body = response.status === 304 ? "" : yield* response.text.pipe(Effect.mapError(unavailable));
        const reply = { status: response.status, headers: response.headers, body };

        // Check the response's own request as well before replay or storage.
        const proposed = pairing;
        const answer =
          answers !== undefined &&
          proposed !== undefined &&
          response.request.headers["if-none-match"] === proposed.sent?.etag &&
          Equal.equals(select(response.request), proposed.selection)
            ? answers.read(proposed.selection, proposed.sent, reply)
            : reply;
        return yield* limit.pass(request.route, answer);
      });

      const service = yield* logIn(options.login, {
        send,
        poll: Schema.decodeSync(Schema.DurationFromString)(options.settings.pollInterval),
      });

      // The wait is above the login, so each resend runs the login's send again: a token that expired while it waited is
      // asked for again, and a limited token ask is waited out here, once, in the call's own span. The login's own check at
      // build is below it, so it fails at once.
      return { ...service, send: (request) => limit.sending(service.send(request), longest) };
    }),
  );
