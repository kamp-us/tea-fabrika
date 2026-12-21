/**
 * What the live Layer logs in as: a plain token, no token at all (the app's HTTP client adds the credential), the App itself, or
 * one installation of the App; and the device flow, which links a person's GitHub account through the App.
 *
 * **Details**
 *
 * A plain token is held, never checked: the live Layer reads it when a call is sent. `Injected` holds nothing, and its requests
 * go with no `Authorization` header. An App or an installation is checked
 * when the Layer is built, and `@octokit/auth-app` signs the App's JWT and asks, keeps and renews the installation's token.
 * The key is PKCS#8 PEM text, handed in as a `Redacted`: the package never reads it from a file or a store.
 *
 * `deviceFlow` runs GitHub's device flow (RFC 8628): it asks GitHub for a code, gives the person's code and the address to type
 * it at, then asks for the person's token until they have entered it. The token comes back `Redacted`, for the caller to use and
 * drop.
 */
import { Data, DateTime, Duration, Effect, Predicate, Redacted, Schema, Stream } from "effect";

// Only function bodies below read GitHub.ts: it re-exports this module, so neither may read the other at its top level.
import * as GitHub from "./GitHub.ts";
import { routeOf } from "./internal/device.ts";
import * as limit from "./internal/limit.ts";
import { inCallSpan, inOutcomeStreamSpan } from "./internal/span.ts";
import * as wire from "./internal/wire.ts";

/**
 * A plain token someone handed in, such as a person's own login. Nothing checks it when the Layer is built.
 *
 * @category models
 */
export class Token extends Data.TaggedClass("Token")<{
  readonly token: Redacted.Redacted<string>;
}> {}

/**
 * No token at all: the app's own HTTP client, such as one that goes through an outbound proxy, adds the credential. Nothing
 * checks it when the Layer is built. A request goes with no `Authorization` header, unless a call brings its own token.
 *
 * **Details**
 *
 * An `auth: "app"` route dies under it, as under a plain token: it holds no key to sign as the App with.
 *
 * @category models
 */
export class Injected extends Data.TaggedClass("Injected") {}

/** An App id or an installation id: a whole number above 0, as GitHub gives them. */
const Id = Schema.Int.check(Schema.isGreaterThan(0));

const ReadWrite = Schema.Literals(["read", "write"]);

const ReadWriteAdmin = Schema.Literals(["read", "write", "admin"]);

const ReadOnly = Schema.Literal("read");

const WriteOnly = Schema.Literal("write");

/**
 * Every permission an installation token may be narrowed to, with the levels GitHub's description gives each, in the
 * description's order (`app-permissions` in `@octokit/openapi-types`).
 *
 * @category models
 */
