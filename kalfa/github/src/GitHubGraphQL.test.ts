import { expect, it } from "@effect/vitest";
import {
  Cause,
  Clock,
  Duration,
  Effect,
  Exit,
  Layer,
  Redacted,
  Schema,
  SchemaGetter,
  SchemaIssue,
} from "effect";
import { GraphQL, GraphQLMiddleware } from "effect/graphql";
import { FetchHttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import {
  failure,
  checkCallCompletion,
  recordedRun,
  refusedInput,
  reasonHeld,
  SEED,
  spanText,
  tokenForms,
  untyped,
  word,
  Zen,
} from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { AddStar, ReadNode } from "./GitHubGraphQL.test-support.ts";
import { liveSettings } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import { atStart, keyAt, SKEW_TEXTS, START, tokenOk } from "./Login.test-support.ts";
import * as GitHubTest from "./TestGitHub.ts";

const data = { node: { id: "42" } };
const good = JSON.stringify({ data });

const live = <A, E>(
  program: Effect.Effect<A, E, GitHub.GitHub>,
  options: {
    readonly apiUrl?: string;
    readonly longestWait?: string;
    readonly token?: string;
    readonly body?: string;
    readonly status?: number;
    readonly headers?: HeadersInit;
    readonly lost?: string;
  },
) =>
  Effect.gen(function* () {
    const sent: Array<Request> = [];
    const times: Array<number> = [];
    const clock = yield* Clock.Clock;
    const fetch: typeof globalThis.fetch = async (input, init) => {
      sent.push(new Request(input, init));
      times.push(clock.currentTimeMillisUnsafe());
      // If a bad implementation follows a redirect, stop the script at that hop.
      if (sent.length > 1) return new Response(good);
      if (options.lost !== undefined) throw new Error(options.lost);
      return new Response(options.body ?? good, {
        status: options.status ?? 200,
        headers: options.headers ?? {},
      });
    };
    const service = GitHubLive.layer({
      login: new GitHub.Login.Token({ token: Redacted.make(options.token ?? "synthetic-login") }),
      settings: liveSettings(options),
    }).pipe(Layer.provide(FetchHttpClient.layer));
    const run = yield* recordedRun(
      program.pipe(Effect.provide(service), Effect.provideService(FetchHttpClient.Fetch, fetch)),
    );
    return { ...run, sent, times };
  });

const endpoints = [
  ["https://api.github.com", "https://api.github.com/graphql"],
  ["https://enterprise.example/api/v3", "https://enterprise.example/api/graphql"],
  ["https://enterprise.example/prefix/api/v3/.", "https://enterprise.example/prefix/api/graphql"],
  ["https://enterprise.example/prefix/api/v3/", "https://enterprise.example/prefix/api/graphql"],
  ["https://mock.example/prefix/", "https://mock.example/prefix/graphql"],
] as const;

const Id = Schema.String.pipe(
  Schema.decodeTo(Schema.String, {
    decode: SchemaGetter.passthrough(),
    encode: SchemaGetter.transformEffect((id: string) =>
      Effect.yieldNow.pipe(Effect.as(`encoded-${id}`)),
    ),
  }),
);
const Variables = GraphQL.query("Variables", {
  document: "query Variables($id: ID) { node(id: $id) { id } }",
  variables: { id: Schema.NullOr(Id), optional: Schema.optional(Schema.String) },
  result: Schema.Unknown,
});
const Empty = GraphQL.query("Empty", {
  document: "query Empty { viewer { login } }",
  result: Schema.Unknown,
});
const refusedCodec = Schema.Struct({}).pipe(
  Schema.decodeTo(Schema.Struct({}), {
    decode: SchemaGetter.passthrough(),
    encode: SchemaGetter.transformEffect(() => Effect.fail(new SchemaIssue.InvalidValue())),
  }),
);
const unchecked = <S extends Schema.Top>(variables: S) =>
  GraphQL.query("Unchecked", { document: Empty.document, variables, result: Schema.Unknown });
class Middleware extends GraphQLMiddleware.Service<Middleware>()(
  "test/GraphQLTelemetryMiddleware",
) {}

it.effect.prop(
  "GQ2: POST sends encoded JSON and refuses invalid input without sending",
  { id: word },
  ({ id }) =>
    Effect.gen(function* () {
      for (const [apiUrl, endpoint] of endpoints) {
        const run = yield* live(
          GitHub.call(
            Variables,
            { id, optional: undefined },
            { token: Redacted.make("synthetic-override") },
          ),
          { apiUrl },
        );
        expect(run.exit).toEqual(Exit.succeed(data));
        expect(run.sent).toHaveLength(1);
        const [request] = run.sent;
        expect(request?.url).toBe(endpoint);
        expect(request?.method).toBe("POST");
        expect(request?.redirect).toBe("manual");
        expect(request?.headers.get("accept")).toBe("application/json");
        expect(request?.headers.get("content-type")).toContain("application/json");
        expect(request?.headers.get("x-github-api-version")).toBeNull();
        expect(request?.headers.get("authorization")).toBe("Bearer synthetic-override");
        expect(yield* Effect.promise(async () => request?.json())).toEqual({
          query: Variables.document,
          operationName: Variables.name,
          variables: { id: `encoded-${id}` },
        });
      }
      for (const [program, variables, operation, body] of [
        [GitHub.call(Variables, { id: null }), { id: null }, Variables, good],
        [GitHub.call(Empty, {}), {}, Empty, good],
        [GitHub.call(AddStar, { id }), { id }, AddStar, '{"data":{"addStar":null}}'],
      ] as const) {
        const run = yield* live(program, { body });
        expect(Exit.isSuccess(run.exit)).toBe(true);
        expect(run.sent).toHaveLength(1);
        expect(run.sent[0]?.headers.get("authorization")).toBe("Bearer synthetic-login");
        expect(yield* Effect.promise(async () => run.sent[0]?.json())).toEqual({
          query: operation.document,
          operationName: operation.name,
          variables,
        });
      }
      const subscription = GraphQL.subscription("Sub", {
        document: "subscription Sub { node }",
        result: Schema.Unknown,
      });
      for (const [op, input] of [
        [Variables, { id: 1 }],
        [Variables, { id, extra: true }],
        [unchecked(Schema.Array(Schema.String)), [id]],
        [unchecked(Schema.Unknown), { id: 1n }],
        [unchecked(refusedCodec), {}],
        [subscription, {}],
        [Variables.middleware(Middleware), { id }],
      ] as const) {
        const run = yield* live(GitHub.call(untyped(op) as typeof Empty, untyped(input)), {});
        expect(refusedInput(run.exit, op.name)).toBe(true);
        expect(run.sent).toHaveLength(0);
      }
    }),
  { arbitrary: { seed: SEED, runs: 20 } },
);

it.effect(
  "GQ2 scenario: a host named api does not turn a /v3 prefix into the Enterprise endpoint",
  () =>
    Effect.gen(function* () {
      const run = yield* live(GitHub.call(Empty, {}), { apiUrl: "https://api/v3" });
      expect(run.exit).toEqual(Exit.succeed(data));
      expect(run.sent.map(({ url }) => url)).toEqual(["https://api/v3/graphql"]);
    }),
);

it.effect.prop(
  "GQ2: closed empty variables and non-JSON encoded trees never reach POST",
  { id: word },
  ({ id }) =>
    Effect.gen(function* () {
      const arbitraryVariables = unchecked(Schema.Unknown);
      const nested = unchecked(Schema.Struct({ parts: Schema.Array(Schema.Struct({})) }));
      const inputs = [
        ["nested empty struct", GitHub.call(nested, { parts: [{ extra: id }] }), nested.name],
        ["empty struct symbol", GitHub.call(Empty, { [Symbol(id)]: id }), Empty.name],
        [
          "open schema symbol",
          GitHub.call(arbitraryVariables, { parts: [{ [Symbol(id)]: id }] }),
          arbitraryVariables.name,
        ],
        ["extra key with no variables", GitHub.call(Empty, { extra: id }), Empty.name],
        [
          "non-plain root",
          GitHub.call(arbitraryVariables, new Map([["id", id]])),
          arbitraryVariables.name,
        ],
        [
          "non-plain child",
          GitHub.call(arbitraryVariables, { parts: [new Date(0), id] }),
          arbitraryVariables.name,
        ],
      ] as const;
      const sent = yield* Effect.forEach(inputs, ([label, program, name]) =>
        Effect.map(live(program, {}), (run) => ({
          label,
          sends: run.sent.length,
          refused: refusedInput(run.exit, name),
        })),
      );
      expect(sent).toEqual(inputs.map(([label]) => ({ label, sends: 0, refused: true })));
    }),
  { arbitrary: { seed: SEED, runs: 20 } },
);

it.effect.prop(
  "GQ3: strict envelopes give errors precedence and decode only object data",
  { message: word, alias: word },
  ({ message, alias }) =>
    Effect.gen(function* () {
      const errors = [
        { message, type: "NOT_FOUND", path: [alias, 1, "id"] },
        { message: `${message}!` },
      ];
      const ok = yield* live(GitHub.call(ReadNode, { id: alias }), {
        body: JSON.stringify({ data: { ...data, unrelated: alias }, extensions: {} }),
      });
      expect(ok.exit).toEqual(Exit.succeed({ node: { id: 42 } }));
      for (const envelope of [{ errors }, { data, errors }]) {
        const run = yield* live(GitHub.call(ReadNode, { id: alias }), {
          body: JSON.stringify(envelope),
        });
        expect(reasonHeld(run.exit)).toMatchObject({
          operation: "ReadNode",
          reason: { _tag: "GraphQLErrors" },
        });
        expect(reasonHeld(run.exit)?.reason).toHaveProperty("errors", errors);
      }
      for (const body of [
        "{",
        "null",
        "[]",
        "{}",
        '{"data":null}',
        '{"data":[]}',
        '{"data":0}',
        ...[
          [],
          null,
          {},
          [{ message: 1 }],
          [{ message, type: false }],
          [{ message, path: [1.5] }],
        ].map((errors) => JSON.stringify({ data, errors })),
      ]) {
        const run = yield* live(GitHub.call(Empty, {}), { body });
        expect(reasonHeld(run.exit)?.reason, body).toMatchObject({
          _tag: "Undecodable",
          side: "answer",
        });
      }
      const refused = yield* live(GitHub.call(ReadNode, { id: alias }), {
        body: JSON.stringify({ data: { node: { id: "not-a-number" } } }),
      });
      expect(reasonHeld(refused.exit)?.reason).toMatchObject({
        _tag: "Undecodable",
        side: "answer",
      });
    }),
  { arbitrary: { seed: SEED, runs: 20 } },
);

it.effect("GQ4 scenario: status, rate limits and uncertainty survive without unsafe resends", () =>
  Effect.gen(function* () {
    const errors = [{ type: "RATE_LIMITED", message: "synthetic limit" }];
    const body = JSON.stringify({ data: { addStar: null }, errors });
    for (const operation of [ReadNode, AddStar]) {
      for (const status of [200, 307, 308, 401, 404, 422, 403, 429, 503]) {
        const run = yield* live(GitHub.call(operation, { id: "fixture" }), {
          status,
          body: status === 401 || status === 404 ? "{}" : body,
          headers: { location: "https://other.example/redirect", "retry-after": "1" },
        });
        expect(run.sent, `${operation.kind} ${status}`).toHaveLength(1);
        if (status === 403 || status === 429) {
          expect(failure(run.exit)).toMatchObject({ _tag: "RateLimited" });
        } else {
          const reason = reasonHeld(run.exit)?.reason;
          if (status === 200 || status === 422)
            expect(reason).toMatchObject({ _tag: "GraphQLErrors", errors });
          else if (status === 503)
            expect(reason).toMatchObject({
              _tag: "ServerError",
              status,
              mayHaveApplied: operation.kind === "mutation",
            });
          else if (status === 307 || status === 308)
            expect(reason).toMatchObject({ _tag: "Undecodable", side: "answer" });
          else expect(reason).toMatchObject({ _tag: "ClientError", status });
        }
      }
      const run = yield* live(GitHub.call(operation, { id: "fixture" }), { lost: "lost answer" });
      expect(run.sent).toHaveLength(1);
      expect(reasonHeld(run.exit)?.reason).toMatchObject({
        _tag: "Unavailable",
        mayHaveApplied: operation.kind === "mutation",
      });
    }
  }),
);

it.effect(
  "GQ4 scenario: an App mutation is not replayed after a 5xx with JWT clock-skew text",
  () =>
    Effect.gen(function* () {
      yield* TestClock.setTime(START);
      const methods: Array<string> = [];
      const fetch: typeof globalThis.fetch = async (input, init) => {
        const request = new Request(input, init);
        methods.push(request.method);
        return request.method === "GET" || methods.length > 2
          ? new Response('{"data":{"addStar":null}}')
          : new Response(JSON.stringify({ message: SKEW_TEXTS.iat }), {
              status: 503,
              headers: { date: new Date(START + 60_000).toUTCString() },
            });
      };
      const service = GitHubLive.layer({
        login: GitHub.Login.App.make({ appId: 1, key: Redacted.make(keyAt(0).privatePem) }),
        settings: liveSettings({}),
      }).pipe(Layer.provide(FetchHttpClient.layer));
      const exit = yield* GitHub.call(AddStar, { id: "fixture" }).pipe(
        Effect.provide(service),
        Effect.provideService(FetchHttpClient.Fetch, fetch),
        Effect.exit,
      );
      expect(methods).toEqual(["GET", "POST"]);
      expect(reasonHeld(exit)?.reason).toMatchObject({
        _tag: "ServerError",
        status: 503,
        mayHaveApplied: true,
      });
    }),
);

// Move the test clock when the sender sleeps, including the pre-fix login replay.
const advanceOnSleep = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const clock = yield* Clock.Clock;
    return yield* program.pipe(
      Effect.provideService(Clock.Clock, { ...clock, sleep: TestClock.adjust }),
    );
  });

