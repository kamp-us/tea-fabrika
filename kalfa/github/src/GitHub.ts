/**
 * The client for GitHub: declare a REST route checked against GitHub's description, or a native Effect GraphQL operation.
 *
 * **Details**
 *
 * A route is written as GitHub writes it, such as `"GET /repos/{owner}/{repo}/commits/{ref}/check-runs"`. The checks read
 * `@octokit/openapi-types`, so a typo in a route, a parameter, a query key, a payload key or an answer field does not
 * compile. `call` sends a declared operation through the `GitHub` service and reads GitHub's answer, `pages` reads a long
 * list as a Stream of pages, and `watch` reads one GET again and again as a Stream of its changes. The package never logs and
 * imports no Node module.
 */
import type { DateTime, Redacted } from "effect";
import {
  Context,
  Data,
  Duration,
  Effect,
  Option,
  Predicate,
  Result,
  Schedule,
  Schema,
  Stream,
} from "effect";
import { GraphQL } from "effect/graphql";

import type * as Check from "./internal/Check.ts";
import * as graphql from "./internal/graphql.ts";
import { inCallSpan, inOutcomeStreamSpan } from "./internal/span.ts";
import * as wire from "./internal/wire.ts";

/**
 * A route text GitHub's description has, in its own spelling: the method, a space, then the path with its `{name}` parts.
 *
 * @category models
 */
export type RouteName = Check.RouteName;

/**
 * An HTTP method of GitHub's REST description.
 *
 * @category models
 */
export const Method = Schema.Literals(["GET", "PUT", "POST", "PATCH", "DELETE"]);

export type Method = typeof Method.Type;

/**
 * The REST API version the checks' types describe. It does not compile when the types move to another date.
 *
 * @category constants
 */
export const apiVersion: Check.ApiVersion = "2022-11-28";

// Only `route` builds a Route: the key is a symbol this module does not export, so an object with a route text, a method
// and a path is not one. `Symbol.for`, so a second copy of the package reads the same key.
const TypeId: unique symbol = Symbol.for("@kalfa/github/Route");

// Not exported: the class is the shape, and `Route` below is the only name a caller gets.
class Declared<
  R extends RouteName,
  Success,
  Query,
  Payload,
  Body extends "json" | "text",
  Auth extends "login" | "none" | "app",
> extends Data.TaggedClass("Route")<{
  readonly route: R;
  readonly method: Method;
  readonly path: string;
  readonly success?: Success;
  readonly query?: Query;
  readonly payload?: Payload;
  readonly bodiless?: ReadonlyArray<number>;
  readonly successStatus?: number;
  readonly body: Body;
  readonly auth: Auth;
  readonly accept?: string;
}> {
  readonly [TypeId]: typeof TypeId = TypeId;
}

/**
 * A declared REST operation: a route of GitHub's description and the parts the caller declares for it, made by `route`.
 *
 * **Details**
 *
 * It holds the route text, split into its method and its path template (each `{name}` still in it), and the Schemas the
 * caller gave: `success` for the answer, `query` as a Struct of the declared fields, `payload` for the body, and
 * `bodiless` for the 2xx statuses that carry no body. `successStatus` requires one documented status, and an empty body
 * when the route declares no success Schema. Each Schema was checked against the description when the route
 * was declared. `body` says how the answer is read (`"json"` unless declared, or `"text"`), `auth` who the request is sent
 * as (`"login"` unless declared `"none"`, or `"app"` for a route only the App may call), and `accept` is the media type asked for, there only when declared.
 *
 * @category models
 */
export type Route<
  R extends RouteName,
  Success,
  Query,
  Payload,
  Body extends "json" | "text" = "json",
  Auth extends "login" | "none" | "app" = "login",
> = Declared<R, Success, Query, Payload, Body, Auth>;

const split = (text: string): { readonly method: Method; readonly path: string } => {
  const space = text.indexOf(" ");

  return {
    method: Schema.decodeUnknownSync(Method)(text.slice(0, space)),
    path: text.slice(space + 1),
  };
};

/**
 * Declares a REST operation by its route text, and holds what the caller declares for it to GitHub's description.
 *
 * **When to use**
 *
 * Use to declare each operation once, as a value, in GitHub's own route text.
 *
 * **Details**
 *
 * The route text must be one the description has, and the compiler refuses a typo in it. Each query key, payload key and
 * answer field the caller declares must be one the description has, with values it takes. A part checked at run time
 * only is named in the docs' types reference. The call throws when a route text carries a method GitHub has not got, which only a
 * caller that skipped the types can write.
 *
 * **Example** (Declaring the check runs of a commit)
 *
 * ```ts
 * import * as GitHub from "@kalfa/github"
 * import { Schema } from "effect"
 *
 * export const ListCheckRuns = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", {
 *   query: { per_page: Schema.Int },
 *   success: Schema.Struct({ check_runs: Schema.Array(Schema.Struct({ id: Schema.Finite, name: Schema.String })) })
 * })
 * ```
 *
 * @category constructors
 */
