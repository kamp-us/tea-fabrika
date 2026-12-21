/**
 * The fake GitHub for a caller's tests: a Layer of the `GitHub` service that answers in GitHub's own JSON, so the caller's real
 * decoding runs.
 *
 * **Details**
 *
 * A test module holds a Layer here, since the caller's tests provide it where the live Layer would go. `answer` and `refuse`
 * make the answers, and `layer` finds the first one whose route text is the request's. A request no answer covers dies,
 * naming the route: a test that forgot to declare it has a bug, and a 404 would let it pass as a "not found" case. `httpClient`
 * takes the same answers one level down, as the HTTP client under the live Layer, so the login runs for real.
 */
import { Duration, Effect, Layer, Option, Redacted, Schema } from "effect";
import { KeyFormat, SecureRandom, Signature } from "effect/crypto";
import { GraphQL } from "effect/graphql";
import { HttpClient, type HttpClientRequest, HttpClientResponse } from "effect/http";

import * as GitHub from "./GitHub.ts";
import type * as Check from "./internal/Check.ts";
import * as device from "./internal/device.ts";
import type { Operation } from "./internal/graphql.ts";
import * as limit from "./internal/limit.ts";
import * as wire from "./internal/wire.ts";

/** The reply's content type: GitHub's JSON. */
const HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

/** A text route's content type: GitHub answers `/zen` in plain text. */
const TEXT_HEADERS = { "content-type": "text/plain; charset=utf-8" } as const;

/** How often a watch asks again, when a test says nothing: the protocol's default poll interval. */
const POLL = "30 seconds";

/** How long one request may wait out a rate limit, when a test says nothing: `github.longest-wait`'s default. */
const LONGEST_WAIT = "15 minutes";

type OperationRoute<Op extends GitHub.AnyRoute> =
  Op extends GitHub.Route<
    infer R,
    Schema.Constraint,
    Schema.Constraint,
    Schema.Constraint,
    "json" | "text",
    "login" | "none" | "app"
  >
    ? R
    : never;

type OperationBody<Op extends GitHub.AnyRoute> =
  Op extends GitHub.Route<
    GitHub.RouteName,
    Schema.Constraint,
    Schema.Constraint,
    Schema.Constraint,
    infer B,
    "login" | "none" | "app"
  >
    ? B
    : never;

/**
 * What a fake's `f` is handed of the request: the values that filled the path, the query, and the body, each as the Request
 * carried it, which is its encoded form (a number a Schema reads from text is the text).
 *
 * @category models
 */
export interface Asked<Op extends GitHub.AnyRoute> {
  readonly params: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, GitHub.QueryValue>>;
  /** The encoded payload, or `undefined` when the request carried no body. */
  readonly payload: Op extends GitHub.Route<
    infer R,
    Schema.Constraint,
    Schema.Constraint,
    infer P extends Schema.Constraint,
    "json" | "text",
    "login" | "none" | "app"
  >
    ? Check.AskedBody<P, R>
    : never;
}

/**
 * What a fake's `f` may answer with the 2xx status `Status`: `undefined` exactly when that status has no body, and otherwise
 * part of the description's answer, with every key optional at every depth and no key the description lacks (any JSON for a
 * route whose answer is checked at run time only).
 *
 * @category models
 */
export type Answered<Op extends GitHub.AnyRoute, Status extends number = 200> = Check.Faked<
  OperationRoute<Op>,
  Status,
  OperationBody<Op>
>;

/**
 * The status option of `answer`: required when 200 is not one of the route's 2xx statuses, and exactly those statuses.
 *
 * @category models
 */
export type StatusOption<Op extends GitHub.AnyRoute> = Check.StatusOption<OperationRoute<Op>>;

type GivenStatus<Option> = Option extends readonly [{ readonly status: infer S extends number }]
  ? S
  : 200;

type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

type ToNumber<S> = S extends `${infer N extends number}` ? N : never;

/**
 * A status of GitHub's 4xx answers, 400 to 499.
 *
 * @category models
 */
