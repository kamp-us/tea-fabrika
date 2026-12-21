/**
 * The live `GitHub` service: it sends each request to GitHub over Effect's `HttpClient`.
 *
 * **Details**
 *
 * A plain token or an `Injected` login is not checked when the Layer is built; an App or an installation login is (`GET /app`,
 * or one token ask), so the Layer fails when the login does. Under `Injected` a request goes with no `Authorization` header, and
 * the app's HTTP client adds the credential. The token is checked when a request is sent, and a request that is turned back
 * (a token a header cannot carry) sends nothing. No client span is made, so no span holds a path or a query, and no trace header
 * goes to GitHub. `fetch` follows no redirect itself: the client follows each by hand, and drops the token, `proxy-authorization`
 * and `cookie` for good once a hop leaves the address's origin, so a token never reaches another host. The token is in no URL, no
 * span, no log line and no error. The client waits out a rate limit using {@link GitHub.RateLimited}'s `wait` contract and
 * resends through the login only within `github.longest-wait`. The device flow's two requests go to `github.web-url`, with no
 * login's token, follow no redirect, and wait out a rate limit the same way. A query list goes out as its
 * key with `[]` after it, once per item (`exclude[]=a&exclude[]=b`), as GitHub's description writes it; an empty list sends nothing.
 */
import { Duration, Effect, Layer, Predicate, Schema } from "effect";
import {
  FetchHttpClient,
  type HttpClientError,
  HttpClient,
  HttpClientRequest,
  UrlParams,
} from "effect/http";

import * as GitHub from "./GitHub.ts";
import * as device from "./internal/device.ts";
import * as limit from "./internal/limit.ts";
import { type Failure, logIn, type Sent } from "./internal/login.ts";
import * as wire from "./internal/wire.ts";
import type * as Login from "./Login.ts";
import type * as Settings from "./Settings.ts";

// A header cannot carry every text, and Node's `fetch` puts the bad value, the token, in its own error message: so the token is
// checked against RFC 6750's `token68` (letters, digits and - . _ ~ + /, then = padding; not empty) before `fetch` sees it.
const FitsHeader = Schema.is(
  Schema.Redacted(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9._~+/-]+=*$/u))),
);

const USER_AGENT = "kalfa-github";

const JSON_UTF8 = "application/json; charset=utf-8";