export const Permissions = Schema.Struct({
  actions: Schema.optionalKey(ReadWrite),
  administration: Schema.optionalKey(ReadWrite),
  artifact_metadata: Schema.optionalKey(ReadWrite),
  attestations: Schema.optionalKey(ReadWrite),
  checks: Schema.optionalKey(ReadWrite),
  code_quality: Schema.optionalKey(ReadWrite),
  codespaces: Schema.optionalKey(ReadWrite),
  contents: Schema.optionalKey(ReadWrite),
  dependabot_secrets: Schema.optionalKey(ReadWrite),
  deployments: Schema.optionalKey(ReadWrite),
  discussions: Schema.optionalKey(ReadWrite),
  environments: Schema.optionalKey(ReadWrite),
  issues: Schema.optionalKey(ReadWrite),
  merge_queues: Schema.optionalKey(ReadWrite),
  metadata: Schema.optionalKey(ReadWrite),
  packages: Schema.optionalKey(ReadWrite),
  pages: Schema.optionalKey(ReadWrite),
  pull_requests: Schema.optionalKey(ReadWrite),
  repository_custom_properties: Schema.optionalKey(ReadWrite),
  repository_hooks: Schema.optionalKey(ReadWrite),
  repository_projects: Schema.optionalKey(ReadWriteAdmin),
  secret_scanning_alerts: Schema.optionalKey(ReadWrite),
  secrets: Schema.optionalKey(ReadWrite),
  security_events: Schema.optionalKey(ReadWrite),
  single_file: Schema.optionalKey(ReadWrite),
  statuses: Schema.optionalKey(ReadWrite),
  // Repository Variables is absent from the pinned description. Verify live scope before rollout.
  variables: Schema.optionalKey(ReadWrite),
  vulnerability_alerts: Schema.optionalKey(ReadWrite),
  workflows: Schema.optionalKey(WriteOnly),
  custom_properties_for_organizations: Schema.optionalKey(ReadWrite),
  members: Schema.optionalKey(ReadWrite),
  organization_administration: Schema.optionalKey(ReadWrite),
  organization_custom_roles: Schema.optionalKey(ReadWrite),
  organization_custom_org_roles: Schema.optionalKey(ReadWrite),
  organization_custom_properties: Schema.optionalKey(ReadWriteAdmin),
  organization_copilot_seat_management: Schema.optionalKey(ReadWrite),
  organization_copilot_agent_settings: Schema.optionalKey(ReadWrite),
  organization_announcement_banners: Schema.optionalKey(ReadWrite),
  organization_events: Schema.optionalKey(ReadOnly),
  organization_hooks: Schema.optionalKey(ReadWrite),
  organization_personal_access_tokens: Schema.optionalKey(ReadWrite),
  organization_personal_access_token_requests: Schema.optionalKey(ReadWrite),
  organization_plan: Schema.optionalKey(ReadOnly),
  organization_projects: Schema.optionalKey(ReadWriteAdmin),
  organization_packages: Schema.optionalKey(ReadWrite),
  organization_secrets: Schema.optionalKey(ReadWrite),
  organization_self_hosted_runners: Schema.optionalKey(ReadWrite),
  organization_user_blocking: Schema.optionalKey(ReadWrite),
  email_addresses: Schema.optionalKey(ReadWrite),
  followers: Schema.optionalKey(ReadWrite),
  git_ssh_keys: Schema.optionalKey(ReadWrite),
  gpg_keys: Schema.optionalKey(ReadWrite),
  interaction_limits: Schema.optionalKey(ReadWrite),
  profile: Schema.optionalKey(WriteOnly),
  starring: Schema.optionalKey(ReadWrite),
  enterprise_custom_properties_for_organizations: Schema.optionalKey(ReadWriteAdmin),
});

/**
 * The App itself: requests go with its JWT, signed with its key.
 *
 * **Details**
 *
 * `appId` is the App's id from its settings page. `key` is the App's private key as PKCS#8 PEM text
 * (`-----BEGIN PRIVATE KEY-----`): a Worker refuses the PKCS#1 text GitHub hands out. An id that is not a whole number above
 * 0 cannot be built.
 *
 * @category models
 */
export class App extends Schema.TaggedClass<App, { readonly brand: unique symbol }>()("App", {
  appId: Id,
  key: Schema.Redacted(Schema.String),
}) {}

/**
 * One installation of the App: requests go with an installation token, narrowed when asked.
 *
 * **Details**
 *
 * `appId` and `key` are the App's, as for `App`. `repositories` narrows the token to those repositories by name, and
 * `permissions` to those permissions; each left out is not sent, so the token has what the installation has. An empty list,
 * an empty set of permissions, an unknown permission and a level GitHub does not give it cannot be built.
 *
 * @category models
 */
export class Installation extends Schema.TaggedClass<
  Installation,
  { readonly brand: unique symbol }
>()("Installation", {
  appId: Id,
  key: Schema.Redacted(Schema.String),
  installationId: Id,
  repositories: Schema.optionalKey(Schema.NonEmptyArray(Schema.String)),
  permissions: Schema.optionalKey(Permissions.check(Schema.isMinProperties(1))),
}) {}

/**
 * What the live Layer logs in as: a plain token, no token (`Injected`), the App, or one installation of it.
 *
 * @category models
 */
export type Login = Token | Injected | App | Installation;

// ---- the device flow

/**
 * What the person must do: open `address` and type `userCode`, before `expiresAt`.
 *
 * **Details**
 *
 * `address` is GitHub's own `verification_uri`, an https address. `expiresAt` is the Clock when GitHub's answer came, plus its
 * `expires_in`. The user code exists to be shown, so it is plain text, but the flow puts it in no span and no error.
 *
 * @category models
 */
