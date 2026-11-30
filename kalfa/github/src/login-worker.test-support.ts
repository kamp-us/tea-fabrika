// The Worker W1 and W2 (Login.integration.test.ts) talk to: it logs in as the App or as an installation over the fake GitHub of
// `TestGitHub.ts`, with the key the test sends it, calls one route, and answers with what the fake was sent, or with how the
// login failed. It checks no JWT itself: the test does that in Node, with the key's public half. It is a plain module Worker,
// bundled by Alchemy and run by workerd with no Node compatibility, so it imports `effect`, `@octokit/auth-app` and this
// package's own modules, and nothing of Node's.
import { Cause, Effect, Option, Predicate, Redacted, Schema } from "effect";
import * as GitHub from "./GitHub.ts";
import { logIn, type Sent } from "./internal/login.ts";
import { Answer, Ask, type Seen, WORKER_TOKEN } from "./login-wire.test-support.ts";
import * as Login from "./Login.ts";
import * as GitHubTest from "./TestGitHub.ts";

/** The login route the Worker calls once the login is made. */
const GetRepo = GitHub.route("GET /repos/{owner}/{repo}", { success: Schema.Struct({ id: Schema.Int }) });

const JSON_HEADERS = { "content-type": "application/json; charset=utf-8" } as const;

const answers: ReadonlyArray<GitHubTest.Answer> = [
  { route: "GET /app", reply: () => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify({ id: 1 }) }) },
  {
    route: "POST /app/installations/{installation_id}/access_tokens",
    reply: () => ({
      status: 201,
      headers: JSON_HEADERS,
      body: JSON.stringify({ token: WORKER_TOKEN, expires_at: "2026-12-01T00:00:00Z" }),
    }),
  },
  { route: GetRepo.route, reply: () => ({ status: 200, headers: JSON_HEADERS, body: JSON.stringify({ id: 7 }) }) },
];

const seenOf = (request: Sent): typeof Seen.Type => ({
  route: request.route,
  path: request.path,
  ...(request.body === undefined ? {} : { body: request.body }),
  ...(request.auth._tag === "Token" ? { token: Redacted.value(request.auth.token) } : {}),
});

/** The failure, as plain fields: the reason's tag, and for a LoginFailed its login, its cause's tag and a KeyRefused's message. */
const failureOf = (error: GitHub.GitHubError | GitHub.RateLimited): NonNullable<typeof Answer.Type.failure> => {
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
    ...(Predicate.hasProperty(cause, "_tag") && Predicate.isString(cause._tag) ? { cause: cause._tag } : {}),
    ...(Predicate.isTagged(cause, "KeyRefused") &&
    Predicate.hasProperty(cause, "message") &&
    Predicate.isString(cause.message)
      ? { message: cause.message }
      : {}),
  };
};

/** Logs in as asked over the fake, calls the login route, and answers with what happened. */
const answer = (ask: typeof Ask.Type) =>
  Effect.gen(function* () {
    const fake = yield* Effect.provide(GitHub.GitHub, GitHubTest.layer(answers));
    const seen: Array<typeof Seen.Type> = [];
    const key = Redacted.make(ask.key);

    const login =
      ask.kind === "app"
        ? new Login.App({ appId: ask.appId, key })
        : new Login.Installation({
            appId: ask.appId,
            key,
            installationId: ask.installationId,
            ...(ask.repositories === undefined ? {} : { repositories: ask.repositories }),
            ...(ask.permissions === undefined ? {} : { permissions: ask.permissions }),
          });

    const failed = yield* logIn(login, {
      poll: fake.poll,
      send: (request) =>
        Effect.suspend(() => {
          seen.push(seenOf(request));

          return fake.send(request);
        }),
    }).pipe(
      Effect.flatMap((service) =>
        Effect.provideService(GitHub.call(GetRepo, { params: { owner: "o", repo: "r" } }), GitHub.GitHub, service),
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

/** A POST carries the ask; any other request is the readiness probe. */
const respond = (request: Request) =>
  request.method !== "POST"
    ? Effect.succeed(new Response("ready"))
    : Effect.tryPromise(() => request.text()).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(AskText)),
        Effect.flatMap(answer),
        Effect.flatMap(Schema.encodeEffect(AnswerText)),
        Effect.map((body) => new Response(body, { headers: JSON_HEADERS })),
        Effect.catchCause((cause) => Effect.succeed(new Response(Cause.pretty(cause), { status: 500 }))),
      );

// oxlint-disable-next-line import/no-default-export -- workerd loads a module Worker by its default export
export default {
  // An edge: workerd calls `fetch` and waits on the Promise it answers.
  fetch: (request: Request): Promise<Response> => Effect.runPromise(respond(request)),
};