it.effect("GQ4 scenario: HTTP limits still retry a GraphQL POST within a positive budget", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(START);
    const run = yield* advanceOnSleep(
      live(GitHub.call(ReadNode, { id: "fixture" }), {
        status: 429,
        headers: { "retry-after": "1" },
        longestWait: "5 seconds",
      }),
    );
    expect(run.times).toEqual([START, START + 2000]);
    expect(run.sent.map(({ method }) => method)).toEqual(["POST", "POST"]);
    expect(run.exit).toEqual(Exit.succeed({ node: { id: 42 } }));
  }),
);

for (const status of [401, 422] as const) {
  it.effect(`GQ4 scenario: GraphQL errors on ${status} take precedence over login resends`, () =>
    atStart(
      Effect.gen(function* () {
        const paths: Array<string> = [];
        const errors = [{ message: "mock GraphQL error", path: ["addStar"] }];
        const fetch: typeof globalThis.fetch = async (input, init) => {
          const path = new URL(new Request(input, init).url).pathname;
          paths.push(path);
          if (path.endsWith("/access_tokens"))
            return new Response(tokenOk(1, 0).body, { status: 201 });
          if (path === "/app" || paths.length > 2) return new Response('{"data":{"addStar":null}}');
          return new Response(
            JSON.stringify({ data: { addStar: null }, message: SKEW_TEXTS.iat, errors }),
            {
              status,
              headers: { date: new Date(START + 60_000).toUTCString() },
            },
          );
        };
        const credentials = { appId: 1, key: Redacted.make(keyAt(0).privatePem) };
        const login =
          status === 422
            ? GitHub.Login.App.make(credentials)
            : GitHub.Login.Installation.make({ ...credentials, installationId: 1 });
        const service = GitHubLive.layer({ login, settings: liveSettings({}) }).pipe(
          Layer.provide(FetchHttpClient.layer),
        );
        const exit = yield* advanceOnSleep(
          GitHub.call(AddStar, { id: "fixture" }).pipe(
            Effect.provide(service),
            Effect.provideService(FetchHttpClient.Fetch, fetch),
            Effect.exit,
          ),
        );
        expect(paths).toEqual([
          status === 422 ? "/app" : "/app/installations/1/access_tokens",
          "/graphql",
        ]);
        expect(reasonHeld(exit)).toMatchObject({
          operation: AddStar.name,
          reason: { _tag: "GraphQLErrors", errors },
        });
      }),
    ),
  );
}