export class ShowCode extends Schema.TaggedClass<ShowCode>()("ShowCode", {
  userCode: Schema.String,
  address: Schema.String,
  expiresAt: Schema.DateTimeUtc,
}) {}

/**
 * A user token that does not expire: the App's user tokens do not expire.
 *
 * @category models
 */
export class Lasting extends Schema.TaggedClass<Lasting>()("Lasting", {
  accessToken: Schema.Redacted(Schema.String),
}) {}

/**
 * A user token that expires, with the refresh token GitHub always sends beside it: the App's user tokens expire.
 *
 * **Details**
 *
 * Each expiry is the Clock when GitHub's answer came, plus the answer's `expires_in` or `refresh_token_expires_in`.
 *
 * @category models
 */
export class Expiring extends Schema.TaggedClass<Expiring>()("Expiring", {
  accessToken: Schema.Redacted(Schema.String),
  expiresAt: Schema.DateTimeUtc,
  refreshToken: Schema.Redacted(Schema.String),
  refreshTokenExpiresAt: Schema.DateTimeUtc,
}) {}

/**
 * The tokens the device flow gives: `Lasting` or `Expiring`, matched with `UserTokens.match`.
 *
 * @category models
 */
export const UserTokens = Schema.Union([Lasting, Expiring]).pipe(Schema.toTaggedUnion("_tag"));

export type UserTokens = typeof UserTokens.Type;

/**
 * The person entered the code, and GitHub gave their tokens.
 *
 * @category models
 */
export class LoggedIn extends Schema.TaggedClass<LoggedIn>()("LoggedIn", {
  tokens: UserTokens,
}) {}

/**
 * The device flow ended without a token: the code ran out (`Expired`), or the person said no (`Denied`).
 *
 * **Details**
 *
 * It holds only the reason, with no message and no cause, so a failed span holds nothing of the flow.
 *
 * @category errors
 */
export class DeviceFlowEnded extends Schema.TaggedError<DeviceFlowEnded>()("DeviceFlowEnded", {
  reason: Schema.Literals(["Expired", "Denied"]),
}) {}

/** A whole number of seconds above 0: with 0 the flow would ask with no pause. */
const Seconds = Schema.Int.check(Schema.isGreaterThan(0));

/** A text the URL parser reads as an https address. */
const Https = Schema.String.check(
  Schema.makeFilter((text: string) => URL.parse(text)?.protocol === "https:", {
    expected: "an https address",
  }),
);

/** GitHub's answer to the code request. The interval is 5 seconds when GitHub leaves it out. */
const CodeAnswer = Schema.Struct({
  device_code: Schema.NonEmptyString,
  user_code: Schema.NonEmptyString,
  verification_uri: Https,
  expires_in: Seconds,
  interval: Schema.optionalKey(Seconds),
});

/** An OAuth error answer: GitHub sends it with a 200 when asked for JSON, and RFC 8628 with a 400. */
const OAuthError = Schema.Struct({
  error: Schema.String,
  error_description: Schema.optionalKey(Schema.String),
  error_uri: Schema.optionalKey(Schema.String),
  interval: Schema.optionalKey(Seconds),
});

/** GitHub's token answer: the access token alone, or with all three fields of an expiring token, never some of them. */
const TokenAnswer = Schema.Union([
  Schema.Struct({
    access_token: Schema.NonEmptyString,
    expires_in: Seconds,
    refresh_token: Schema.NonEmptyString,
    refresh_token_expires_in: Seconds,
  }),
  Schema.Struct({
    access_token: Schema.NonEmptyString,
    expires_in: Schema.optionalKey(Schema.Never),
    refresh_token: Schema.optionalKey(Schema.Never),
    refresh_token_expires_in: Schema.optionalKey(Schema.Never),
  }),
]);

const readObject = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.JsonObject));

/** What a device answer said: GitHub's fields, or an OAuth error. */
type Said =
  | { readonly _tag: "Fields"; readonly fields: Schema.JsonObject }
  | { readonly _tag: "OAuth"; readonly said: typeof OAuthError.Type };

// No part of an answer is put in a message, and no SchemaError is kept as a cause: the answer holds the codes and the tokens.
const undecodable = (operation: string, message: string) =>
  new GitHub.GitHubError({
    operation,
    reason: new GitHub.Undecodable({ side: "answer", message }),
  });