export type Status4xx = ToNumber<`4${Digit}${Digit}`>;

/**
 * One fake answer: the route text it covers, and how it replies to a request for it.
 *
 * @category models
 */
export interface Answer {
  readonly route: GitHub.RouteName;
  readonly reply: (request: GitHub.Request) => GitHub.Reply;
}

/** One fake answer for an exact GraphQL declaration. */
export interface GraphQLAnswer {
  readonly name: string;
  readonly kind: "query" | "mutation";
  readonly document: string;
  readonly reply: (request: GitHub.GraphQLRequest) => GitHub.Reply;
}

/**
 * The fake's answer for the device flow's two requests.
 *
 * @category models
 */
export interface DeviceFlowAnswer {
  readonly deviceFlow: (request: GitHub.DeviceFlowRequest) => GitHub.Reply;
}

/**
 * A fake answer for the device flow: `f` is called once per request, the code request and each poll, and its `body` goes back as
 * JSON with its `status`, 200 unless given.
 *
 * **When to use**
 *
 * Use to test a caller of `GitHub.Login.deviceFlow`, in the list `layer` takes: script GitHub's answers in its own JSON, such as
 * `{ error: "authorization_pending" }` and then `{ access_token: "..." }`, and the flow's real reading runs.
 *
 * **Details**
 *
 * The flow waits between polls on the Clock, so a test on `TestClock` moves it. A 429 is a rate limit, waited out as `layer`'s
 * other answers are.
 *
 * @category constructors
 */
export const answerDeviceFlow = (
  f: (asked: GitHub.DeviceFlowRequest) => { readonly status?: number; readonly body: Schema.Json },
): DeviceFlowAnswer => ({
  deviceFlow: (request) => {
    const { status, body } = f(request);

    return { status: status ?? 200, headers: HEADERS, body: JSON.stringify(body) };
  },
});

/**
 * A fake answer for a route: `f`'s value written as JSON text, with status 200 or the status given.
 *
 * **When to use**
 *
 * Use to answer a request for a declared operation, in the list `layer` takes.
 *
 * **Details**
 *
 * `f` is handed what the request carried, and may answer with fields the caller's Schema does not read, as GitHub does: the
 * caller's decoding drops them. A field the description's answer lacks does not compile. A value of `undefined` makes an empty
 * body, for a route that answers a status with none. For GraphQL, `f` receives the calling operation's encoded JSON variables and returns a raw JSON envelope.
 *
 * @category constructors
 */
export const answer = ((
  op: GitHub.AnyRoute | Operation,
  f: (asked: unknown) => unknown,
  ...options: ReadonlyArray<{ readonly status?: number }>
): Answer | GraphQLAnswer => {
  if (GraphQL.isOperation(op)) {
    return {
      name: op.name,
      kind: op.kind,
      document: op.document,
      reply: (request: GitHub.GraphQLRequest) => ({
        status: 200,
        headers: HEADERS,
        body: JSON.stringify(f(request.body.variables)),
      }),
    };
  }

  return {
    route: op.route,
    reply: (request: GitHub.Request) => {
      const [given] = options;
      const value = f({ params: request.params, query: request.query, payload: request.body });
      const text = op.body === "text";

      return {
        status: given?.status ?? 200,
        headers: text ? TEXT_HEADERS : HEADERS,
        // A text route's value is the body as it is; any other is written as JSON.
        body: value === undefined ? "" : text ? String(value) : JSON.stringify(value),
      };
    },
  };
  // REST names the route’s encoded input; GraphQL reports the JSON object the matched call actually sent.
}) as {
  (op: Operation, f: (variables: Schema.JsonObject) => Schema.Json): GraphQLAnswer;
  <
    Op extends GitHub.AnyRoute,
    const Option extends StatusOption<Op>,
    const A extends Answered<Op, GivenStatus<Option>>,
  >(
    op: Op,
    f: (asked: Asked<Op>) => A & Check.ExactFake<OperationRoute<Op>, A>,
    ...options: Option
  ): Answer;
};