export const route = <
  const R extends RouteName,
  Success extends Schema.Constraint = never,
  Query extends Schema.Struct.Fields = Record<never, never>,
  Payload extends Schema.Constraint = never,
  // The index signature keeps the constraint from being a weak type, so options that name neither `body` nor `auth` still
  // infer their own object and not the bare constraint.
  const Settings extends Check.Settings & Record<string, unknown> = Record<never, never>,
>(
  route: R,
  ...options: Check.Options<R, Success, Query, Payload, Settings>
): Route<
  R,
  Success,
  Schema.Struct<Query>,
  Payload,
  Check.BodyKind<Settings>,
  Check.AuthKind<Settings>
> => {
  const [given] = options;
  const success: Success | undefined = given?.success;
  const query: Query | undefined = given?.query;
  const payload: Payload | undefined = given?.payload;
  const bodiless: ReadonlyArray<number> | undefined = given?.bodiless;
  const accept: string | undefined = given?.accept;
  const successStatus: number | undefined = given?.successStatus;

  return new Declared({
    route,
    ...split(route),
    ...(success === undefined ? {} : { success }),
    ...(query === undefined ? {} : { query: Schema.Struct(query) }),
    ...(payload === undefined ? {} : { payload }),
    ...(bodiless === undefined ? {} : { bodiless }),
    ...(successStatus === undefined ? {} : { successStatus }),
    // SAFETY: `BodyKind` and `AuthKind` are the union of every value the options may say and the default, "json" or "login",
    // when they may say none; `given.body` and `given.auth` are one of those, and so is the default.
    body: (given?.body ?? "json") as Check.BodyKind<Settings>,
    // SAFETY: as for `body` above.
    auth: (given?.auth ?? "login") as Check.AuthKind<Settings>,
    ...(accept === undefined ? {} : { accept }),
  });
};

/**
 * Who a request is sent as, decided by `call`: the service's own login, the App, nobody, or the token one call brought.
 *
 * @category models
 */
export type Auth = Data.TaggedEnum<{
  /** The service's login. */
  Login: Record<never, never>;
  /** The App's JWT: a route declared `auth: "app"`. */
  App: Record<never, never>;
  /** Nobody: a route declared `auth: "none"` sends no token. */
  None: Record<never, never>;
  /** The token one call was given. */
  Token: { readonly token: Redacted.Redacted<string> };
}>;

/**
 * The constructors of `Auth`.
 *
 * @category constructors
 */
export const Auth = Data.taggedEnum<Auth>();

/**
 * What a URL's query can carry: a text, a number, a boolean, or a list of them. `call` refuses anything else.
 *
 * @category models
 */
export type QueryValue = wire.QueryValue;

/**
 * What `call` hands the `GitHub` service: the route as declared, with the path filled and the query and body encoded.
 *
 * **Details**
 *
 * No key of the query or the body has `undefined` as its value, at any depth, and no query holds a key the caller left out.
 * `auth` says who the request is sent as, and `accept` is the media type the route asked for, there exactly when it did.
 *
 * @category models
 */
export interface Request {
  /** The route text, as declared. */
  readonly route: RouteName;
  readonly method: Method;
  /** The route's path, each `{name}` filled and encoded. */
  readonly path: string;
  /** The values that filled the path, as sent. */
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, QueryValue>>;
  readonly body?: Schema.Json;
  readonly auth: Auth;
  readonly accept?: string;
  /** Skip rate-limit retries and redirect following. Use a token for a single exchange without login. */
  readonly singleAttempt?: boolean;
}

/** The encoded GraphQL POST and the static metadata needed by the sender. */
export interface GraphQLRequest {
  readonly name: string;
  readonly kind: "query" | "mutation";
  readonly body: {
    readonly query: string;
    readonly operationName: string;
    readonly variables: Schema.JsonObject;
  };
  readonly auth: Extract<Auth, { readonly _tag: "Login" | "Token" }>;
}

/**
 * One of the device flow's two requests to GitHub's web host: ask for a code, or ask whether the person has entered it.
 *
 * **Details**
 *
 * `AskCode` is `POST /login/device/code`, with the scope only when given. `AskToken` is `POST /login/oauth/access_token` with the
 * device code GitHub gave, which stays `Redacted` until the wire: anyone holding it can ask for the token. Its `expiresAt` is when
 * that code runs out: a sender sends nothing at or after it, so a rate limit whose wait would end there is not waited out. Neither
 * goes to the REST API, and neither carries the service's login.
 *
 * @category models
 */
export type DeviceFlowRequest = Data.TaggedEnum<{
  AskCode: { readonly clientId: string; readonly scope?: string };
  AskToken: {
    readonly clientId: string;
    readonly deviceCode: Redacted.Redacted<string>;
    readonly expiresAt: DateTime.Utc;
  };
}>;

/**
 * The constructors of `DeviceFlowRequest`.
 *
 * @category constructors
 */
export const DeviceFlowRequest = Data.taggedEnum<DeviceFlowRequest>();