/**
 * An OAuth error the flow does not handle, as a `ClientError`: `status` is the HTTP status GitHub sent, often 200, `message`
 * its `error_description`, `documentationUrl` its `error_uri`, and `errors` the code, such as `device_flow_disabled`.
 */
const oauthRefused = (operation: string, status: number, said: typeof OAuthError.Type) =>
  new GitHub.GitHubError({
    operation,
    reason: new GitHub.ClientError({
      status,
      errors: said.error,
      ...(said.error_description === undefined ? {} : { message: said.error_description }),
      ...(said.error_uri === undefined ? {} : { documentationUrl: said.error_uri }),
    }),
  });

/** Reads a device answer: a 5xx, a 4xx in GitHub's REST words and any status but 2xx and 4xx fail here. */
const said = Effect.fnUntraced(function* (operation: string, reply: GitHub.Reply) {
  const { status } = reply;

  if (status >= 500 && status < 600) {
    return yield* new GitHub.GitHubError({
      operation,
      reason: new GitHub.ServerError({ status, mayHaveApplied: true }),
    });
  }

  const success = status >= 200 && status < 300;
  const clientError = status >= 400 && status < 500;

  if (!success && !clientError) {
    return yield* undecodable(
      operation,
      `GitHub answered ${status}, which this client does not read`,
    );
  }

  const fields = readObject(reply.body);

  if (fields._tag === "Some" && Object.hasOwn(fields.value, "error")) {
    const oauth = Schema.decodeUnknownOption(OAuthError)(fields.value);

    return oauth._tag === "Some"
      ? ({ _tag: "OAuth", said: oauth.value } satisfies Said)
      : yield* undecodable(operation, "GitHub's OAuth error answer is not one this client reads");
  }

  if (clientError) {
    const rest = wire.errorBody(reply.body);

    return yield* new GitHub.GitHubError({
      operation,
      reason: new GitHub.ClientError({
        status,
        ...(rest.message === undefined ? {} : { message: rest.message }),
        ...(rest.documentation_url === undefined
          ? {}
          : { documentationUrl: rest.documentation_url }),
        ...(rest.errors === undefined ? {} : { errors: rest.errors }),
      }),
    });
  }

  return fields._tag === "Some"
    ? ({ _tag: "Fields", fields: fields.value } satisfies Said)
    : yield* undecodable(operation, "GitHub's answer is not a JSON object");
});

/** Sends one device request in its own `github.call` span, which holds the route text and the status, and reads the answer there. */
const asking = <A, E>(
  send: NonNullable<GitHub.GitHub["Service"]["sendDeviceFlow"]>,
  request: GitHub.DeviceFlowRequest,
  read: (operation: string, reply: GitHub.Reply) => Effect.Effect<A, E>,
) =>
  inCallSpan(
    Effect.gen(function* () {
      const operation = routeOf(request);

      yield* Effect.annotateCurrentSpan({
        "http.request.method": "POST",
        "kalfa.github.operation": operation,
      });

      const reply = yield* send(request);

      yield* Effect.annotateCurrentSpan({ "http.response.status_code": reply.status });

      return yield* read(operation, reply);
    }),
  );

/** Reads the code answer: any OAuth error fails, as does a code, an address or a time that does not read. */
const readCode = Effect.fnUntraced(function* (operation: string, reply: GitHub.Reply) {
  const answer = yield* said(operation, reply);

  if (answer._tag === "OAuth") return yield* oauthRefused(operation, reply.status, answer.said);

  return yield* Schema.decodeUnknownEffect(CodeAnswer)(answer.fields).pipe(
    Effect.mapError(() =>
      undecodable(operation, "GitHub's device code answer is not one this client reads"),
    ),
  );
});

/** What one poll gave: keep waiting, wait longer, or the tokens. */
type Polled =
  | { readonly _tag: "Pending" }
  | { readonly _tag: "SlowDown"; readonly interval: Duration.Duration }
  | { readonly _tag: "Tokens"; readonly tokens: UserTokens };