/**
 * A fake 4xx answer for a route, as GitHub's error body says it.
 *
 * **Details**
 *
 * The reply goes through `call`'s real reading, so a test sees the `ClientError` a caller would. Each field given is in the
 * body, and each left out is not. A 429, or a 403 whose message names a secondary rate limit, is a rate limit, as the live
 * client reads it: the fake waits it out on the Clock and asks again, as the live client does, and fails as `RateLimited` only
 * past `layer`'s `longestWait`. A refusal answers the same each time, so give `longestWait: "0 seconds"` to fail at once.
 *
 * @category constructors
 */
export const refuse = (
  op: GitHub.AnyRoute,
  said: {
    readonly status: Status4xx;
    readonly message?: string;
    readonly documentation_url?: string;
    readonly errors?: string | ReadonlyArray<Schema.Json>;
  },
): Answer => {
  const { status, ...body } = said;

  return {
    route: op.route,
    reply: () => ({ status, headers: HEADERS, body: JSON.stringify(body) }),
  };
};

/**
 * A `GitHub` Layer that picks the first exact match: route text for REST, or name, kind and document for GraphQL.
 *
 * **When to use**
 *
 * Use as a caller's test Layer, in place of the live one.
 *
 * **Details**
 *
 * The answer is found in the list, in order, never by a record lookup. A request no answer covers dies, naming the route; a
 * device flow request with no `answerDeviceFlow` in the list dies naming the device flow.
 * A limited reply follows the live client's {@link GitHub.RateLimited} `wait` contract, including the best-effort fallback.
 * The fake asks again only if the delay fits the remaining `longestWait` budget (15 minutes by default, like
 * `github.longest-wait`; `"0 seconds"` fails at once). A test whose answer limits waits on `TestClock`, so it moves the
 * clock or gives `longestWait: "0 seconds"`. `poll` is how often a watch asks again: 30 seconds by default.
 *
 * @category layers
 */
export const layer = (
  answers: ReadonlyArray<Answer | GraphQLAnswer | DeviceFlowAnswer>,
  options?: { readonly poll?: Duration.Input; readonly longestWait?: Duration.Input },
): Layer.Layer<GitHub.GitHub> => {
  const longest = Duration.fromInputUnsafe(options?.longestWait ?? LONGEST_WAIT);

  return Layer.succeed(GitHub.GitHub, {
    send: (request) => {
      const found = answers.find(
        (each): each is Answer => "route" in each && each.route === request.route,
      );

      // Each try calls the answer again, so an answer can limit, then answer; one that throws dies with what it threw.
      return found === undefined
        ? Effect.die(
            `no fake answer covers ${request.route}: declare one with GitHubTest.answer or GitHubTest.refuse`,
          )
        : limit.sending(
            Effect.sync(() => found.reply(request)).pipe(
              Effect.flatMap((reply) => limit.pass(request.route, reply)),
            ),
            request.singleAttempt ? Duration.zero : longest,
          );
    },
    sendGraphQL: (request) => {
      const found = answers.find(
        (each): each is GraphQLAnswer =>
          "name" in each &&
          each.name === request.name &&
          each.kind === request.kind &&
          each.document === request.body.query,
      );

      return found === undefined
        ? Effect.die(`no fake answer covers ${request.name}: declare one with GitHubTest.answer`)
        : limit.sending(
            Effect.sync(() => found.reply(request)).pipe(
              Effect.flatMap((reply) => limit.pass(request.name, reply)),
            ),
            longest,
          );
    },
    sendDeviceFlow: (request) => {
      const found = answers.find((each): each is DeviceFlowAnswer => "deviceFlow" in each);
      const operation = device.routeOf(request);

      return found === undefined
        ? Effect.die(
            "no fake answer covers the device flow: declare one with GitHubTest.answerDeviceFlow",
          )
        : limit.sending(
            Effect.sync(() => found.deviceFlow(request)).pipe(
              Effect.flatMap((reply) => limit.pass(operation, reply)),
            ),
            longest,
            device.deadlineOf(request),
          );
    },
    poll: Duration.fromInputUnsafe(options?.poll ?? POLL),
  });
};