/**
 * What the `GitHub` service answers: the status, the headers with lowercase names, and the body as GitHub sent its text.
 *
 * @category models
 */
export interface Reply {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  /**
   * There only when GitHub answered `304 Not Modified` and the live client gave the answer it remembered: the status and body
   * are the remembered ones, and the headers the remembered ones freshened by the 304's.
   */
  readonly remembered?: true;
}

/**
 * A 4xx answer, as GitHub said it.
 *
 * **Details**
 *
 * Each optional field is there exactly when GitHub's body had it. `errors` stays as GitHub said it: a list of objects or texts,
 * or one text.
 *
 * @category errors
 */
export class ClientError extends Schema.TaggedError<
  ClientError,
  { readonly brand: unique symbol }
>()("ClientError", {
  status: Schema.Int,
  message: Schema.optionalKey(Schema.String),
  documentationUrl: Schema.optionalKey(Schema.String),
  errors: Schema.optionalKey(Schema.Union([Schema.String, Schema.Array(Schema.Json)])),
}) {}

/**
 * The input could not be encoded, or the answer could not be read.
 *
 * **Details**
 *
 * `message` says where and what was wrong (the path and what was expected), and holds no value of the input or the answer. `cause` is the failure that said so, and
 * is absent when nothing failed to decode, such as a status this client does not read.
 *
 * @category errors
 */
export class Undecodable extends Schema.TaggedError<
  Undecodable,
  { readonly brand: unique symbol }
>()("Undecodable", {
  side: Schema.Literals(["input", "answer"]),
  message: Schema.String,
  cause: Schema.optional(Schema.Defect()),
}) {}

/**
 * GitHub answered 5xx.
 *
 * **Details**
 *
 * `mayHaveApplied` is `true` for a write, which GitHub may have carried out before it failed, and `false` for a read.
 *
 * @category errors
 */
export class ServerError extends Schema.TaggedError<
  ServerError,
  { readonly brand: unique symbol }
>()("ServerError", {
  status: Schema.Int,
  mayHaveApplied: Schema.Boolean,
}) {}

/**
 * The request got no answer: the connection failed, or the body could not be read.
 *
 * **Details**
 *
 * `mayHaveApplied` is `true` for a write that left, and `false` for a read, and for a request that never left. `cause` is the
 * failure under the HTTP client's error, never that error itself, which holds the request.
 *
 * @category errors
 */
export class Unavailable extends Schema.TaggedError<
  Unavailable,
  { readonly brand: unique symbol }
>()("Unavailable", {
  mayHaveApplied: Schema.Boolean,
  cause: Schema.Defect(),
}) {}

/**
 * `@octokit/auth-app` could not sign with the App's key: `message` is its own text, which says why and holds no part of
 * the key.
 *
 * @category errors
 */
export class KeyRefused extends Schema.TaggedError<KeyRefused, { readonly brand: unique symbol }>()(
  "KeyRefused",
  {
    message: Schema.String,
  },
) {}

/**
 * The App or installation login failed: when the Layer was built, or when a token had to be asked for again.
 *
 * **Details**
 *
 * `login` says which login failed. `cause` is what failed: `KeyRefused` when the key could not sign, or the token route's
 * own `ClientError`, `ServerError`, `Unavailable` or `Undecodable` (an `Undecodable` answer without the failure under it,
 * which would hold the answer and so the token).
 *
 * @category errors
 */
export class LoginFailed extends Schema.TaggedError<
  LoginFailed,
  { readonly brand: unique symbol }
>()("LoginFailed", {
  login: Schema.Literals(["app", "installation"]),
  cause: Schema.Defect(),
}) {}

/** GitHub returned one or more GraphQL errors, even if the reply also carried data. */
export class GraphQLErrors extends Schema.TaggedError<
  GraphQLErrors,
  { readonly brand: unique symbol }
>()("GraphQLErrors", {
  errors: Schema.NonEmptyArray(
    Schema.Struct({
      type: Schema.optionalKey(Schema.String),
      message: Schema.String,
      path: Schema.optionalKey(Schema.Array(Schema.Union([Schema.String, Schema.Int]))),
    }),
  ),
}) {}

/**
 * Why a call failed, named by the route text or the GraphQL operation.
 *
 * **Details**
 *
 * It has no `message` and no `cause` field of its own: a failed span renders only those, so nothing under `reason` (GitHub's
 * text, the caller's input, the answer's values) reaches a span. A caller reads `reason`.
 *
 * @category errors
 */
export class GitHubError extends Schema.TaggedError<
  GitHubError,
  { readonly brand: unique symbol }
>()("GitHubError", {
  operation: Schema.String,
  reason: Schema.Union([
    ClientError,
    ServerError,
    Unavailable,
    Undecodable,
    LoginFailed,
    GraphQLErrors,
  ]),
}) {}