/** Reads a poll's answer at the Clock's time: GitHub's four codes, another code, or the tokens. */
const readPoll = Effect.fnUntraced(function* (operation: string, reply: GitHub.Reply) {
  const answer = yield* said(operation, reply);

  if (answer._tag === "OAuth") {
    switch (answer.said.error) {
      case "authorization_pending":
        return { _tag: "Pending" } satisfies Polled;
      case "slow_down":
        return {
          _tag: "SlowDown",
          interval: Duration.seconds(answer.said.interval ?? 0),
        } satisfies Polled;
      case "expired_token":
        return yield* new DeviceFlowEnded({ reason: "Expired" });
      case "access_denied":
        return yield* new DeviceFlowEnded({ reason: "Denied" });
      default:
        return yield* oauthRefused(operation, reply.status, answer.said);
    }
  }

  const token = yield* Schema.decodeUnknownEffect(TokenAnswer)(answer.fields).pipe(
    Effect.mapError(() =>
      undecodable(operation, "GitHub's token answer is not one this client reads"),
    ),
  );
  const now = yield* DateTime.now;

  return {
    _tag: "Tokens",
    tokens:
      token.expires_in === undefined
        ? new Lasting({ accessToken: Redacted.make(token.access_token) })
        : new Expiring({
            accessToken: Redacted.make(token.access_token),
            expiresAt: DateTime.add(now, { seconds: token.expires_in }),
            refreshToken: Redacted.make(token.refresh_token),
            refreshTokenExpiresAt: DateTime.add(now, { seconds: token.refresh_token_expires_in }),
          }),
  } satisfies Polled;
});

/** RFC 8628, section 3.5: a slow-down adds 5 seconds to the interval, for this poll and every later one. */
const SLOW_DOWN = Duration.seconds(5);

// The poll loop. Its state is the interval and two counts, which only this fiber reads, so they are plain locals; the wait
// depends on each answer, which a fixed Schedule cannot read.
const polling = Effect.fnUntraced(function* (
  send: NonNullable<GitHub.GitHub["Service"]["sendDeviceFlow"]>,
  request: GitHub.DeviceFlowRequest,
  first: Duration.Duration,
  expiresAt: DateTime.Utc,
) {
  let interval = first;
  let polls = 0;
  let slowDowns = 0;

  for (;;) {
    const left = DateTime.distance(yield* DateTime.now, expiresAt);

    // No poll at or after the code runs out: wait for it, then end.
    if (!Duration.isLessThan(interval, left)) {
      yield* Effect.sleep(left);
      return yield* new DeviceFlowEnded({ reason: "Expired" });
    }

    yield* Effect.sleep(interval);
    polls++;
    yield* Effect.annotateCurrentSpan({ "kalfa.github.polls": polls });

    // The sender waits out no rate limit past the code's expiry (the request carries it): when the next try would go at or
    // after it, wait for it, then end.
    const polled = yield* asking(send, request, readPoll).pipe(
      Effect.catchTag("RateLimited", (held) =>
        Effect.gen(function* () {
          const now = yield* DateTime.now;

          if (
            limit.retryAt(held, DateTime.toEpochMillis(now)) < DateTime.toEpochMillis(expiresAt)
          ) {
            return yield* held;
          }

          yield* Effect.sleep(DateTime.distance(now, expiresAt));

          return yield* new DeviceFlowEnded({ reason: "Expired" });
        }),
      ),
    );

    if (polled._tag === "Tokens") return new LoggedIn({ tokens: polled.tokens });

    if (polled._tag === "SlowDown") {
      interval = Duration.max(Duration.sum(interval, SLOW_DOWN), polled.interval);
      slowDowns++;
      yield* Effect.annotateCurrentSpan({ "kalfa.github.slow_downs": slowDowns });
    }
  }
});