/**
 * A fake answer for a list route: a list of pages, each part of the description's answer, with GitHub's `link` header written
 * between them.
 *
 * **When to use**
 *
 * Use to test a caller of `GitHub.pages` over several pages, in the list `layer` takes.
 *
 * **Details**
 *
 * Page k of `list` answers a request whose `page` query is k (a request with no `page` is page 1). Each page but the last carries
 * a `link` header with `rel="next"` and `rel="last"`, and each page after the first `rel="prev"` and `rel="first"`, each the
 * request's path and query with `page` set, under `https://api.github.com`, as GitHub writes them. A request for a page past the
 * end dies, naming the route and the page. The list holds at least one page, since GitHub answers an empty list with one page of
 * `[]`. A route that is not one GET route with a declared answer, a widened one included, does not compile, and a key the description's answer lacks does not
 * either, at any depth. A plain `answer` on a list route sends no `link` header, so `GitHub.pages` reads it as one page.
 *
 * @category constructors
 */
export const pages = <
  Op extends GitHub.AnyRoute,
  const L extends readonly [Answered<Op>, ...Array<Answered<Op>>],
>(
  op: Op & GitHub.Pageable<Op>,
  list: L & { readonly [K in keyof L]: Check.ExactFake<OperationRoute<Op>, L[K]> },
): Answer => ({
  route: op.route,
  reply: (request) => {
    const given = request.query["page"];
    const number = given === undefined ? 1 : Number(given);

    if (!Number.isInteger(number) || number < 1 || number > list.length) {
      throw new Error(`the fake list of ${op.route} has no page ${String(given)}`);
    }

    const written = (target: number, rel: string): string => {
      const params = new URLSearchParams();

      for (const [key, value] of Object.entries(request.query)) {
        if (key !== "page") {
          for (const each of Array.isArray(value) ? value : [value]) {
            params.append(key, String(each));
          }
        }
      }

      params.set("page", String(target));

      return `<https://api.github.com${request.path}?${params.toString()}>; rel="${rel}"`;
    };

    const links = [
      ...(number < list.length ? [written(number + 1, "next"), written(list.length, "last")] : []),
      ...(number > 1 ? [written(number - 1, "prev"), written(1, "first")] : []),
    ];

    return {
      status: 200,
      headers: { ...HEADERS, ...(links.length === 0 ? {} : { link: links.join(", ") }) },
      body: JSON.stringify(list[number - 1]),
    };
  },
});

// ---- the stand-in for the HTTP client

/** GitHub's address when a test gives none: `github.api-url`'s default. */
const API_URL = "https://api.github.com";

/** The media type the live client asks for when a route declares none. */
const DEFAULT_ACCEPT = "application/vnd.github+json";

/** What GitHub answers a JWT it does not take: 401, in its own words. */
const UNAUTHORIZED = JSON.stringify({
  message: "A JSON web token could not be decoded",
  documentation_url: "https://docs.github.com/rest",
});

/**
 * The App whose JWTs `httpClient` takes: its id, and the public half of its key as SPKI PEM text.
 *
 * @category models
 */
export interface App {
  readonly appId: number;
  readonly publicKey: string;
}

/**
 * What `httpClient` gives: the Layer that goes where `FetchHttpClient.layer` would, and what it was sent.
 *
 * @category models
 */
export interface Client {
  readonly layer: Layer.Layer<HttpClient.HttpClient>;
  /** Every request it read, in order, refused ones included: a copy each time. */
  readonly sent: () => ReadonlyArray<GitHub.Request>;
}

/** A JWT's header, as far as the stand-in reads it: RS256 is the one algorithm an App signs with. */
const JwtHeader = Schema.fromJsonString(Schema.Struct({ alg: Schema.Literal("RS256") }));

