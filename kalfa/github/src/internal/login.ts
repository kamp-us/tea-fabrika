// Who a service sends as: a plain token, no token (the app's HTTP client adds the credential), the App, or one installation of
// it, over a wire that carries only a token or nobody. `@octokit/auth-app` signs the App's JWT and asks, keeps and renews the installation token; the one request it
// makes goes through this same service, so it gets the client's headers, redirect rules, spans and test fake. auth-app's two
// retries from its `hook`, a JWT GitHub refuses for its time and a new token's first 401, are done here, since the client does
// not use the hook. Not exported from the package: the live Layer and the laws use it.
import { createAppAuth } from "@octokit/auth-app";
import {
  type Cause,
  DateTime,
  Duration,
  Effect,
  Exit,
  Option,
  Predicate,
  Redacted,
  Schedule,
  Schema,
} from "effect";

import { AccessToken, Answer, read, RevokeToken } from "../AccessToken.ts";
import * as GitHub from "../GitHub.ts";
import * as Login from "../Login.ts";
import { hasGraphQLErrors } from "./graphql.ts";
import { errorBody } from "./wire.ts";

type Request = GitHub.Request | GitHub.GraphQLRequest;

/** What a login-aware service hands the wire: a request sent with a token, or with nobody. */
export type Sent<R extends Request = GitHub.Request> = Omit<R, "auth"> & {
  readonly auth: Extract<GitHub.Auth, { readonly _tag: "Token" | "None" }>;
};

/** The service under the login: it sends what it is handed, and knows no login. */
export interface Wire {
  readonly send: (request: Sent) => Reply;
  readonly sendGraphQL?: (request: Sent<GitHub.GraphQLRequest>) => Reply;
  readonly poll: Duration.Duration;
}

/**
 * What logging in may fail with: nothing for a plain token or an injected login, which are not checked; a failed check for an
 * App or an installation.
 */
