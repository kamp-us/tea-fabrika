/**
 * The live `GitHub` service: it sends each request to GitHub over Effect's `HttpClient`.
 *
 * **Details**
 *
 * A plain token is not checked when the Layer is built; an App login is, with one `GET /app`. The token is checked when a request is
 * sent, and a request that is turned back
 * (a token a header cannot carry) sends nothing. No client span is made, so no span holds a path or a query, and no trace header
 * goes to GitHub. `fetch` follows no redirect itself: the client follows each by hand, and drops the token, `proxy-authorization`
 * and `cookie` for good once a hop leaves the address's origin, so a token never reaches another host. The token is in no URL, no
 * span, no log line and no error.
 */
import { Context, Effect, Exit, Layer, Option, Predicate, type Redacted, Schema, Tracer } from "effect";
import { FetchHttpClient, type HttpClientError, HttpClient, HttpClientRequest, UrlParams } from "effect/http";
import * as GitHub from "./GitHub.ts";
import * as wire from "./internal/wire.ts";
import * as Login from "./Login.ts";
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

/** How long an App token is sent: it is valid for 9 minutes past its `iat`, so it is made again with a minute to spare. */
const APP_TOKEN_LIFE = "8 minutes";

/** The start check of an App login: GitHub answers it only for a JWT the App's key signed. A 2xx is the check, so nothing is read. */
const StartCheck = GitHub.route("GET /app", { auth: "app" });

/** A failure of the App login, for the route that needed the App token. */
const loginFailed = (operation: string, cause: unknown) =>
  new GitHub.GitHubError({ operation, reason: new GitHub.LoginFailed({ login: "app", cause }) });

// The live Layer for any login, its types loose: `layer` below gives each login its own.
const build = (options: {
  readonly login: Login.Login;
  readonly settings: Settings.Values;
}): Layer.Layer<GitHub.GitHub, GitHub.GitHubError, unknown> =>
  Layer.effect(
    GitHub.GitHub,
    Effect.gen(function* () {
      const { login } = options;

      const client = (yield* HttpClient.HttpClient).pipe(
        HttpClient.mapRequest(HttpClientRequest.prependUrl(options.settings.apiUrl)),
        HttpClient.followRedirects(options.settings.redirects),
      );

      // For an App login: one App token, shared by every call. The key's needs are taken from the Layer's build, since a call is
      // sent where they are not. A token is kept 8 minutes; a failure is kept for nothing, so the next call signs again. Calls at the
      // same moment wait on one sign. The build's own parent span is left out, so each sign is a child of the call that needed it.
      const context = Context.omit(Tracer.ParentSpan)(yield* Effect.context<unknown>());

      const appToken = Predicate.isTagged(login, "App")
        ? yield* Login.appLogin(login.key, login.appId).pipe(
            Effect.provideContext(context),
            Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? APP_TOKEN_LIFE : 0)),
          )
        : undefined;

      /** The token a request is sent with, none, or why there is none: an App token that could not be made. */
      const tokenFor = (
        request: GitHub.Request,
      ): Effect.Effect<Option.Option<Redacted.Redacted<string>>, GitHub.GitHubError> => {
        const asApp =
          appToken === undefined
            ? Effect.fail(loginFailed(request.route, "the GitHub service holds no App login"))
            : appToken.pipe(
                Effect.asSome,
                Effect.mapError((cause) => loginFailed(request.route, cause)),
              );

        return GitHub.Auth.$match(request.auth, {
          Login: () => (Predicate.isTagged(login, "Token") ? Effect.succeedSome(login.token) : asApp),
          App: () => asApp,
          Token: (given) => Effect.succeedSome(given.token),
          None: () => Effect.succeedNone,
        });
      };

      const send = Effect.fnUntraced(function* (request: GitHub.Request) {
        const undecodable = (message: string) =>
          new GitHub.GitHubError({
            operation: request.route,
            reason: new GitHub.Undecodable({ side: "input", message }),
          });

        const token = Option.getOrUndefined(yield* tokenFor(request));

        if (token !== undefined && !FitsHeader(token)) {
          return yield* undecodable("the token is not RFC 6750 token68 text, so no header can carry it");
        }

        const built = HttpClientRequest.make(request.method)(request.path, {
          urlParams: UrlParams.fromInput(request.query),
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

        const response = yield* exchange(client.execute(built)).pipe(Effect.mapError(unavailable));
        const body = yield* response.text.pipe(Effect.mapError(unavailable));

        return { status: response.status, headers: response.headers, body } satisfies GitHub.Reply;
      });

      const service = { send, poll: Schema.decodeSync(Schema.DurationFromString)(options.settings.pollInterval) };

      // The start check of an App login, through `call` itself, so it has its span and its reading: any failure stops the start. A
      // sign that failed is already the App login's failure, for this route; anything else GitHub or the exchange said is its cause.
      if (Predicate.isTagged(login, "App")) {
        yield* GitHub.call(StartCheck, {}).pipe(
          Effect.provideService(GitHub.GitHub, service),
          Effect.mapError((error) =>
            Predicate.isTagged(error, "GitHubError") && Predicate.isTagged(error.reason, "LoginFailed")
              ? error
              : loginFailed(StartCheck.route, error),
          ),
        );
      }

      return service;
    }),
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
 * which holds the request's headers. A 3xx past `github.redirects` comes back as the reply.
 *
 * A `Login.Token` is sent on every route but a `"none"` one, and nothing is checked at build. A `Login.App` makes one App token with
 * `Login.appLogin` and sends it on `"login"` and `"app"` routes, and none on `"none"` routes; it makes a new one when the token is 8
 * minutes old, and calls at the same moment share one sign. Building the Layer sends `GET /app` with the first App token, and any
 * failure there (a refusal, a 5xx, no answer, or a sign that fails) stops the start as `GitHubError` for `GET /app` with the reason
 * `LoginFailed` for `"app"`. A later sign that fails fails its call the same way, for that call's route, and sends nothing. A route
 * declared `auth: "app"` under a token login fails as `LoginFailed` too: the service holds no App login.
 *
 * @category layers
 */
// SAFETY: `build` reads a login as the loose union it is; `Failure` and `Needs` name what each login makes of it: a token is never
// checked, so its Layer fails with nothing and needs only the HTTP client, and an App login needs Secrets and its key's own needs.
export const layer = build as <L extends Login.Login>(options: {
  readonly login: L;
  readonly settings: Settings.Values;
}) => Layer.Layer<GitHub.GitHub, Login.Failure<L>, HttpClient.HttpClient | Login.Needs<L>>;
