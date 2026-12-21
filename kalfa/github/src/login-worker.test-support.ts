// The Worker W1, W2 and W8 (Login.integration.test.ts) talk to: it logs in as the App or as an installation over the fake GitHub of
// `TestGitHub.ts`, with the key the test sends it, calls one route, and answers with what the fake was sent, or with how the
// login failed. At `/login` it checks no JWT itself: the test does that in Node, with the key's public half. At `/live` (W8) the
// live Layer sends over `GitHubTest.httpClient`, which checks each JWT with the public half the test sent, on WebCrypto. It is a
// plain module Worker, bundled by Alchemy and run by workerd with no Node compatibility, so it imports `effect`,
// `@octokit/auth-app` and this package's own modules, and nothing of Node's.
import { Cause, Effect, Layer, Option, Predicate, Redacted, Schema } from "effect";

import * as GitHub from "./GitHub.ts";
import * as GitHubLive from "./GitHubLive.ts";
import { logIn } from "./internal/login.ts";
import { Answer, Ask, type Seen, WORKER_TOKEN } from "./login-wire.test-support.ts";
import * as Login from "./Login.ts";
import * as Settings from "./Settings.ts";
import * as GitHubTest from "./TestGitHub.ts";

/** The login route the Worker calls once the login is made. */
const GetRepo = GitHub.route("GET /repos/{owner}/{repo}", {
  success: Schema.Struct({ id: Schema.Int }),
});

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

const answers: ReadonlyArray<GitHubTest.Answer> = [
  {
    route: "GET /app",
    reply: () => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify({ id: 1 }) }),
  },
  {
    route: "POST /app/installations/{installation_id}/access_tokens",
    reply: () => ({
      status: 201,
      headers: JSON_HEADERS,
      body: JSON.stringify({ token: WORKER_TOKEN, expires_at: "2026-12-01T00:00:00Z" }),
    }),
  },
  {
    route: GetRepo.route,
    reply: () => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify({ id: 7 }) }),
  },
];

const seenOf = (request: GitHub.Request): typeof Seen.Type => ({
  route: request.route,
  path: request.path,
  ...(request.body === undefined ? {} : { body: request.body }),
  ...(request.auth._tag === "Token" ? { token: Redacted.value(request.auth.token) } : {}),
});

/** The failure, as plain fields: the reason's tag, and for a LoginFailed its login, its cause's tag and a KeyRefused's message. */
const failureOf = (
  error: GitHub.GitHubError | GitHub.RateLimited,
): NonNullable<typeof Answer.Type.failure> => {
  if (Predicate.isTagged(error, "RateLimited")) {
    return { operation: error.operation, reason: "RateLimited" };
  }

  const reason = error.reason;

  if (!Predicate.isTagged(reason, "LoginFailed")) {
    return { operation: error.operation, reason: reason._tag };
  }

  const cause = reason.cause;

  return {
    operation: error.operation,
    reason: reason._tag,
    login: reason.login,
    ...(Predicate.hasProperty(cause, "_tag") && Predicate.isString(cause._tag)
      ? { cause: cause._tag }
      : {}),
    ...(Predicate.hasProperty(cause, "status") && Predicate.isNumber(cause.status)
      ? { status: cause.status }
      : {}),
    ...(Predicate.isTagged(cause, "KeyRefused") &&
    Predicate.hasProperty(cause, "message") &&
    Predicate.isString(cause.message)
      ? { message: cause.message }
      : {}),
  };
};

/** The login the test asked for. */
const loginOf = (ask: typeof Ask.Type) => {
  const key = Redacted.make(ask.key);

  return ask.kind === "app"
    ? new Login.App({ appId: ask.appId, key })
    : new Login.Installation({
        appId: ask.appId,
        key,
        installationId: ask.installationId,
        ...(ask.repositories === undefined ? {} : { repositories: ask.repositories }),
        ...(ask.permissions === undefined ? {} : { permissions: ask.permissions }),
      });
};

/** The settings the live Layer reads, through their own Schemas. */
const settings: Settings.Values = {
  apiUrl: Schema.decodeUnknownSync(Settings.ApiUrl)("https://api.github.com"),
  webUrl: Schema.decodeUnknownSync(Settings.WebUrl)("https://github.com"),
  pollInterval: Schema.decodeUnknownSync(Settings.PollInterval)("30 seconds"),
  redirects: Schema.decodeUnknownSync(Settings.Redirects)(20),
  longestWait: Schema.decodeUnknownSync(Settings.LongestWait)("0 seconds"),
  rememberedAnswers: Option.getOrThrow(Settings.rememberedAnswers.default),
};

/** W8: logs in as asked with the live Layer over the stand-in HTTP client, which checks each JWT, and calls the login route. */
const live = (ask: typeof Ask.Type) =>
  Effect.gen(function* () {
    const client = GitHubTest.httpClient(
      answers,
      ask.publicKey === undefined ? {} : { app: { appId: ask.appId, publicKey: ask.publicKey } },
    );

    const failed = yield* GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } }).pipe(
      Effect.provide(
        GitHubLive.layer({ login: loginOf(ask), settings }).pipe(Layer.provide(client.layer)),
      ),
      Effect.flip,
      Effect.option,
    );
    const seen = client.sent().map(seenOf);

    return Option.match(failed, {
      onNone: () => ({ seen }),
      onSome: (error) => ({ seen, failure: failureOf(error) }),
    }) satisfies typeof Answer.Type;
  });

/** Logs in as asked over the fake, calls the login route, and answers with what happened. */
const answer = (ask: typeof Ask.Type) =>
  Effect.gen(function* () {
    const fake = yield* Effect.provide(GitHub.GitHub, GitHubTest.layer(answers));
    const seen: Array<typeof Seen.Type> = [];
    const login = loginOf(ask);

    const failed = yield* logIn(login, {
      poll: fake.poll,
      send: (request) =>
        Effect.suspend(() => {
          seen.push(seenOf(request));

          return fake.send(request);
        }),
    }).pipe(
      Effect.flatMap((service) =>
        Effect.provideService(
          GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } }),
          GitHub.GitHub,
          service,
        ),
      ),
      Effect.flip,
      Effect.option,
    );

    return Option.match(failed, {
      onNone: () => ({ seen }),
      onSome: (error) => ({ seen, failure: failureOf(error) }),
    }) satisfies typeof Answer.Type;
  });

const AskText = Schema.fromJsonString(Ask);

const AnswerText = Schema.fromJsonString(Answer);

/** A POST carries the ask, to `/live` for W8 and to `/login` for W1 and W2; any other request is the readiness probe. */
const respond = (request: Request) =>
  request.method !== "POST"
    ? Effect.succeed(new Response("ready"))
    : Effect.tryPromise(() => request.text()).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(AskText)),
        Effect.flatMap((ask) =>
          new URL(request.url).pathname === "/live" ? live(ask) : answer(ask),
        ),
        Effect.flatMap(Schema.encodeEffect(AnswerText)),
        Effect.map((body) => new Response(body, { headers: JSON_HEADERS })),
        Effect.catchCause((cause) =>
          Effect.succeed(new Response(Cause.pretty(cause), { status: 500 })),
        ),
      );

export default {
  // An edge: workerd calls `fetch` and waits on the Promise it answers.
  fetch: (request: Request): Promise<Response> => Effect.runPromise(respond(request)),
};
