import { it, expect } from "@effect/vitest";
import { AdmissionRefused, Unreachable } from "@kalfa/ledger";
import { Effect, Redacted, Schema } from "effect";

import {
  answers,
  APP_ID,
  CLOSE_PULL_ROUTE,
  COMMENT_ROUTE,
  GET_PULL_ROUTE,
  pull,
} from "../../src/github-answers.test-support.ts";
import * as World from "../../src/grant-world.test-support.ts";
import * as Law from "../../src/laws.test-support.ts";
import { RecordJson, STREAM } from "../../src/Record.ts";

const decode = Schema.decodeUnknownSync(RecordJson);

const repository = "example/project";
const asker = { name: "fixture", binding: Law.bindingOf("fixture"), token: "local-fixture" };
const actions = ["open", "close"] as const;
const file = Law.tomlOf({
  appId: APP_ID,
  askers: [asker],
  rows: [...actions.map((action) => Law.holds(asker.name, action, repository)), Law.FETCHER],
});
const env = Law.envOf(Law.keyAt(0).pkcs8, [asker]);
const json = (body: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});

const request = (number?: number, refuseGrant = false) => {
  const fixture = { repository, number: number ?? 7, source: "work", target: "main" };
  return World.send(
    {
      file,
      env,
      answers: [
        ...answers({
          appId: APP_ID,
          repository,
          installationToken: "local-fixture-grant",
          host: "good",
        }),
        { route: GET_PULL_ROUTE, reply: () => json(pull({ ...fixture, state: "Open" })) },
        { route: CLOSE_PULL_ROUTE, reply: () => json(pull({ ...fixture, state: "Closed" })) },
        {
          route: COMMENT_ROUTE,
          reply: () => json({ id: 10, html_url: "https://example.invalid/note" }, 201),
        },
      ],
      mapLedger: (inner) =>
        Effect.succeed({
          ...inner,
          append: (stream, id, entry, options) =>
            refuseGrant && entry.type === "Granted"
              ? Effect.fail(
                  new AdmissionRefused({ admission: "bot-handover", reason: "old writer stopped" }),
                )
              : entry.type === "ChangeRequestCloseAttempt"
                ? Effect.fail(new Unreachable({ cause: Redacted.make("fixture lost append") }))
                : inner.append(stream, id, entry, options),
        }),
    },
    {
      method: "POST",
      authorization: "Bearer " + asker.token,
      body: JSON.stringify(
        number === undefined
          ? { repository, actions }
          : { _tag: "CloseChangeRequest", on: { repository, number }, note: "fixture close" },
      ),
    },
  );
};

it.effect("a successful old write can lose the only entry identifying its target", () =>
  Effect.gen(function* () {
    const seven = yield* request(7);
    const eight = yield* request(8);
    const bare = yield* request();
    const saved = (run: World.Run) =>
      run.entries
        .filter((entry) => entry.stream === STREAM)
        .map((entry) => {
          const { ask: _ask, at: _at, ...stable } = decode(entry.body);
          return { type: entry.type, body: stable };
        });
    const host = (run: World.Run) =>
      run.seen
        .filter(({ route }) => route === CLOSE_PULL_ROUTE || route === COMMENT_ROUTE)
        .map(({ path }) => path);
    expect([seven.status, eight.status, bare.status]).toEqual([503, 503, 200]);
    expect(host(seven)).toEqual([
      "/repos/example/project/pulls/7",
      "/repos/example/project/issues/7/comments",
    ]);
    expect(host(eight)).toEqual([
      "/repos/example/project/pulls/8",
      "/repos/example/project/issues/8/comments",
    ]);
    expect(host(bare)).toEqual([]);
    expect(saved(seven).map(({ type }) => type)).toEqual([
      "Decided",
      "Decided",
      "Decided",
      "Granted",
    ]);
    expect(saved(eight)).toEqual(saved(seven));
    expect(saved(bare)).toEqual(saved(seven));
  }),
);

it.effect("refusing the Granted append prevents old dispatch and a retry gets a fresh ask", () =>
  Effect.gen(function* () {
    const first = yield* request(7);
    const retry = yield* request(7, true);
    const saved = (run: World.Run) => run.entries.filter((entry) => entry.stream === STREAM);
    const askOf = (run: World.Run) => decode(saved(run)[0]?.body).ask;
    expect(first.status).toBe(503);
    expect(retry.status).toBe(503);
    expect(saved(retry).map(({ type }) => type)).toEqual(["Decided", "Decided", "Decided"]);
    expect(askOf(first)).not.toBe(askOf(retry));
    expect(
      retry.seen.some(({ route }) =>
        [GET_PULL_ROUTE, CLOSE_PULL_ROUTE, COMMENT_ROUTE].includes(route),
      ),
    ).toBe(false);
  }),
);