it.effect.prop(
  "GQ5: the fake matches name, kind and document in order and shares result decoding",
  { id: word },
  ({ id }) =>
    Effect.gen(function* () {
      const differentDocument = GraphQL.query(ReadNode.name, {
        document: `${ReadNode.document}\n`,
        variables: ReadNode.variables,
        result: ReadNode.result,
      });
      const differentName = GraphQL.query("OtherName", {
        document: ReadNode.document,
        variables: ReadNode.variables,
        result: ReadNode.result,
      });
      const differentKind = GraphQL.mutation(ReadNode.name, {
        document: ReadNode.document,
        variables: ReadNode.variables,
        result: ReadNode.result,
      });
      const errors = [{ message: id, path: ["node", 1] }];
      const answers = GitHubTest.layer([
        GitHubTest.answer(differentName, () => ({ errors })),
        GitHubTest.answer(differentDocument, () => ({ errors })),
        GitHubTest.answer(differentKind, () => ({ errors })),
        GitHubTest.answer(AddStar, () => ({ data: { addStar: null } })),
        GitHubTest.answer(ReadNode, (variables) => {
          expect(variables).toEqual({ id });
          return { data };
        }),
        GitHubTest.answer(ReadNode, () => ({ errors })),
        GitHubTest.answer(Variables, () => ({ data, errors })),
        GitHubTest.answer(Zen, () => "zen"),
      ]);
      expect(yield* GitHub.call(ReadNode, { id }).pipe(Effect.provide(answers))).toEqual({
        node: { id: 42 },
      });
      expect(yield* GitHub.call(AddStar, { id }).pipe(Effect.provide(answers))).toEqual({
        addStar: null,
      });
      expect(yield* GitHub.call(Zen, {}).pipe(Effect.provide(answers))).toBe("zen");
      const partial = yield* GitHub.call(Variables, { id }).pipe(
        Effect.provide(answers),
        Effect.exit,
      );
      expect(reasonHeld(partial)?.reason).toMatchObject({ _tag: "GraphQLErrors", errors });
      const uncovered = yield* GitHub.call(ReadNode, { id: `private-${id}` }).pipe(
        Effect.provide(GitHubTest.layer([GitHubTest.answer(differentDocument, () => ({ data }))])),
        Effect.exit,
      );
      expect(Exit.isFailure(uncovered) && Cause.hasDies(uncovered.cause)).toBe(true);
      if (Exit.isFailure(uncovered)) {
        expect(Cause.pretty(uncovered.cause)).toContain(ReadNode.name);
        expect(Cause.pretty(uncovered.cause)).not.toContain(`private-${id}`);
      }
      const restOnly = Layer.succeed(GitHub.GitHub, {
        poll: Duration.seconds(1),
        send: () => Effect.die("not a REST request"),
      });
      const absent = yield* GitHub.call(ReadNode, { id }).pipe(
        Effect.provide(restOnly),
        Effect.exit,
      );
      expect(refusedInput(absent, ReadNode.name)).toBe(true);
    }),
  { arbitrary: { seed: SEED, runs: 20 } },
);