/**
 * GitHub asked the client to wait. A `GitHub` service fails with it when it holds a rate limit.
 *
 * **Details**
 *
 * The live client and the fake give it for a 403 or 429 that GitHub marks as a rate limit. `limit` is `secondary` when the
 * message names a "secondary rate", `primary` when `x-ratelimit-remaining` is `0`, and `secondary` for a `retry-after` alone or
 * any 429. `until` is, for a primary limit, `x-ratelimit-reset`, else `retry-after`, else one minute from now; for a secondary
 * one, `retry-after`, else the reset when the limit is spent, else one minute. It is never before the reply, and a header that
 * holds no time is read as absent. `resource` is `x-ratelimit-resource`, there only when GitHub sent one. `until` is a
 * diagnostic timestamp without a margin, not a deadline for the receiving host. When present, `wait` is a duration to
 * spend after receipt, including a one-second margin. It uses the later applicable advice from this reply, comparing
 * absolute timestamps with the reply's `Date`. Without that anchor, the absolute part is best effort: numeric advice
 * still sets a minimum, and without numeric advice `wait` is absent. The client keeps its legacy wall-clock fallback
 * for errors without `wait`. Resends fit within `github.longest-wait`; the live Layer's login check at build does not wait.
 *
 * @category errors
 */
export class RateLimited extends Schema.TaggedError<
  RateLimited,
  { readonly brand: unique symbol }
>()("RateLimited", {
  operation: Schema.String,
  until: Schema.DateTimeUtc,
  wait: Schema.optionalKey(
    Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))
      .pipe(Schema.decodeTo(Schema.DurationFromMillis))
      .check(Schema.makeFilter((value) => Duration.isFinite(value) && !Duration.isNegative(value))),
  ),
  limit: Schema.Literals(["primary", "secondary"]),
  resource: Schema.optionalKey(Schema.String),
}) {}

/**
 * The service `call` sends a request through.
 *
 * **Details**
 *
 * `send` answers a request with GitHub's reply, or fails with what the service holds: `GitHubError` or `RateLimited`. The
 * live client and the fake wait out a rate limit inside `send`; a service made by hand need not. `poll` is how often `watch`
 * asks again when the watch gives no `every`. `sendGraphQL` is optional so hand-built REST services still work, and so is
 * `sendDeviceFlow`, which sends the device flow's two requests to GitHub's web host with no login.
 *
 * @category services
 */
export class GitHub extends Context.Service<
  GitHub,
  {
    readonly send: (request: Request) => Effect.Effect<Reply, GitHubError | RateLimited>;
    readonly sendGraphQL?: (
      request: GraphQLRequest,
    ) => Effect.Effect<Reply, GitHubError | RateLimited>;
    readonly sendDeviceFlow?: (
      request: DeviceFlowRequest,
    ) => Effect.Effect<Reply, GitHubError | RateLimited>;
    readonly poll: Duration.Duration;
  }
>()("@kalfa/github/GitHub") {}

/**
 * Any declared operation: the bound `call` takes, and what a test's fake is declared over.
 *
 * @category models
 */
export type AnyRoute = Route<
  RouteName,
  Schema.Constraint,
  Schema.Constraint,
  Schema.Constraint,
  "json" | "text",
  "login" | "none" | "app"
>;

/**
 * What a caller hands `call` for a declared operation: its path names, its query and its payload, each there exactly when the
 * route declared it.
 *
 * @category models
 */
export type Input<Op extends AnyRoute> =
  Op extends Route<
    infer R,
    Schema.Constraint,
    infer Q extends Schema.Constraint,
    infer P extends Schema.Constraint,
    "json" | "text",
    "login" | "none" | "app"
  >
    ? Check.Input<R, Q, P>
    : never;

/**
 * What `call` gives for a declared operation: `void` when no success was declared, the success Schema's decoded type, or an
 * `Option` of it for a route that also has a 2xx with no body.
 *
 * @category models
 */
export type Success<Op extends AnyRoute> =
  Op extends Route<
    infer R,
    infer S extends Schema.Constraint,
    Schema.Constraint,
    Schema.Constraint,
    "json" | "text",
    "login" | "none" | "app"
  >
    ? Check.Returned<R, S>
    : never;

/**
 * The services a declared operation's Schemas need.
 *
 * @category models
 */
export type Services<Op extends AnyRoute> =
  Op extends Route<
    RouteName,
    infer S extends Schema.Constraint,
    infer Q extends Schema.Constraint,
    infer P extends Schema.Constraint,
    "json" | "text",
    "login" | "none" | "app"
  >
    ? Check.Needed<Q, P, S>
    : never;

/**
 * What a call may bring beside its input: the token it is sent with, in place of the service's login. A route declared
 * `auth: "none"` sends no token, and one declared `auth: "app"` is sent as the App, so neither takes one.
 *
 * @category models
 */
export type CallOptions<Op extends AnyRoute> =
  Op extends Route<
    RouteName,
    Schema.Constraint,
    Schema.Constraint,
    Schema.Constraint,
    "json" | "text",
    infer A
  >
    ? [Extract<A, "none" | "app">] extends [never]
      ? { readonly token?: Redacted.Redacted<string> }
      : { readonly token?: never }
    : never;

