// Who a service sends as: a plain token, the App, or one installation of it, over a wire that carries only a token or
// nobody. `@octokit/auth-app` signs the App's JWT and asks, keeps and renews the installation token; the one request it
// makes goes through this same service, so it gets the client's headers, redirect rules, spans and test fake. Not
// exported from the package: the live Layer and the laws use it.
import { createAppAuth } from "@octokit/auth-app";
import { type Cause, type Duration, Effect, Exit, Predicate, Redacted, Schema } from "effect";
import * as GitHub from "../GitHub.ts";
import * as Login from "../Login.ts";

/** What a login-aware service hands the wire: a request sent with a token, or with nobody. */
export type Sent = Omit<GitHub.Request, "auth"> & {
  readonly auth: Extract<GitHub.Auth, { readonly _tag: "Token" | "None" }>;
};

/** The service under the login: it sends what it is handed, and knows no login. */
export interface Wire {
  readonly send: (request: Sent) => Effect.Effect<GitHub.Reply, GitHub.GitHubError | GitHub.RateLimited>;
  readonly poll: Duration.Duration;
}

/** What logging in may fail with: nothing for a plain token, which is not checked; a failed check for an App or an installation. */
export type Failure<L extends Login.Login> = L extends Login.Token ? never : GitHub.GitHubError | GitHub.RateLimited;

/** The token route, declared once and sent as the App. */
const AccessToken = GitHub.route("POST /app/installations/{installation_id}/access_tokens", {
  auth: "app",
  payload: Schema.Struct({
    repositories: Schema.optionalKey(Schema.Array(Schema.String)),
    permissions: Schema.optionalKey(Login.Permissions),
  }),
  success: Schema.Struct({
    token: Schema.String,
    expires_at: Schema.String,
    permissions: Schema.optionalKey(Login.Permissions),
    repository_selection: Schema.optionalKey(Schema.Literals(["all", "selected"])),
    repositories: Schema.optionalKey(Schema.Array(Schema.Struct({ id: Schema.Int, name: Schema.String }))),
    single_file: Schema.optionalKey(Schema.String),
  }),
});

/** The App itself: the check of an App login. */
const AppItself = GitHub.route("GET /app", { auth: "app" });

/** What auth-app hands its `request` for the token route: the id, and the narrowing it was asked for. */
const Asked = Schema.Struct({
  installation_id: Schema.Int,
  repositories: Schema.optionalKey(Schema.Array(Schema.String)),
  permissions: Schema.optionalKey(Login.Permissions),
});

/** How the token route failed, carried through auth-app's Promise and read back on the other side. */
class Refused {
  readonly cause: Cause.Cause<GitHub.GitHubError | GitHub.RateLimited>;

  constructor(cause: Cause.Cause<GitHub.GitHubError | GitHub.RateLimited>) {
    this.cause = cause;
  }
}

/** auth-app's own text for a key it could not sign with: an Error's message, which names the format and holds no key. */
const keyRefused = (thrown: unknown): GitHub.KeyRefused =>
  new GitHub.KeyRefused({
    message:
      Predicate.hasProperty(thrown, "message") && Predicate.isString(thrown.message)
        ? thrown.message
        : "the key could not sign",
  });

/** A failure of what the login asked, as the call it was asked for fails: `RateLimited` as it is, any other as `LoginFailed`. */
const asLoginFailure =
  (login: "app" | "installation", operation: string) =>
  (error: GitHub.GitHubError | GitHub.RateLimited | GitHub.KeyRefused): GitHub.GitHubError | GitHub.RateLimited => {
    if (Predicate.isTagged(error, "RateLimited")) {
      return error;
    }

    if (Predicate.isTagged(error, "KeyRefused")) {
      return new GitHub.GitHubError({ operation, reason: new GitHub.LoginFailed({ login, cause: error }) });
    }

    const reason = error.reason;

    return new GitHub.GitHubError({
      operation,
      reason: Predicate.isTagged(reason, "LoginFailed")
        ? reason
        : new GitHub.LoginFailed({
            login,
            // The failure under an Undecodable answer holds the answer, and so the token: only its message is kept.
            cause: Predicate.isTagged(reason, "Undecodable")
              ? new GitHub.Undecodable({ side: reason.side, message: reason.message })
              : reason,
          }),
    });
  };

/** Runs an auth-app ask, and reads its failure back: the token route's own failure, or a key it could not sign with. */
const asking = <A>(
  login: "app" | "installation",
  operation: string,
  ask: () => Promise<A>,
): Effect.Effect<A, GitHub.GitHubError | GitHub.RateLimited> =>
  // An edge: auth-app answers only with a Promise.
  Effect.tryPromise({ try: ask, catch: (thrown) => (thrown instanceof Refused ? thrown : keyRefused(thrown)) }).pipe(
    Effect.catch((error): Effect.Effect<never, GitHub.GitHubError | GitHub.RateLimited | GitHub.KeyRefused> =>
      error instanceof Refused ? Effect.failCause(error.cause) : Effect.fail(error),
    ),
    Effect.mapError(asLoginFailure(login, operation)),
  );

