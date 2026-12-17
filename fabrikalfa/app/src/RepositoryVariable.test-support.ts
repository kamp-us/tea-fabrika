import { type RemoteLedger, TooBig, Unreachable } from "@kalfa/ledger";
import { Deferred, Effect, Fiber, Option, Redacted } from "effect";
import {
  HttpClient,
  HttpClientError,
  type HttpClientRequest,
  type HttpServerResponse,
} from "effect/http";
import { TestClock } from "effect/testing";

import { TOKEN_ROUTE } from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";

interface Breaks extends World.Breaks {
  readonly afterCommit?: boolean;
  readonly times?: number;
}

const ledgerFor =
  (options: {
    readonly breaks?: Breaks;
    readonly overlap?: "VariableWriteStarted" | "VariableWriteResolved";
    readonly ledgerEvents?: Array<string>;
  }) =>
  (inner: RemoteLedger["Service"]) =>
    Effect.gen(function* () {
      const gate = yield* Deferred.make<void>();
      let calls = 0;
      let starts = 0;
      return {
        ...inner,
        append: (stream, id, entry, revision) =>
          Effect.suspend(() => {
            calls += 1;
            const append = inner.append(stream, id, entry, revision).pipe(
              Effect.tap(() =>
                Effect.sync(() => {
                  options.ledgerEvents?.push(entry.type);
                }),
              ),
            );
            const broken = options.breaks;
            if (
              broken !== undefined &&
              calls >= broken.at &&
              calls < broken.at + (broken.times ?? 1)
            ) {
              const failure =
                broken.as === "TooBig"
                  ? new TooBig({ limit: 1, bytes: 2 })
                  : new Unreachable({ cause: Redacted.make("synthetic ledger failure") });
              return broken.afterCommit === true
                ? Effect.andThen(append, Effect.fail(failure))
                : Effect.fail(failure);
            }
            if (entry.type === options.overlap && starts < 2) {
              starts += 1;
              return Effect.andThen(
                starts === 2 ? Deferred.succeed(gate, undefined) : Deferred.await(gate),
                append,
              );
            }
            return append;
          }),
      } satisfies RemoteLedger["Service"];
    });

const mutation = (request: HttpClientRequest.HttpClientRequest) =>
  (request.method === "POST" || request.method === "PATCH") &&
  request.url.includes("/actions/variables");

const clientFor =
  (options: { readonly wire?: Array<Uint8Array>; readonly fault?: "before" | "after" }) =>
  (inner: HttpClient.HttpClient) =>
    HttpClient.transform(inner, (response, request) =>
      Effect.suspend(() => {
        if (!mutation(request)) return response;
        if (options.fault === "before") {
          return Effect.fail(
            new HttpClientError.HttpClientError({
              reason: new HttpClientError.EncodeError({ request }),
            }),
          );
        }
        if (request.body._tag === "Uint8Array") {
          options.wire?.push(Uint8Array.from(request.body.body));
        }
        if (options.fault === "after") {
          return Effect.andThen(
            response,
            Effect.fail(
              new HttpClientError.HttpClientError({
                reason: new HttpClientError.TransportError({ request }),
              }),
            ),
          );
        }
        return response;
      }),
    );

export const repository = "kamp-us/tea-fabrika";
export const name = "CI_CONFIG";
export const get = "GET /repos/{owner}/{repo}/actions/variables/{name}";
export const create = "POST /repos/{owner}/{repo}/actions/variables";
export const update = "PATCH /repos/{owner}/{repo}/actions/variables/{name}";
export const asker = {
  name: "config-law",
  binding: "ASKER_CONFIG_LAW_SHA256",
  token: "synthetic-config-asker",
};
export const owner = { name: "owner", binding: "ASKER_OWNER_SHA256", token: "synthetic-owner" };
export const token = "synthetic-installation-token";
export const ask = (value: string) => ({ _tag: "SetRepositoryVariable", repository, name, value });
const json = (value: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});
const empty = (status: number) => ({ status, headers: {}, body: "" });