// What `call` reads of its input when it knows nothing of the route's types: the three parts, each as it was given.
interface CallInput {
  readonly params?: Readonly<Record<string, wire.PathValue>>;
  readonly query?: unknown;
  readonly payload?: unknown;
}

// A key the Schema lacks is refused when encoding, and dropped when decoding: the caller reads only some fields of GitHub's.
const ENCODING = { onExcessProperty: "error" } as const;

const refuse = (op: AnyRoute, side: "input" | "answer", message: string, cause?: unknown) =>
  new GitHubError({
    operation: op.route,
    reason: new Undecodable({ side, message, ...(cause === undefined ? {} : { cause }) }),
  });

/**
 * The failure `call` gives when a route's Schema refuses its input or its answer: a `GitHubError` of the route, with an
 * `Undecodable` reason of that side, the Schema's message, and its `SchemaError` as the cause.
 *
 * **Details**
 *
 * A route that reads part of its answer in a second step, as `@kalfa/github/AccessToken`'s `read` does, fails with it too, so
 * that a refusal reads the same whichever step made it.
 *
 * @category errors
 */
export const refusedBy =
  (op: AnyRoute, side: "input" | "answer") =>
  (error: Schema.SchemaError): GitHubError =>
    refuse(op, side, error.message, error);

// What `call`, `pages` and `watch` do before they send: the checks of the input, and its encoding into the request.
const prepare = Effect.fnUntraced(function* (
  op: AnyRoute,
  given: CallInput,
  options?: { readonly token?: Redacted.Redacted<string> },
) {
  // The one place every call passes through, the live layer's and the fake's alike: a token a none route would drop is a
  // mistake in the code that called, so it dies with the route and never the token, before anything is sent.
  if (op.auth === "none" && options?.token !== undefined) {
    return yield* Effect.die(`${op.route} is declared auth: "none", so it sends no token`);
  }

  if (op.auth === "app" && options?.token !== undefined) {
    return yield* Effect.die(
      `${op.route} is declared auth: "app", so it is sent as the App and takes no token`,
    );
  }

  const filled = yield* Effect.fromResult(wire.fill(op.path, given.params ?? {})).pipe(
    Effect.mapError((message) => refuse(op, "input", message)),
  );

  // Each encoding is an Effect, since a caller's Schema may be async or need a service. What it gives is read as a `Tree`,
  // which refuses what JSON cannot hold, and then made into what is sent.
  const encoded = <S extends Schema.Constraint, A, B>(
    schema: S,
    value: S["Type"],
    shape: Schema.Codec<A>,
    send: (tree: A) => Result.Result<B, string>,
  ) =>
    Schema.encodeUnknownEffect(
      schema,
      ENCODING,
    )(value).pipe(
      Effect.flatMap((each) => Schema.decodeUnknownEffect(shape)(each)),
      Effect.mapError(refusedBy(op, "input")),
      Effect.flatMap((tree) =>
        Effect.fromResult(send(tree)).pipe(
          Effect.mapError((message) => refuse(op, "input", message)),
        ),
      ),
    );

  const query =
    op.query === undefined
      ? {}
      : yield* encoded(op.query, given.query ?? {}, wire.TreeRecord, (tree) =>
          Result.flatMap(wire.pruneObject(tree), wire.queryValues),
        );

  const body =
    op.payload === undefined || given.payload === undefined
      ? undefined
      : yield* encoded(op.payload, given.payload, wire.Tree, wire.prune);

  return {
    route: op.route,
    method: op.method,
    path: filled.path,
    params: filled.values,
    query,
    ...(body === undefined ? {} : { body }),
    auth:
      op.auth === "none"
        ? Auth.None()
        : op.auth === "app"
          ? Auth.App()
          : options?.token === undefined
            ? Auth.Login()
            : Auth.Token({ token: options.token }),
    ...(op.accept === undefined ? {} : { accept: op.accept }),
  } satisfies Request;
});

// What `call`, `pages` and `watch` do after the input is encoded: send the request, and read the reply.
const read = Effect.fnUntraced(function* (op: AnyRoute, request: Request) {
  const github = yield* GitHub;
  const reply = yield* github.send(request);

  yield* Effect.annotateCurrentSpan(
    reply.remembered === true
      ? { "http.response.status_code": 304, "kalfa.github.remembered_answer": true }
      : { "http.response.status_code": reply.status },
  );

  if (reply.status >= 200 && reply.status < 300) {
    if (op.successStatus !== undefined && reply.status !== op.successStatus) {
      return yield* refuse(op, "answer", "unexpected GitHub success status");
    }

    if (op.success === undefined) {
      if (op.successStatus !== undefined && reply.body !== "") {
        return yield* refuse(op, "answer", "unexpected GitHub success body");
      }

      return { value: undefined, headers: reply.headers };
    }

    if (op.bodiless?.includes(reply.status) === true) {
      return { value: Option.none(), headers: reply.headers };
    }

    // A text answer is read as the text it is, with no JSON step: a text that is also JSON stays a text.
    const decoded = yield* Schema.decodeUnknownEffect(
      op.body === "text" ? op.success : Schema.fromJsonString(op.success),
    )(reply.body).pipe(Effect.mapError(refusedBy(op, "answer")));

    return {
      value: op.bodiless === undefined ? decoded : Option.some(decoded),
      headers: reply.headers,
    };
  }

  if (reply.status >= 400 && reply.status < 500) {
    const said = wire.errorBody(reply.body);

    return yield* new GitHubError({
      operation: op.route,
      reason: new ClientError({
        status: reply.status,
        ...(said.message === undefined ? {} : { message: said.message }),
        ...(said.documentation_url === undefined
          ? {}
          : { documentationUrl: said.documentation_url }),
        ...(said.errors === undefined ? {} : { errors: said.errors }),
      }),
    });
  }

  if (reply.status >= 500 && reply.status < 600) {
    return yield* new GitHubError({
      operation: op.route,
      reason: new ServerError({
        status: reply.status,
        mayHaveApplied: wire.mayHaveApplied(op.method, true),
      }),
    });
  }

  return yield* refuse(
    op,
    "answer",
    `GitHub answered ${reply.status}, which this client does not read`,
  );
});