/** A JWT's claims, as far as the stand-in reads them: the App that signed it, as a number or its text. */
const JwtClaims = Schema.fromJsonString(
  Schema.Struct({ iss: Schema.Union([Schema.Finite, Schema.String]) }),
);

/** A JWT's three parts, read: each refuses what is not base64url of what it should hold. */
const Jwt = Schema.Tuple([
  Schema.StringFromBase64Url.pipe(Schema.decodeTo(JwtHeader)),
  Schema.StringFromBase64Url.pipe(Schema.decodeTo(JwtClaims)),
  Schema.Uint8ArrayFromBase64Url,
]);

/** The method of a route text: the word before its one space. */
const methodOf = (route: GitHub.RouteName): string => route.slice(0, route.indexOf(" "));

/** The path template of a route text: what follows its one space. */
const templateOf = (route: GitHub.RouteName): string => route.slice(route.indexOf(" ") + 1);

/** The method as `GitHub.Request` holds it: one of the five the description uses. */
const isMethod = Schema.is(GitHub.Method);

/** A request's body as text, empty for none: the live client sends JSON as bytes, and a GET sends none. */
const bodyText = (
  request: HttpClientRequest.HttpClientRequest,
  route: string,
): Effect.Effect<string> => {
  const body = request.body;

  return body._tag === "Empty"
    ? Effect.succeed("")
    : body._tag === "Uint8Array"
      ? Effect.succeed(body.text ?? new TextDecoder().decode(body.body))
      : Effect.die(
          `the body sent for ${route} is a ${body._tag} body, and the stand-in reads only bytes`,
        );
};

/** The answer for a method and a path: the most concrete template that matches, and the first in the list on a tie. */
const answerFor = (answers: ReadonlyArray<Answer>, method: string, path: string) =>
  answers
    .filter((each) => methodOf(each.route) === method)
    .flatMap((each) =>
      Option.match(wire.match(templateOf(each.route), path), {
        onNone: () => [],
        onSome: (params) => [{ answer: each, params }],
      }),
    )
    // `toSorted` is stable, so a tie keeps the list order.
    .toSorted((a, b) =>
      wire.compareConcrete(templateOf(a.answer.route), templateOf(b.answer.route)),
    )
    .at(0);

/**
 * A stand-in for the HTTP client the live Layer sends through: it reads each request back into a `GitHub.Request`, answers it
 * with the answer for its route, and keeps what it was sent.
 *
 * **When to use**
 *
 * Use where `FetchHttpClient.layer` goes, under `GitHubLive.layer`, to test a caller below the login: the live client and
 * auth-app run for real, and the answers are the ones `layer` takes.
 *
 * **Details**
 *
 * A request must be for `apiUrl` (`https://api.github.com` unless given): its origin, and a path under its path. The rest of the
 * path is matched against every answer of the request's method, and the most concrete template wins (`/user/repos` before
 * `/user/{account_id}`), the first in the list on a tie. A request outside `apiUrl`, or one no answer covers, dies naming its
 * method or origin and its path, never a header. The answer is handed a `GitHub.Request` whose `route` is its own, whose `params`
 * and `query` are texts (a `k[]` key is the list under `k`), and whose `auth` is `Token` with the bearer text sent, or `None`.
 * With `app` given, a bearer that is a JWT (two dots) must be RS256, signed by the App's key and name its id as `iss`, or GitHub's
 * 401 comes back and the answer is not run; any other bearer is not checked, and no JWT's time is. The stand-in waits out no rate
 * limit and follows no redirect: the live client above it does both. Its Layer needs nothing, and dies when it is built if
 * `app.publicKey` is not an RSA public key.
 *
 * @category layers
 */