export const world = (
  options: {
    readonly before?: string;
    readonly allowed?: boolean;
    readonly fetch?: boolean;
    readonly permissions?: object;
    readonly repositories?: ReadonlyArray<string>;
    readonly readStatus?: number;
    readonly readName?: string;
    readonly tokenStatus?: number;
    readonly writeBody?: string;
    readonly wider?: boolean;
    readonly overlap?: "VariableWriteStarted" | "VariableWriteResolved";
    readonly ledgerEvents?: Array<string>;
    readonly writeStatus?: number;
    readonly breaks?: Breaks;
    readonly writeHeaders?: Readonly<Record<string, string>>;
    readonly wire?: Array<Uint8Array>;
    readonly fault?: "before" | "after";
  } = {},
): World.World => ({
  mapLedger: ledgerFor(options),
  mapClient: clientFor(options),
  file:
    (options.wider === true ? "[codehost.grant]\nwider = true\n\n" : "") +
    Law.tomlOf({
      appId: 4242,
      askers: [asker, owner],
      rows: [
        Law.holds(asker.name, "read", repository),
        ...(options.allowed === false
          ? []
          : [
              {
                subject: "asker:config-law",
                relation: "variable_writer",
                object: `repository:${repository}`,
              },
            ]),
        ...(options.fetch === false ? [] : [Law.FETCHER]),
      ],
    }),
  env: Law.envOf(Law.keyAt(0).pkcs8, [asker, owner]),
  answers: [
    ...Law.answers({ appId: 4242, repository, installationToken: token, host: "good" }).filter(
      (answer) => answer.route !== TOKEN_ROUTE,
    ),
    {
      route: TOKEN_ROUTE,
      reply: () =>
        json(
          {
            token,
            expires_at: "2099-01-01T00:00:00Z",
            permissions: options.permissions ?? { variables: "write", metadata: "read" },
            repository_selection: "selected",
            repositories: (options.repositories ?? [repository]).map((full_name, index) => ({
              id: index + 1,
              name: full_name.split("/")[1],
              full_name,
            })),
          },
          options.tokenStatus ?? 201,
        ),
    },
    {
      route: get,
      reply: () =>
        options.before === undefined
          ? json({ message: "private-upstream-diagnostic" }, options.readStatus ?? 404)
          : json(
              {
                name: options.readName ?? name,
                value: options.before,
                created_at: "2025-01-01T00:00:00Z",
                updated_at: "2025-01-01T00:00:00Z",
              },
              options.readStatus ?? 200,
            ),
    },
    {
      route: create,
      reply: () => {
        options.ledgerEvents?.push(create);
        return {
          ...empty(options.writeStatus ?? 201),
          headers: options.writeHeaders ?? {},
          body: options.writeBody ?? "",
        };
      },
    },
    {
      route: update,
      reply: () => {
        options.ledgerEvents?.push(update);
        return {
          ...empty(options.writeStatus ?? 204),
          headers: options.writeHeaders ?? {},
          body: options.writeBody ?? "",
        };
      },
    },
  ],
});

export const post = (input: unknown, setup = world(), authorization = `Bearer ${asker.token}`) =>
  World.send(setup, { method: "POST", authorization, body: JSON.stringify(input) });
export const routes = (run: World.Run) => run.seen.map(({ route }) => route);

export const requestOf = (value: string) => signed(ask(value), asker);

export const signed = (input: unknown, by: Law.Asker): World.RequestInput => ({
  method: "POST",
  authorization: `Bearer ${by.token}`,
  body: JSON.stringify(input),
});

export const sequence = (
  setup: World.World,
  program: () => Effect.Effect<
    ReadonlyArray<HttpServerResponse.HttpServerResponse>,
    never,
    Effect.Services<ReturnType<typeof World.requestIn>>
  >,
) =>
  World.within(setup, program, (responses) =>
    Effect.forEach(responses, World.responseOf).pipe(
      Effect.map((outcomes) => ({
        status: 0,
        headers: [],
        body: JSON.stringify(outcomes),
        failures: [],
      })),
    ),
  );

export const sendTogether = (
  setup: World.World,
  requests: ReadonlyArray<World.RequestInput>,
  concurrent = false,
) =>
  sequence(setup, () =>
    Effect.forEach(requests, World.requestIn, { concurrency: concurrent ? "unbounded" : 1 }),
  );

export const interruptWrite = (setup: World.World, request: World.RequestInput) =>
  Effect.gen(function* () {
    const stalled = yield* Deferred.make<void>();
    return yield* World.within(
      {
        ...setup,
        mapClient: HttpClient.transform((response, sent) =>
          mutation(sent)
            ? Effect.andThen(
                response,
                Effect.andThen(Deferred.succeed(stalled, undefined), Effect.never),
              )
            : response,
        ),
      },
      () =>
        Effect.gen(function* () {
          const writing = yield* Effect.forkChild(World.requestIn(request));
          yield* Deferred.await(stalled);
          yield* Fiber.interrupt(writing);
          return yield* World.requestIn(request);
        }),
      World.responseOf,
    );
  });

export const interruptBotLookup = (setup: World.World, request: World.RequestInput) =>
  Effect.gen(function* () {
    const stalled = yield* Deferred.make<void>();
    const release = yield* Deferred.make<void>();
    const revoked = yield* Deferred.make<void>();
    const result = yield* World.within(
      {
        ...setup,
        mapClient: HttpClient.transform((response, sent) => {
          if (sent.url.includes("/users/")) {
            return Effect.tap(response, () =>
              Effect.andThen(Deferred.succeed(stalled, undefined), Deferred.await(release)),
            );
          }
          return sent.url.endsWith("/installation/token")
            ? Effect.tap(response, () => Deferred.succeed(revoked, undefined))
            : response;
        }),
      },
      () =>
        Effect.gen(function* () {
          const asking = yield* Effect.forkChild(World.requestIn(request));
          yield* Deferred.await(stalled);
          yield* Effect.forkChild(Fiber.interrupt(asking));
          const beforeRelease = yield* TestClock.withLive(
            Effect.timeoutOption(Deferred.await(revoked), "1 second"),
          );
          yield* Deferred.succeed(release, undefined);
          yield* Fiber.await(asking);
          return Option.isSome(beforeRelease);
        }),
      (beforeRelease) =>
        Effect.succeed({
          status: 0,
          headers: [],
          body: JSON.stringify(beforeRelease),
          failures: [],
        }),
    );
    return { beforeRelease: result.body === "true", result };
  });