const run = (
  op: AnyRoute,
  given: CallInput,
  options?: { readonly token?: Redacted.Redacted<string> },
) =>
  inCallSpan(
    Effect.gen(function* () {
      yield* Effect.annotateCurrentSpan({
        "http.request.method": op.method,
        "kalfa.github.operation": op.route,
      });
      return (yield* read(op, yield* prepare(op, given, options))).value;
    }),
  );

/**
 * Calls a declared operation: fills its path, encodes its query and payload, sends the request through the `GitHub` service
 * and reads the answer through the success Schema.
 *
 * **When to use**
 *
 * Use to call a REST route or a native GraphQL query or mutation, from a program that has a `GitHub` Layer.
 *
 * **Details**
 *
 * A path value is encoded with `encodeURIComponent`. A key the caller left out (`undefined`) is not sent, and an explicit
 * `null` is. The call fails with `GitHubError` when the input cannot be encoded (nothing is sent then), when GitHub answers
 * with a 4xx, or when the answer cannot be read, and with `RateLimited` when the service says so. It runs in the span
 * `github.call`, with `http.request.method`, `http.response.status_code` and `kalfa.github.operation`: no path, no query and
 * no value is put in it. The span keeps its success, failure or interruption, never the value or a cause. On a rate-limited
 * reply the live client and the fake add its status. On a call that gives up on a limit, the span also keeps `kalfa.github.limit`, `kalfa.github.until` and `kalfa.github.resource` (when recognized) of the last limit; and
 * on a wait `kalfa.github.waits` (how many) and `kalfa.github.waited` (ms, from the first limit to the last resend), each there
 * only when it happened. GraphQL takes variables directly and adds only the static operation name and kind.
 *
 * @category calls
 */
// Each overload names the types of the Schemas the selected runner uses, or the REST input declared by `route`.
export const call = ((
  op: AnyRoute | GraphQL.Any,
  input: unknown,
  options?: { readonly token?: Redacted.Redacted<string> },
) =>
  // Effect supplies the declaration and its Schemas, not a second client. Only this sender owns the login and typed failures.
  GraphQL.isOperation(op)
    ? graphql.run(op, input, options)
    : run(op, input as CallInput, options)) as {
  <Op extends graphql.Operation>(
    op: Op,
    variables: GraphQL.Variables<Op>,
    options?: { readonly token?: Redacted.Redacted<string> },
  ): Effect.Effect<GraphQL.Result<Op>, GitHubError | RateLimited, GitHub | GraphQL.Services<Op>>;
  <Op extends AnyRoute>(
    op: Op,
    input: Input<Op>,
    options?: CallOptions<Op>,
  ): Effect.Effect<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>;
};

export { GraphQL } from "effect/graphql";

/**
 * What `pages` takes beside the route: nothing for one GET route with a declared answer and no 2xx without a body, and a
 * readable refusal for any other route, so the argument does not compile.
 *
 * **Details**
 *
 * Each member of a union of routes is checked on its own and the results are put together by intersection: a plain union of
 * the checks would be `unknown` as soon as one member passes, and a route that must be refused would get through. A route
 * typed over several route names, such as a widened `AnyRoute`, is refused as a whole.
 *
 * @category models
 */
export type Pageable<Op extends AnyRoute> = (
  Op extends Route<
    infer R,
    infer S extends Schema.Constraint,
    Schema.Constraint,
    Schema.Constraint,
    "json" | "text",
    "login" | "none" | "app"
  >
    ? (each: Check.Pageable<R, S>) => void
    : never
) extends (all: infer I) => void
  ? I
  : never;

// One page: its own `github.call` span, with its place in the list.
const page = (op: AnyRoute, request: Request, number: number) =>
  inCallSpan(
    Effect.gen(function* () {
      yield* Effect.annotateCurrentSpan({
        "http.request.method": op.method,
        "kalfa.github.operation": op.route,
        "kalfa.github.page": number,
      });

      return yield* read(op, request);
    }),
  );