export const httpClient = (
  answers: ReadonlyArray<Answer>,
  options?: {
    /** GitHub's address, as `github.api-url` says it. `https://api.github.com` when not given. */
    readonly apiUrl?: string;
    /** When given, every JWT must verify with this key and name this App, or GitHub's 401 comes back. */
    readonly app?: App;
  },
): Client => {
  const sent: Array<GitHub.Request> = [];
  const address = options?.apiUrl ?? API_URL;
  const api = new URL(address);
  const apiPath = api.pathname.replace(/\/+$/u, "");

  const layer = Layer.effect(
    HttpClient.HttpClient,
    Effect.gen(function* () {
      const signature = yield* Signature.Signature;
      const app = options?.app;
      const publicKey =
        app === undefined
          ? undefined
          : yield* KeyFormat.decodePublic(
              KeyFormat.pem(KeyFormat.spki),
              Signature.rsaPkcs1v15Sha256,
              app.publicKey,
            ).pipe(
              Effect.catch(() =>
                Effect.die(
                  "the app.publicKey option of GitHubTest.httpClient is not an RSA public key in SPKI PEM text",
                ),
              ),
            );

      /** Whether a JWT is one the App signed: RS256, its id as `iss`, and a signature its key verifies. */
      const signedByApp = (jwt: string): Effect.Effect<boolean> => {
        const parts = jwt.split(".");
        const read = Schema.decodeUnknownOption(Jwt)(parts);

        if (app === undefined || publicKey === undefined || Option.isNone(read)) {
          return Effect.succeed(false);
        }

        const [, claims, signed] = read.value;

        return String(claims.iss) !== String(app.appId)
          ? Effect.succeed(false)
          : signature
              .verify(
                publicKey,
                signed,
                new TextEncoder().encode(`${parts[0] ?? ""}.${parts[1] ?? ""}`),
              )
              .pipe(Effect.orDie);
      };

      return HttpClient.make((request, url) =>
        Effect.gen(function* () {
          const path = url.pathname;
          const inside =
            url.origin === api.origin && (path === apiPath || path.startsWith(`${apiPath}/`));

          if (!inside) {
            return yield* Effect.die(
              `the stand-in GitHub got a request for ${url.origin}${path}, outside ${address}`,
            );
          }

          const rest = path.slice(apiPath.length);
          const found = answerFor(answers, request.method, rest);

          if (found === undefined || !isMethod(request.method)) {
            return yield* Effect.die(
              `no answer covers ${request.method} ${rest}: declare one with GitHubTest.answer or GitHubTest.refuse`,
            );
          }

          const text = yield* bodyText(request, found.answer.route);
          const body =
            text === ""
              ? undefined
              : yield* Effect.try({
                  try: (): Schema.Json => JSON.parse(text),
                  catch: () => `the body sent for ${found.answer.route} is not JSON`,
                }).pipe(Effect.orDie);
          const bearer = /^Bearer (.+)$/u.exec(request.headers["authorization"] ?? "")?.[1];
          const accept = request.headers["accept"];

          const read: GitHub.Request = {
            route: found.answer.route,
            method: request.method,
            path: rest,
            params: found.params,
            query: wire.readQuery(url.searchParams),
            ...(body === undefined ? {} : { body }),
            auth:
              bearer === undefined
                ? GitHub.Auth.None()
                : GitHub.Auth.Token({ token: Redacted.make(bearer) }),
            ...(accept === undefined || accept === DEFAULT_ACCEPT ? {} : { accept }),
          };

          sent.push(read);

          // Only a JWT is checked: GitHub's tokens have no dot.
          const refused =
            app !== undefined &&
            bearer !== undefined &&
            bearer.split(".").length === 3 &&
            !(yield* signedByApp(bearer));

          const reply: GitHub.Reply = refused
            ? { status: 401, headers: HEADERS, body: UNAUTHORIZED }
            : yield* Effect.sync(() => found.answer.reply(read));

          return HttpClientResponse.fromWeb(
            request,
            new Response(reply.body === "" ? null : reply.body, {
              status: reply.status,
              headers: reply.headers,
            }),
          );
        }),
      );
    }),
  ).pipe(Layer.provide(Signature.layerWebCrypto), Layer.provide(SecureRandom.layerWebCrypto));

  return { layer, sent: () => [...sent] };
};