/**
 * Runs GitHub's device flow for the App's client id: a Stream that gives `ShowCode` once, then `LoggedIn` once, and ends.
 *
 * **When to use**
 *
 * Use to link a person's GitHub account: show them the code, and use the token they give for the calls you need, then drop it.
 *
 * **Details**
 *
 * It asks for a code (`POST /login/device/code` on `github.web-url`, with `scope` only when given) and gives `ShowCode`; only
 * then does it poll `POST /login/oauth/access_token`, the interval GitHub gave after each request (5 seconds when it gives
 * none). A slow-down raises the interval, for good, to the larger of itself plus 5 seconds and the interval GitHub's answer
 * names. No poll goes at or after the code's expiry: the stream fails with `DeviceFlowEnded` `Expired` then, or when GitHub says
 * `expired_token`, and with `Denied` when GitHub says `access_denied`. GitHub's OAuth answers are read the same with a 200 and a
 * 400. Any other OAuth code fails as `GitHubError` with a `ClientError` whose `errors` is the code and whose `status` is GitHub's,
 * often 200. A 4xx, a 5xx, a rate limit past `github.longest-wait`, an answer that does not read and a request that got no answer
 * fail as `call` does, named by GitHub's route text; nothing is sent again after a connection fails. The device code and the
 * tokens stay `Redacted`, and this package writes no device code, user code, token, client id or scope into an error. A
 * `ClientError` holds GitHub's own words for a refusal as it sent them, and they may quote anything. A `RateLimited` holds what
 * GitHub's reply says of the limit: which one, until when, how long to wait, and the resource. An answer that does not read fails
 * with a fixed message.
 *
 * The stream runs in the span `github.deviceFlow`, with `kalfa.github.polls`, `kalfa.github.slow_downs`, and
 * `kalfa.github.ended` (`expired` or `denied`) when it ended that way; each request is a child `github.call`. No code, token,
 * client id, scope or address goes on a span, and none keeps a value or a failure cause, so GitHub's words for a refusal are on no
 * span. The flow's span fails when the flow does, ends interrupted when the flow is cut short, and is a success when the caller
 * stops early or fails after it. A `GitHub` service with no `sendDeviceFlow` makes the stream die before anything is sent.
 *
 * **Example** (Linking a person's account, then reading who they are)
 *
 * ```ts
 * import * as GitHub from "@kalfa/github"
 * import { Effect, Schema, Stream } from "effect"
 *
 * const GetUser = GitHub.route("GET /user", { success: Schema.Struct({ login: Schema.String }) })
 *
 * export const link = GitHub.Login.deviceFlow({ clientId: "Iv1.0123456789abcdef" }).pipe(
 *   Stream.runForEach((step) =>
 *     step._tag === "ShowCode"
 *       ? Effect.log(`Open ${step.address} and type ${step.userCode}`)
 *       : GitHub.call(GetUser, {}, { token: step.tokens.accessToken }).pipe(Effect.asVoid)
 *   )
 * )
 * ```
 *
 * @category device flow
 */
export const deviceFlow = (options: {
  readonly clientId: string;
  readonly scope?: string;
}): Stream.Stream<
  ShowCode | LoggedIn,
  GitHub.GitHubError | GitHub.RateLimited | DeviceFlowEnded,
  GitHub.GitHub
> =>
  Stream.unwrap(
    Effect.gen(function* () {
      const { sendDeviceFlow } = yield* GitHub.GitHub;

      if (sendDeviceFlow === undefined) {
        return yield* Effect.die(
          "this GitHub service has no device flow: give it a sendDeviceFlow, as the live Layer and the fake do",
        );
      }

      const code = yield* asking(
        sendDeviceFlow,
        GitHub.DeviceFlowRequest.AskCode({
          clientId: options.clientId,
          ...(options.scope === undefined ? {} : { scope: options.scope }),
        }),
        readCode,
      );
      const expiresAt = DateTime.add(yield* DateTime.now, { seconds: code.expires_in });

      yield* Effect.annotateCurrentSpan({ "kalfa.github.polls": 0, "kalfa.github.slow_downs": 0 });

      const poll = polling(
        sendDeviceFlow,
        GitHub.DeviceFlowRequest.AskToken({
          clientId: options.clientId,
          deviceCode: Redacted.make(code.device_code),
          expiresAt,
        }),
        Duration.seconds(code.interval ?? 5),
        expiresAt,
      ).pipe(
        Effect.tapError((error) =>
          Predicate.isTagged(error, "DeviceFlowEnded")
            ? Effect.annotateCurrentSpan({
                "kalfa.github.ended": error.reason === "Expired" ? "expired" : "denied",
              })
            : Effect.void,
        ),
      );

      return Stream.make(
        new ShowCode({ userCode: code.user_code, address: code.verification_uri, expiresAt }),
      ).pipe(Stream.concat(Stream.fromEffect(poll)));
    }),
  ).pipe(inOutcomeStreamSpan("github.deviceFlow"));