// The same for every exchange: no client span (it holds the path and the query, and writes trace headers GitHub should not
// get), and `fetch` hands back each redirect, since the client follows it by hand.
const exchange = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  effect.pipe(
    Effect.provideService(HttpClient.TracerDisabledWhen, () => true),
    Effect.provideService(FetchHttpClient.RequestInit, { redirect: "manual" }),
  );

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
 * which holds the request's headers. A 3xx past `github.redirects` comes back as the reply. A Layer of a plain token or of
 * `Injected` fails with nothing; a Layer of an App or an installation fails with `GitHubError`, whose reason is `LoginFailed`, when the key or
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
      const http = yield* HttpClient.HttpClient;
      const direct = http.pipe(
        HttpClient.mapRequest(HttpClientRequest.prependUrl(options.settings.apiUrl)),
      );
      const client = direct.pipe(HttpClient.followRedirects(options.settings.redirects));

      const address = URL.parse(options.settings.apiUrl);
      const graphqlUrl =
        address === null
          ? undefined
          : `${address.origin}${address.pathname.replace(/\/+$/u, "").replace(/\/api\/v3$/u, "/api")}/graphql`;

      const longest = Schema.decodeSync(Schema.DurationFromString)(options.settings.longestWait);

      const send = Effect.fnUntraced(function* (request: Sent | Sent<GitHub.GraphQLRequest>) {
        const rest = "route" in request;
        const operation = rest ? request.route : request.name;
        const undecodable = (message: string) =>
          new GitHub.GitHubError({
            operation,
            reason: new GitHub.Undecodable({ side: "input", message }),
          });

        const token = request.auth._tag === "Token" ? request.auth.token : undefined;

        if (token !== undefined && !FitsHeader(token)) {
          return yield* undecodable(
            "the token is not RFC 6750 token68 text, so no header can carry it",
          );
        }

        const base = rest
          ? HttpClientRequest.make(request.method)(request.path, {
              urlParams: UrlParams.make(wire.queryPairs(request.query)),
              headers: {
                accept: request.accept ?? "application/vnd.github+json",
                "x-github-api-version": GitHub.apiVersion,
                "user-agent": USER_AGENT,
              },
            })
          : graphqlUrl === undefined
            ? undefined
            : HttpClientRequest.post(graphqlUrl, {
                headers: { accept: "application/json", "user-agent": USER_AGENT },
              });
        if (base === undefined) return yield* undecodable("the GraphQL API address is not a URL");
        const built = base.pipe(
          token === undefined ? (self) => self : HttpClientRequest.bearerToken(token),
          request.body === undefined
            ? (self) => self
            : HttpClientRequest.bodyText(JSON.stringify(request.body), JSON_UTF8),
        );

        // What the exchange failed with: the error under the client's own, which holds the request and so its headers.
        const unavailable = (error: HttpClientError.HttpClientError) => {
          // A request that could not be built never left; any other failure may have been carried out.
          const left =
            !Predicate.isTagged(error.reason, "EncodeError") &&
            !Predicate.isTagged(error.reason, "InvalidUrlError");
          return new GitHub.GitHubError({
            operation,
            reason: new GitHub.Unavailable({
              mayHaveApplied: rest
                ? wire.mayHaveApplied(request.method, left)
                : left && request.kind === "mutation",
              cause: error.reason.cause ?? error.reason._tag,
            }),
          });
        };

        // Do not forward a GraphQL POST's body to a redirect, even with its auth stripped.
        const transport = !rest ? http : request.singleAttempt ? direct : client;
        const response = yield* exchange(transport.execute(built)).pipe(
          Effect.mapError(unavailable),
        );
        const body = yield* response.text.pipe(Effect.mapError(unavailable));

        return yield* limit.pass(operation, {
          status: response.status,
          headers: response.headers,
          body,
        });
      });

      // The device flow's two requests go to the web host, beside the login and never through it, so no login's token is
      // added. They go on a transport that follows no redirect: a device code is never sent on to another host.
      const web = http.pipe(
        HttpClient.mapRequest(HttpClientRequest.prependUrl(options.settings.webUrl)),
      );

      const sendDevice = Effect.fnUntraced(function* (request: GitHub.DeviceFlowRequest) {
        const operation = device.routeOf(request);
        const built = HttpClientRequest.post(device.pathOf(request), {
          headers: { accept: "application/json", "user-agent": USER_AGENT },
        }).pipe(HttpClientRequest.bodyText(JSON.stringify(device.bodyOf(request)), JSON_UTF8));

        // As for `send`: the error under the client's own, and a POST that left may have been carried out.
        const unavailable = (error: HttpClientError.HttpClientError) =>
          new GitHub.GitHubError({
            operation,
            reason: new GitHub.Unavailable({
              mayHaveApplied: wire.mayHaveApplied(
                "POST",
                !Predicate.isTagged(error.reason, "EncodeError") &&
                  !Predicate.isTagged(error.reason, "InvalidUrlError"),
              ),
              cause: error.reason.cause ?? error.reason._tag,
            }),
          });

        const response = yield* exchange(web.execute(built)).pipe(Effect.mapError(unavailable));
        const body = yield* response.text.pipe(Effect.mapError(unavailable));

        return yield* limit.pass(operation, {
          status: response.status,
          headers: response.headers,
          body,
        });
      });

      const service = yield* logIn(options.login, {
        send,
        sendGraphQL: send,
        poll: Schema.decodeSync(Schema.DurationFromString)(options.settings.pollInterval),
      });

      // The wait is above the login, so each resend runs the login's send again: a token that expired while it waited is
      // asked for again, and a limited token ask is waited out here, once, in the call's own span. The login's own check at
      // build is below it, so it fails at once.
      const { sendGraphQL } = service;
      return {
        ...service,
        sendDeviceFlow: (request) =>
          limit.sending(sendDevice(request), longest, device.deadlineOf(request)),
        send: (request) =>
          limit.sending(service.send(request), request.singleAttempt ? Duration.zero : longest),
        ...(sendGraphQL === undefined
          ? {}
          : {
              sendGraphQL: (request: GitHub.GraphQLRequest) =>
                limit.sending(sendGraphQL(request), longest),
            }),
      };
    }),
  );