const bearer = (token: string) => GitHub.Auth.Token({ token: Redacted.make(token) });

/** A plain token: each `login` route goes with it, and an `auth: "app"` route is a mistake in the code. */
const withToken = (login: Login.Token, wire: Wire): GitHub.GitHub["Service"] => ({
  poll: wire.poll,
  send: (request) =>
    GitHub.Auth.$match(request.auth, {
      Login: () => wire.send({ ...request, auth: GitHub.Auth.Token({ token: login.token }) }),
      App: () => Effect.die(`${request.route} is declared auth: "app", and a plain token cannot sign as the App`),
      Token: (auth) => wire.send({ ...request, auth }),
      None: (auth) => wire.send({ ...request, auth }),
    }),
});

/** The App, or one installation of it: auth-app is made once here, and the login is checked before the service is given. */
const withApp = Effect.fnUntraced(function* (login: Login.App | Login.Installation, wire: Wire) {
  const kind = login._tag === "App" ? "app" : "installation";
  const check = login._tag === "App" ? AppItself.route : AccessToken.route;
  const context = yield* Effect.context<never>();

  // auth-app's one request, the token route, sent by this same service as the App. It runs in the context the login was
  // made in, since auth-app passes none through, and its failure rejects auth-app's Promise so that nothing is cached.
  const request = (_route: string, payload: unknown) =>
    // An edge: auth-app's `request` must answer with a Promise, so the token route is run into one here.
    Effect.runPromiseExitWith(context)(
      Schema.decodeUnknownEffect(Asked)(payload).pipe(
        Effect.orDie,
        Effect.flatMap(({ installation_id, ...narrowed }) =>
          GitHub.call(AccessToken, { params: { installation_id }, payload: narrowed }),
        ),
        Effect.provideService(GitHub.GitHub, service),
      ),
    ).then((exit) => {
      if (Exit.isFailure(exit)) {
        throw new Refused(exit.cause);
      }

      return { data: exit.value };
    });

  const auth = yield* Effect.try({
    try: () =>
      createAppAuth({
        appId: login.appId,
        privateKey: Redacted.value(login.key),
        ...(login._tag === "Installation" ? { installationId: login.installationId } : {}),
        // SAFETY: auth-app 8.3.1 calls its `request` only as `request(route, payload)` for the token route, and reads only
        // `data` of its answer (`get-installation-authentication.js`); `request` does that, and nothing else of Octokit's
        // request interface is reached.
        request: request as NonNullable<Parameters<typeof createAppAuth>[0]["request"]>,
      }),
    catch: (thrown) => asLoginFailure(kind, check)(keyRefused(thrown)),
  });

  const jwt = (operation: string) =>
    asking(kind, operation, () => auth({ type: "app" })).pipe(Effect.map((app) => bearer(app.token)));

  const installationToken = (installation: Login.Installation, operation: string) =>
    asking(kind, operation, () =>
      auth({
        type: "installation",
        installationId: installation.installationId,
        ...(installation.repositories === undefined ? {} : { repositoryNames: [...installation.repositories] }),
        ...(installation.permissions === undefined ? {} : { permissions: { ...installation.permissions } }),
      }),
    ).pipe(Effect.map((given) => bearer(given.token)));

  const service: GitHub.GitHub["Service"] = {
    poll: wire.poll,
    send: (request) =>
      GitHub.Auth.$match(request.auth, {
        Login: () => (login._tag === "App" ? jwt(request.route) : installationToken(login, request.route)),
        App: () => jwt(request.route),
        Token: (auth) => Effect.succeed(auth),
        None: (auth) => Effect.succeed(auth),
      }).pipe(Effect.flatMap((auth) => wire.send({ ...request, auth }))),
  };

  // The check, before the service is given: GET /app for the App, the token route for an installation.
  if (login._tag === "App") {
    yield* GitHub.call(AppItself, {}).pipe(
      Effect.provideService(GitHub.GitHub, service),
      Effect.mapError(asLoginFailure(kind, check)),
    );
  } else {
    yield* installationToken(login, check);
  }

  return service;
});

const loggedIn = (login: Login.Login, wire: Wire) =>
  login._tag === "Token" ? Effect.succeed(withToken(login, wire)) : withApp(login, wire);

/**
 * The service of a login, over a wire that carries only a token or nobody. A plain token is not checked. An App or an
 * installation is checked first (GET /app, or one token ask), so logging in fails when the login does.
 */
// SAFETY: a Token login is `Effect.succeed`, which fails with nothing; only an App or an installation reaches `withApp`.
export const logIn = loggedIn as <L extends Login.Login>(
  login: L,
  wire: Wire,
) => Effect.Effect<GitHub.GitHub["Service"], Failure<L>>;