interface Step {
  readonly request: Request;
  readonly number: number;
  /** The query of every request sent so far, written by `wire.queryKey`: a next link to one of them is a loop. */
  readonly sent: ReadonlySet<string>;
}

// The next step, or none: the link's query replaces the request's query, and the path stays the route's own. A header that
// cannot be read, and a next query this stream already sent, fail as an Undecodable answer that names no part of the header.
const following = (
  op: AnyRoute,
  step: Step,
  link: string | undefined,
): Result.Result<Option.Option<Step>, GitHubError> =>
  wire.nextQuery(link).pipe(
    Result.mapError((message) => refuse(op, "answer", message)),
    Result.flatMap((query) => {
      if (Option.isNone(query)) {
        return Result.succeed(Option.none());
      }

      const key = wire.queryKey(query.value);

      return step.sent.has(key)
        ? Result.fail(
            refuse(
              op,
              "answer",
              "GitHub's next link points back to a page this stream already read",
            ),
          )
        : Result.succeed(
            Option.some({
              request: { ...step.request, query: query.value },
              number: step.number + 1,
              sent: new Set([...step.sent, key]),
            }),
          );
    }),
  );

// The state of the stream is the next step, or the failure the page just given came with: it is raised on the next pull, so a
// page whose header cannot be read is still given to the caller before the stream fails.
const paged = (op: AnyRoute, given: CallInput) =>
  (op.method !== "GET"
    ? Stream.die(`${op.route} is not a GET, and pages would send it once per page`)
    : Stream.unwrap(
        Effect.map(prepare(op, given), (first) =>
          Stream.paginate<Step | GitHubError, unknown, GitHubError | RateLimited, unknown>(
            { request: first, number: 1, sent: new Set([wire.queryKey(first.query)]) },
            (step) =>
              Predicate.isTagged(step, "GitHubError")
                ? Effect.fail(step)
                : Effect.map(page(op, step.request, step.number), ({ value, headers }) => {
                    const next = following(op, step, headers["link"]);

                    return [
                      [value],
                      Result.isFailure(next) ? Option.some(next.failure) : next.success,
                    ] as const;
                  }),
          ),
        ),
      )
  ).pipe(
    inOutcomeStreamSpan("github.pages", {
      attributes: { "http.request.method": op.method, "kalfa.github.operation": op.route },
    }),
  );

/**
 * Reads a long list as a Stream, one element per page, following GitHub's next link until the last page.
 *
 * **When to use**
 *
 * Use to read every page of a list route, or the first few with `Stream.take`: a page is asked for only when the stream is
 * pulled, and the client sets no cap of its own.
 *
 * **Details**
 *
 * Only one GET route with a declared success and no 2xx without a body compiles; a route forced past the types dies when the stream runs,
 * naming the route, before anything is sent. The first request is the one `call` would send. After each page the `link` header
 * is read by RFC 8288, and the next request is the same request with the query of the `rel="next"` link in place of its own, on the
 * route's own path (GitHub writes `/repositories/<id>/` in its links, and the token never goes to an address GitHub wrote). No
 * header, or none with a next link, ends the stream. A page that fails fails the stream with the error `call` gives, and so does a
 * header that cannot be read, two next links, and a next link back to a query already sent. The page size is the caller's own
 * `per_page`. The stream runs in the span `github.pages`, and each page sent is a child span `github.call` with
 * `kalfa.github.page`, its place in the list from 1. Neither span keeps a value or a cause; a failed one ends failed, and a read
 * cut short ends interrupted.
 *
 * **Example** (Reading the branches of a repository, one per page)
 *
 * ```ts
 * import * as GitHub from "@kalfa/github"
 * import { Schema, Stream } from "effect"
 *
 * const ListBranches = GitHub.route("GET /repos/{owner}/{repo}/branches", {
 *   query: { per_page: Schema.Int },
 *   success: Schema.Array(Schema.Struct({ name: Schema.String }))
 * })
 *
 * export const names = GitHub.pages(ListBranches, {
 *   params: { owner: "octocat", repo: "Hello-World" },
 *   query: { per_page: 1 }
 * }).pipe(Stream.flatMap(Stream.fromIterable), Stream.map((branch) => branch.name), Stream.runCollect)
 * ```
 *
 * @category calls
 */
// SAFETY: as for `call`: `paged` reads the loose types every route has, and `Pageable` held the route to a GET.
export const pages = paged as <Op extends AnyRoute>(
  op: Op & Pageable<Op>,
  input: Input<Op>,
) => Stream.Stream<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>;

/**
 * What `watch` takes beside the route: nothing for one GET route with a declared answer, and a readable refusal for any other
 * route, so the argument does not compile.
 *
 * **Details**
 *
 * As for `Pageable`, each member of a union of routes is checked on its own and the results are put together by intersection, and a
 * route typed over several route names is refused as a whole. A route with a 2xx without a body may be watched: its answer is an
 * `Option`, and none then some is a change.
 *
 * @category models
 */
