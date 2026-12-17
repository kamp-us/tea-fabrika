import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import { DateTime, Duration, Effect, Redacted } from "effect";
import { TestClock } from "effect/testing";

import { RepositoryPath } from "../RepositoryPath.ts";
import { grantOf, GRANT_SECRET } from "./Grants.test-support.ts";
import { scoped } from "./RepositoryVariables.ts";

it.effect("V3 scenario: each variable call checks the repository, action, and current expiry", () =>
  Effect.gen(function* () {
    yield* TestClock.setTime(0);
    const repository = RepositoryPath.make("o/r");
    const other = RepositoryPath.make("o/s");
    const expiry = DateTime.makeUnsafe(1000);
    const grant = yield* grantOf(repository, ["putRepositoryVariable"], expiry);
    const reader = yield* grantOf(repository, ["read"], expiry);
    const sent: Array<GitHub.Request> = [];
    const github: GitHub.GitHub["Service"] = {
      poll: Duration.seconds(30),
      send: (request) =>
        Effect.sync(() => {
          sent.push(request);
          const status = request.method === "GET" ? 404 : request.method === "POST" ? 201 : 204;
          return { status, headers: {}, body: "" };
        }),
    };
    const host = scoped(grant, github);
    const readerHost = scoped(reader, github);
    const target = { repository, name: "CI_CONFIG" };
    const replacement = Redacted.make("{}");
    const calls = (endpoint: typeof host, path = repository) => {
      const at = { ...target, repository: path };
      return [
        Effect.result(endpoint.read(at)),
        Effect.result(endpoint.create(at, replacement)),
        Effect.result(endpoint.update(at, replacement)),
      ] as const;
    };

    for (const denied of [...calls(readerHost), ...calls(host, other)]) {
      const result = yield* denied;
      expect(result._tag === "Failure" ? result.failure : undefined).toMatchObject({
        _tag: "HostRefused",
        reason: "grant",
      });
    }
    expect(sent).toEqual([]);
    yield* TestClock.setTime(999);
    yield* host.read(target);
    expect(sent).toHaveLength(1);
    expect(sent[0]?.auth).toEqual(GitHub.Auth.Token({ token: Redacted.make(GRANT_SECRET) }));
    yield* TestClock.setTime(1000);
    for (const denied of calls(host)) {
      const result = yield* denied;
      expect(result._tag === "Failure" ? result.failure : undefined).toMatchObject({
        _tag: "HostRefused",
        reason: "expired",
      });
    }
    expect(sent).toHaveLength(1);
  }),
);