it.effect.prop(
  "GQ6: only safe GraphQL metadata reaches spans, even when a call fails",
  { word },
  ({ word }) =>
    Effect.gen(function* () {
      const document = `document-secret-${word}`;
      const variables = `variables-secret-${word}`;
      const result = `result-secret-${word}`;
      const message = `message-secret-${word}`;
      const malformed = `name secret ${word}`;
      const lost = `transport-secret-${word}`;
      const host = "host-secret.example";
      const bearer = `bearer-secret-${btoa(String.fromCharCode(...new TextEncoder().encode(word)))}`;
      const operation = GraphQL.mutation("SafeName", {
        document: `${AddStar.document}\n# ${document}`,
        variables: { id: Id },
        result: Schema.Unknown,
      });
      const invalid = GraphQL.query(malformed, {
        document: Empty.document,
        result: Schema.Unknown,
      });
      for (const [program, reply, reason, badName] of [
        [
          GitHub.call(operation, { id: variables }),
          { body: JSON.stringify({ data: { id: result } }) },
          undefined,
        ],
        [
          GitHub.call(operation, { id: variables }),
          { body: JSON.stringify({ errors: [{ message, path: [result] }] }) },
          "GraphQLErrors",
        ],
        [GitHub.call(operation, { id: variables }), { lost }, "Unavailable"],
        [GitHub.call(operation, untyped({ id: [variables] })), {}, "Undecodable"],
        [GitHub.call(invalid, {}), {}, "Undecodable", true],
      ] as const) {
        const run = yield* live(program, {
          apiUrl: `https://${host}/prefix`,
          token: bearer,
          ...reply,
        });
        expect(run.spans.map(({ name }) => name)).toEqual(["github.call"]);
        const [span] = run.spans;
        expect(reasonHeld(run.exit)?.reason._tag).toBe(reason);
        if (reason === undefined) expect(run.exit).toEqual(Exit.succeed({ id: result }));
        if (!span) return;
        // C9: the span keeps the call's status, never its value or failure cause.
        checkCallCompletion(span, run.exit, "a GraphQL call", "", reason ?? "success");
        if (badName) {
          expect(refusedInput(run.exit, "graphql")).toBe(true);
          expect(span.attributes.get("graphql.operation.name")).toBeUndefined();
          expect(span.attributes.get("graphql.operation.type")).toBeUndefined();
          expect(run.sent).toHaveLength(0);
        } else {
          expect(span.attributes.get("graphql.operation.name")).toBe(operation.name);
          expect(span.attributes.get("graphql.operation.type")).toBe("mutation");
        }
        if (reason === "Undecodable") expect(run.sent).toHaveLength(0);
        if (reason !== "Undecodable") {
          expect(span.attributes.get("http.request.method")).toBe("POST");
          expect(run.sent).toHaveLength(1);
          expect(run.sent[0]?.headers.get("authorization")).toBe(`Bearer ${bearer}`);
        }
        if (reason === undefined || reason === "GraphQLErrors")
          expect(span.attributes.get("http.response.status_code")).toBe(200);
        expect(run.sent[0]?.headers.has("traceparent")).not.toBe(true);
        const rendered = [spanText(span), ...run.logs];
        if (span.status._tag === "Ended" && Exit.isFailure(span.status.exit)) {
          for (const error of Cause.prettyErrors(span.status.exit.cause, {
            includeCauseInStack: true,
          })) {
            rendered.push(error.message, error.stack ?? "");
          }
        }
        for (const marker of [
          document,
          variables,
          `encoded-${variables}`,
          result,
          message,
          malformed,
          lost,
          host,
          bearer,
        ].flatMap(tokenForms)) {
          expect(rendered.join("\n")).not.toContain(marker);
        }
      }
    }),
  { arbitrary: { seed: SEED, runs: 20 } },
);