export type Watchable<Op extends AnyRoute> = (
  Op extends Route<
    infer R,
    infer S extends Schema.Constraint,
    Schema.Constraint,
    Schema.Constraint,
    "json" | "text",
    "login" | "none" | "app"
  >
    ? (each: Check.Watchable<R, S>) => void
    : never
) extends (all: infer I) => void
  ? I
  : never;

/**
 * What `watch` takes beside its input.
 *
 * @category models
 */
export interface WatchOptions {
  /** How long to wait after each read before the next one. The service's `poll` (`github.poll-interval`) when left out. */
  readonly every?: Duration.Input;
}

// One read of a watch: the same status-only span as `call`, with its place in the watch.
const readOnce = (op: AnyRoute, request: Request, place: number) =>
  inCallSpan(
    Effect.gen(function* () {
      yield* Effect.annotateCurrentSpan({
        "http.request.method": op.method,
        "kalfa.github.operation": op.route,
        "kalfa.github.read": place,
      });

      return (yield* read(op, request)).value;
    }),
  );

// The checks run once, when the stream starts and before anything is sent: the method, the interval, then the input. Each read
// after the first waits the interval from when the consumer pulls, so reads never overlap and never catch up.
const watched = (op: AnyRoute, given: CallInput, options?: WatchOptions) =>
  Stream.unwrap(
    Effect.gen(function* () {
      if (op.method !== "GET") {
        return yield* Effect.die(
          `${op.route} is not a GET, and watch would send it again and again`,
        );
      }

      const github = yield* GitHub;
      const interval = Duration.fromInput(options?.every ?? github.poll);

      if (
        Option.isNone(interval) ||
        !Duration.isPositive(interval.value) ||
        !Duration.isFinite(interval.value)
      ) {
        return yield* Effect.die(`a watch of ${op.route} needs an interval above zero and finite`);
      }

      yield* Effect.annotateCurrentSpan({
        "kalfa.github.every": Duration.toMillis(interval.value),
      });

      const request = yield* prepare(op, given);
      let place = 0;

      return Stream.fromEffectSchedule(
        Effect.suspend(() => readOnce(op, request, ++place)),
        Schedule.spaced(interval.value),
      ).pipe(Stream.changes);
    }),
  ).pipe(
    inOutcomeStreamSpan("github.watch", {
      attributes: { "http.request.method": op.method, "kalfa.github.operation": op.route },
    }),
  );

/**
 * Watches one GET: a Stream that gives its first answer at once, then each answer that differs from the one before, read again
 * every interval.
 *
 * **When to use**
 *
 * Use to follow a read while a program listens, such as a pull request's checks or a run's status. Stop it as any Stream stops:
 * `Stream.take`, `Stream.takeUntil` or interrupting the fiber that runs it.
 *
 * **Details**
 *
 * Only one GET route with a declared success compiles; a route forced past the types dies when the stream runs, naming the
 * route, before anything is sent. The interval is `every`, or the service's `poll` (`github.poll-interval`, 30 seconds) when left
 * out; one that is not above zero and finite dies the same way. The input is encoded once, as `call` encodes it. The first read
 * goes out when the stream starts; each later one waits the interval after the consumer pulls again, so a slow consumer slows the
 * reads and two reads never overlap. Two answers are the same when Effect's `Equal.equals` says their decoded values are, so a
 * field the Schema drops never makes a change. A read that fails ends the stream with the failure `call` gives. On the live Layer
 * each read goes with the tag of the last answer, and GitHub's `304` gives that answer again at no cost to the primary rate limit.
 * The stream runs in the span `github.watch`, with `kalfa.github.every` (ms), and each read is a child span `github.call` with
 * `kalfa.github.read`, its place in the watch from 1. Each span keeps its status, not a value or a failure.
 *
 * **Example** (Following a repository's default branch)
 *
 * ```ts
 * import * as GitHub from "@kalfa/github"
 * import { Schema, Stream } from "effect"
 *
 * const GetRepo = GitHub.route("GET /repos/{owner}/{repo}", {
 *   success: Schema.Struct({ default_branch: Schema.String })
 * })
 *
 * export const branches = GitHub.watch(GetRepo, { params: { owner: "octocat", repo: "Hello-World" } }, { every: "1 minute" })
 *   .pipe(Stream.map((repo) => repo.default_branch), Stream.take(2), Stream.runCollect)
 * ```
 *
 * @category calls
 */
// SAFETY: as for `call` and `pages`: `watched` reads the loose types every route has, and `Watchable` held the route to a GET.
export const watch = watched as <Op extends AnyRoute>(
  op: Op & Watchable<Op>,
  input: Input<Op>,
  options?: WatchOptions,
) => Stream.Stream<Success<Op>, GitHubError | RateLimited, GitHub | Services<Op>>;

/**
 * What the live Layer logs in as: `Login.Token` holds a plain token, `Login.Injected` holds none (the app's HTTP client adds the
 * credential), `Login.App` the App, and `Login.Installation` one installation of it.
 *
 * @category models
 */
export * as Login from "./Login.ts";