export type Failure<L extends Login.Login> = L extends Login.Token | Login.Injected
  ? never
  : GitHub.GitHubError | GitHub.RateLimited;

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
  (
    error: GitHub.GitHubError | GitHub.RateLimited | GitHub.KeyRefused,
  ): GitHub.GitHubError | GitHub.RateLimited => {
    if (Predicate.isTagged(error, "RateLimited")) {
      return error;
    }

    if (Predicate.isTagged(error, "KeyRefused")) {
      return new GitHub.GitHubError({
        operation,
        reason: new GitHub.LoginFailed({ login, cause: error }),
      });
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
  Effect.tryPromise({
    try: ask,
    catch: (thrown) => (thrown instanceof Refused ? thrown : keyRefused(thrown)),
  }).pipe(
    Effect.catch(
      (error): Effect.Effect<never, GitHub.GitHubError | GitHub.RateLimited | GitHub.KeyRefused> =>
        error instanceof Refused ? Effect.failCause(error.cause) : Effect.fail(error),
    ),
    Effect.mapError(asLoginFailure(login, operation)),
  );

const bearer = (token: string) => GitHub.Auth.Token({ token: Redacted.make(token) });

// ---- auth-app 8.3.1's two retries, from `hook.js`

/** `hook.js` lines 7-15: GitHub's words for a JWT whose time it does not take. A search, as auth-app's `match` is. */
const SKEWED: ReadonlyArray<RegExp> = [
  /'Expiration time' claim \('exp'\) is too far in the future/,
  /'Expiration time' claim \('exp'\) must be a numeric value representing the future time at which the assertion expires/,
  /'Issued at' claim \('iat'\) must be an Integer representing the time that the assertion was issued/,
];

const wholeSeconds = (at: DateTime.DateTime) => Math.floor(DateTime.toEpochMillis(at) / 1000);

/**
 * How many whole seconds GitHub's clock is ahead of ours, when a reply refuses a JWT for its time and its `date` header says
 * GitHub's time (`hook.js` lines 22-35). Any status of 400 or more, as `@octokit/request` throws for.
 */
const skewOf = (reply: GitHub.Reply, now: DateTime.Utc): Option.Option<number> => {
  const said = errorBody(reply.body).message;

  return reply.status >= 400 && said !== undefined && SKEWED.some((text) => text.test(said))
    ? Option.fromUndefinedOr(reply.headers["date"]).pipe(
        Option.flatMap(DateTime.make),
        Option.map((github) => wholeSeconds(github) - wholeSeconds(now)),
      )
    : Option.none();
};

/**
 * `hook.js` lines 70-94, auth-app's "token replication delay": a token less than 5 seconds old may not have reached all of
 * GitHub's servers yet.
 */
const REPLICATION_DELAY = Duration.seconds(5);

/** The waits between tries of a token still replicating: 1 s, then 2 s, then 3 s..., as auth-app's `retries * 1e3`. */
const replicating = Schedule.forever.pipe(
  Schedule.modifyDelay(({ attempt }) => Effect.succeed(Duration.seconds(attempt))),
);

type Reply = Effect.Effect<GitHub.Reply, GitHub.GitHubError | GitHub.RateLimited>;
type Send = (auth: Sent["auth"]) => Reply;
type LoginSend = (operation: string, send: Send, rest: boolean) => Reply;

const sending =
  <R extends Request>(send: (request: Sent<R>) => Reply, asLogin: LoginSend, asApp: LoginSend) =>
  (request: R): Reply => {
    const rest = "route" in request;
    const operation = rest ? request.route : request.name;
    const authorized: Send = (auth) => send({ ...request, auth });

    return GitHub.Auth.$match(request.auth, {
      Login: () => asLogin(operation, authorized, rest),
      App: () => asApp(operation, authorized, rest),
      Token: authorized,
      None: authorized,
    });
  };

const serviceFor = (
  wire: Wire,
  asLogin: LoginSend,
  asApp: LoginSend,
): GitHub.GitHub["Service"] => ({
  poll: wire.poll,
  send: sending(wire.send, asLogin, asApp),
  ...(wire.sendGraphQL === undefined
    ? {}
    : { sendGraphQL: sending(wire.sendGraphQL, asLogin, asApp) }),
});

/**
 * An `auth: "app"` route on a login that holds no App key: a mistake in the code, so the call dies naming the route and why the
 * login cannot sign.
 */
const cannotSign =
  (why: string): LoginSend =>
  (operation) =>
    Effect.die(`${operation} is declared auth: "app", and ${why}`);

/** A plain token: each `login` request goes with it, and an `auth: "app"` route is a mistake in the code. */
const withToken = (login: Login.Token, wire: Wire): GitHub.GitHub["Service"] =>
  serviceFor(
    wire,
    (_, send) => send(GitHub.Auth.Token({ token: login.token })),
    cannotSign("a plain token cannot sign as the App"),
  );

/** No token: each `login` request goes with nobody, and the HTTP client under the wire adds the credential. */
const withInjected = (wire: Wire): GitHub.GitHub["Service"] =>
  serviceFor(
    wire,
    (_, send) => send(GitHub.Auth.None()),
    cannotSign("Login.Injected sends no token, so it cannot sign as the App"),
  );

/** The App, or one installation of it: auth-app is made once here, and the login is checked before the service is given. */
const withApp = Effect.fnUntraced(function* (login: Login.App | Login.Installation, wire: Wire) {
  const kind = login._tag === "App" ? "app" : "installation";
  const check = login._tag === "App" ? AppItself.route : AccessToken.route;
  const context = yield* Effect.context<never>();

  // auth-app's one request, the token route, sent by this same service as the App. It runs in the context the login was
  // made in, since auth-app passes none through, and its failure rejects auth-app's Promise so that nothing is cached. A token
  // whose answer does not read is ended before the Promise rejects.
  const request = (_route: string, payload: unknown) =>
    // An edge: auth-app's `request` must answer with a Promise, so the token route is run into one here.
    Effect.runPromiseExitWith(context)(
      Schema.decodeUnknownEffect(Asked)(payload).pipe(
        Effect.orDie,
        Effect.flatMap(({ installation_id, ...narrowed }) =>
          GitHub.call(AccessToken, { params: { installation_id }, payload: narrowed }),
        ),
        // The token is held from here. A step after it that fails ends it, since auth-app will never get it; the login fails as
        // before, whatever the revoke gives.
        Effect.flatMap((issued) =>
          read(issued).pipe(
            // auth-app reads GitHub's JSON, so the answer is written back into it.
            Effect.flatMap((answer) => Schema.encodeEffect(Answer)(answer).pipe(Effect.orDie)),
            Effect.onError(() =>
              Effect.ignore(GitHub.call(RevokeToken, {}, { token: issued.token })),
            ),
          ),
        ),
        Effect.provideService(GitHub.GitHub, service),
      ),
    ).then((exit) => {
      if (Exit.isFailure(exit)) {
        throw new Refused(exit.cause);
      }

      return { data: exit.value };
    });

  const options = {
    appId: login.appId,
    privateKey: Redacted.value(login.key),
    // SAFETY: auth-app 8.3.1 calls its `request` only as `request(route, payload)` for the token route, and reads only
    // `data` of its answer (`get-installation-authentication.js`); `request` does that, and nothing else of Octokit's
    // request interface is reached.
    request: request as NonNullable<Parameters<typeof createAppAuth>[0]["request"]>,
  };

  const auth = yield* Effect.try({
    try: () =>
      createAppAuth({
        ...options,
        ...(login._tag === "Installation" ? { installationId: login.installationId } : {}),
      }),
    catch: (thrown) => asLoginFailure(kind, check)(keyRefused(thrown)),
  });

  const jwt = (operation: string) =>
    asking(kind, operation, () => auth({ type: "app" })).pipe(
      Effect.map((app) => bearer(app.token)),
    );

  /** A JWT signed `seconds` off our clock, by auth-app's own `timeDifference`, as its hook signs the resend. */
  const skewedJwt = (seconds: number, operation: string) =>
    asking(kind, operation, () =>
      createAppAuth({ ...options, timeDifference: seconds })({ type: "app" }),
    ).pipe(Effect.map((app) => bearer(app.token)));

  const installationToken = (installation: Login.Installation, operation: string) =>
    asking(kind, operation, () =>
      auth({
        type: "installation",
        installationId: installation.installationId,
        ...(installation.repositories === undefined
          ? {}
          : { repositoryNames: [...installation.repositories] }),
        ...(installation.permissions === undefined
          ? {}
          : { permissions: { ...installation.permissions } }),
      }),
    ).pipe(Effect.map((given) => ({ auth: bearer(given.token), createdAt: given.createdAt })));

  /** A request sent with the App's JWT, and once more signed on GitHub's clock when GitHub refuses it for its time. */
  const asApp: LoginSend = (operation, send, rest) =>
    Effect.gen(function* () {
      const reply = yield* jwt(operation).pipe(Effect.flatMap(send));
      // A GraphQL mutation that got a server failure may already have run, even if the body resembles auth text.
      if (!rest && (reply.status >= 500 || hasGraphQLErrors(reply))) return reply;

      const skew = skewOf(reply, yield* DateTime.now);

      // Whatever comes back to the resend is the answer, and the difference is not kept, as in auth-app's hook.
      if (Option.isNone(skew)) {
        return reply;
      }

      yield* Effect.annotateCurrentSpan({ "kalfa.github.skew": skew.value });

      return yield* skewedJwt(skew.value, operation).pipe(Effect.flatMap(send));
    });

  /** A request sent with the installation token, and sent again on a 401 to a try that starts within 5 seconds of its making. */
  const asInstallation = (
    installation: Login.Installation,
    operation: string,
    send: Send,
    rest: boolean,
  ) =>
    Effect.gen(function* () {
      const given = yield* installationToken(installation, operation);
      const madeAt = DateTime.make(given.createdAt);
      // How many times the request was sent: this one fiber owns it.
      let tries = 0;

      // The time is read before each send, as auth-app reads its own before each try. Every try sends the same token.
      const once = Effect.suspend(() => {
        tries += 1;

        return Effect.zip(DateTime.now, send(given.auth));
      });

      const [, reply] = yield* Effect.repeat(once, {
        schedule: replicating,
        while: ([sentAt, sent]) =>
          sent.status === 401 &&
          (rest || !hasGraphQLErrors(sent)) &&
          Option.exists(madeAt, (made) =>
            Duration.isLessThan(DateTime.distance(made, sentAt), REPLICATION_DELAY),
          ),
      }).pipe(
        Effect.ensuring(
          Effect.suspend(() =>
            tries > 1
              ? Effect.annotateCurrentSpan({ "kalfa.github.retries": tries - 1 })
              : Effect.void,
          ),
        ),
      );

      return reply;
    });

  const service = serviceFor(
    wire,
    (operation, send, rest) =>
      login._tag === "App"
        ? asApp(operation, send, rest)
        : asInstallation(login, operation, send, rest),
    asApp,
  );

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

const loggedIn = (login: Login.Login, wire: Wire) => {
  switch (login._tag) {
    case "Token":
      return Effect.succeed(withToken(login, wire));
    case "Injected":
      return Effect.succeed(withInjected(wire));
    case "App":
    case "Installation":
      return withApp(login, wire);
  }
};

/**
 * The service of a login, over a wire that carries only a token or nobody. A plain token and an injected login are not checked.
 * An App or an installation is checked first (GET /app, or one token ask), so logging in fails when the login does.
 */
// SAFETY: a Token or an Injected login is `Effect.succeed`, which fails with nothing; only an App or an installation reaches
// `withApp`.
export const logIn = loggedIn as <L extends Login.Login>(
  login: L,
  wire: Wire,
) => Effect.Effect<GitHub.GitHub["Service"], Failure<L>>;
