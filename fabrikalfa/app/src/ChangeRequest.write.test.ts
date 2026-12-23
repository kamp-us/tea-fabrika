import { expect, it } from "@effect/vitest";
import type * as GitHubTest from "@kalfa/github/test";
import { type RemoteLedger, TooBig, Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Cause, Deferred, Effect, Exit, Fiber, Redacted, Result, Schema } from "effect";
import { HttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import * as BotWrite from "./BotWrite.ts";
import {
  APP_ID,
  APP_ROUTES,
  CLOSE_PULL_ROUTE,
  COMMENT_ROUTE,
  GET_PULL_ROUTE,
  LIST_PULLS_ROUTE,
  POST_PULL_ROUTE,
  REVOKE_ROUTE,
  TOKEN_ROUTE,
  USER_ROUTE,
  issueAnswers,
  pull,
  pullAnswers,
} from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { STREAM } from "./Record.ts";
import { sendTogether } from "./RepositoryVariable.test-support.ts";
import * as Target from "./Target.ts";

const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 40 }), seed: Law.SEED } };
const drawn = {
  word: Law.askerName,
  name: Law.askerName,
  bearer: Law.token,
  token: Law.token,
  repository: Law.pick(Law.REPOSITORIES),
  number: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))),
};

type Draw = {
  readonly [K in keyof typeof drawn]: (typeof drawn)[K] extends Arbitrary.Arbitrary<infer A>
    ? A
    : never;
};
const actions = ["open", "close"] as const;
const exact = { pull_requests: "write" } as const;
const withMetadata = { ...exact, metadata: "read" };
const OPEN = "ChangeRequestOpenAttempt";
const CLOSE = "ChangeRequestCloseAttempt";
const NOTE = "ChangeRequestNoteAttempt";
const STARTED = "WriteStarted";
const MESSAGE = "synthetic private upstream diagnostic";
const uncertain = { reason: "write_may_have_applied" };
const example = ({ word, name, bearer, token, repository, number }: Draw) => {
  const asker = { name, binding: Law.bindingOf(name), token: bearer };
  const pair = Law.keyAt(0);
  const branches = { repository, source: `Work/${word}`, target: `Main-${word}` };
  const on = { repository, number };
  const title = `  synthetic private **title-${word}**  `;
  const description = ` \n_synthetic private description-${word}_ café\n`;
  const note = ` \t**synthetic private note-${word}** café 漢字\n `;
  return {
    asker,
    pair,
    on,
    branches,
    pull: { ...branches, number },
    title,
    description,
    note,
    open: { _tag: "OpenChangeRequest", ...branches, title },
    close: { _tag: "CloseChangeRequest", on, note },
    token: (n: number) => `ghs_fixture_${token}_${n}`,
  };
};

type Example = ReturnType<typeof example>;
const json = (value: unknown, status = 200) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(value),
});
const repositoryAnswer = (full_name: string, index = 0) => ({
  id: index + 1,
  name: full_name.split("/")[1],
  full_name,
});
const world = (
  draw: Example,
  pulls: ReadonlyArray<GitHubTest.Answer>,
  tokenFields: object = {},
  tokenStatus = 201,
): World.World => {
  const repository = draw.on.repository;
  let issued = 0;
  return {
    file:
      "[codehost.grant]\nwider = true\n\n" +
      Law.tomlOf({
        appId: APP_ID,
        askers: [draw.asker],
        rows: [
          ...actions.map((action) => Law.holds(draw.asker.name, action, repository)),
          Law.FETCHER,
        ],
      }).replace('longest-wait = "0 seconds"', 'longest-wait = "30 seconds"\nredirects = 4'),
    env: Law.envOf(draw.pair.pkcs8, [draw.asker]),
    answers: [
      ...Law.answers({
        appId: APP_ID,
        repository,
        installationToken: draw.token(0),
        host: "good",
      }).filter((answer) => answer.route !== TOKEN_ROUTE),
      {
        route: TOKEN_ROUTE,
        reply: () =>
          json(
            {
              token: draw.token(issued++),
              expires_at: "2099-01-01T00:00:00Z",
              repository_selection: "selected",
              repositories: [repositoryAnswer(repository)],
              permissions: withMetadata,
              ...tokenFields,
            },
            tokenStatus,
          ),
      },
      ...pulls,
    ],
  };
};
const signed = (draw: Example, input: unknown) => ({
  method: "POST",
  authorization: `Bearer ${draw.asker.token}`,
  body: JSON.stringify(Law.identified(input)),
});
/** fabrikalfa's own records, in the order kept: the grant's on the records stream and each write's on its target's stream. */
const isRecord = (stream: string) => stream === STREAM || stream.startsWith(Target.PREFIX);
const entries = (run: World.Run) => run.entries.filter((entry) => isRecord(entry.stream));
const routes = (run: World.Run) => run.seen.map(({ route }) => route);
const hostRoutes = (run: World.Run) =>
  routes(run).filter((route) => ![...APP_ROUTES, USER_ROUTE].includes(route));
const kept = ["Decided", "Decided", "Decided", "Granted"];
const expectScope = (run: World.Run, draw: Example) => {
  const repository = draw.on.repository;
  for (const sent of run.seen.filter(({ route }) => route === TOKEN_ROUTE)) {
    expect(JSON.parse(sent.body)).toEqual({
      repositories: [repository.split("/")[1]],
      permissions: exact,
    });
  }
  for (const { route, token } of run.seen.filter(({ route }) => APP_ROUTES.includes(route))) {
    expect(Law.jwtProof(token, draw.pair.publicPem), route).toEqual({
      verified: true,
      issuer: String(APP_ID),
    });
  }
};
const encodings = (value: string): ReadonlyArray<string> => {
  const bytes = Buffer.from(value);
  return [
    value,
    JSON.stringify(value).slice(1, -1),
    encodeURIComponent(value),
    bytes.toString("base64"),
    bytes.toString("base64url"),
    bytes.toString("hex"),
  ];
};
const noPrivateText = (run: World.Run, draw: Example, tokens = 1) => {
  const text = [
    draw.title,
    draw.description,
    draw.note,
    draw.asker.token,
    MESSAGE,
    pull(draw.pull).title,
    pull(draw.pull).body,
  ];
  const jwt = run.seen.flatMap(({ route, token }) =>
    APP_ROUTES.includes(route) && token !== undefined ? [token] : [],
  );
  const secrets = [
    ...text,
    ...text.map((value) => value.trim()),
    ...jwt,
    ...Array.from({ length: tokens }, (_, index) => draw.token(index)),
  ];
  const keyWindows = new Set([
    ...encodings(Law.pemBody(draw.pair.pkcs8)).flatMap(Law.windows),
    ...encodings(draw.pair.pkcs8).slice(1).flatMap(Law.windows),
  ]);
  expect(World.leaks(run, secrets.flatMap(encodings), keyWindows).length).toBe(0);
};

it.effect.prop(
  "P4: signed pull writes use an exact current single-repository token and revoke it",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const repo = draw.on.repository;
      for (const permissions of [exact, withMetadata]) {
        const order: Array<string> = [];
        const setup = world(draw, pullAnswers(draw.pull), { permissions });
        const observed: World.World = {
          ...setup,
          mapClient: HttpClient.transform((reply, request) =>
            Effect.tap(reply, () =>
              Effect.sync(() => {
                const path = new URL(request.url).pathname;
                if (path.endsWith("/pulls") || path === "/installation/token") {
                  order.push(`${request.method} ${path}`);
                }
              }),
            ),
          ),
          mapLedger: (inner) =>
            Effect.succeed({
              ...inner,
              append: (stream, id, value, placement) =>
                inner.append(stream, id, value, placement).pipe(
                  Effect.tap(() =>
                    Effect.sync(() => {
                      if (isRecord(stream)) order.push(value.type);
                    }),
                  ),
                ),
            }),
        };
        const run = yield* World.send(observed, signed(draw, draw.open));
        expect(run.status).toBe(200);
        expect(order).toEqual([
          ...kept,
          STARTED,
          `GET /repos/${repo}/pulls`,
          `POST /repos/${repo}/pulls`,
          OPEN,
          "DELETE /installation/token",
        ]);
        expectScope(run, draw);
        expect(routes(run)).toEqual([
          ...APP_ROUTES,
          USER_ROUTE,
          LIST_PULLS_ROUTE,
          POST_PULL_ROUTE,
          REVOKE_ROUTE,
        ]);
        expect(run.seen.slice(APP_ROUTES.length).map(({ token }) => token)).toEqual(
          Array.from({ length: 4 }, () => draw.token(0)),
        );
        expect(entries(run)[3]?.body).toMatchObject({
          for: { repository: repo, actions },
          given: { repository: repo, repositoryId: 1, actions, gives: actions },
        });
      }
    }),
  runs,
);

for (const write of ["open", "close"] as const) {
  it.effect.prop(
    `P4: a signed pull ${write} demands an exact current single-repository token, and revokes any other`,
    drawn,
    (data) =>
      Effect.gen(function* () {
        const draw = example(data);
        const repo = draw.on.repository;
        const rejects = [
          { repositories: [repositoryAnswer(`${repo}-other`)] },
          { repositories: [repositoryAnswer(repo.toUpperCase())] },
          { repositories: [repo, `${repo}-other`].map(repositoryAnswer) },
          { repository_selection: "all", repositories: [repositoryAnswer(repo)] },
          { single_file: "README.md" },
          { expires_at: "1969-01-01T00:00:00Z" },
          { permissions: { metadata: "read" } },
          { permissions: { ...withMetadata, pull_requests: "admin" } },
          { permissions: { ...withMetadata, metadata: "write" } },
          { permissions: { ...withMetadata, contents: "read" } },
          { permissions: { ...withMetadata, issues: "write" } },
          { permissions: { ...withMetadata, not_a_github_permission: "read" } },
        ];
        const refused = [
          { status: 200, fields: {} },
          ...rejects.map((fields) => ({ status: 201, fields })),
        ];
        for (const { status, fields } of refused) {
          const run = yield* World.send(world(draw, [], fields, status), signed(draw, draw[write]));
          expect(run.status, JSON.stringify({ status, fields })).toBe(502);
          expectScope(run, draw);
          expect(hostRoutes(run)).toEqual([REVOKE_ROUTE]);
          expect(run.seen.at(-1)?.token).toBe(draw.token(0));
          expect(entries(run).map(({ type }) => type)).toEqual([
            ...kept.slice(0, -1),
            "GrantFailed",
          ]);
          expect(JSON.parse(run.body)).toEqual({ records: entries(run).map(({ body }) => body) });
          noPrivateText(run, draw);
        }
      }),
    runs,
  );
}

/** The records a write keeps after the grant's: its start and its result, and for an applied close, the note's start and result. */
const writesOf = (tag: string, closed: boolean) =>
  tag === CLOSE && closed ? [STARTED, CLOSE, STARTED, NOTE] : [STARTED, tag];

const expectWrite = (
  run: World.Run,
  draw: Example,
  result: object,
  tag: typeof OPEN | typeof CLOSE,
  note?: object,
) => {
  const rows = entries(run);
  expect(rows.map(({ type }) => type)).toEqual([...kept, ...writesOf(tag, note !== undefined)]);
  expect(JSON.parse(run.body)).toEqual({ records: rows.map(({ body }) => body) });
  expect(rows.find(({ type }) => type === tag)?.body).toMatchObject({
    asker: draw.asker.name,
    for: tag === OPEN ? draw.branches : draw.on,
    result,
  });
  if (note !== undefined) {
    expect(rows.find(({ type }) => type === NOTE)?.body).toMatchObject({
      asker: draw.asker.name,
      for: draw.on,
      result: note,
    });
  }
};

it.effect.prop(
  "P5: fresh scoped asks find one draft, close it and keep each answer without recording input text",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const input of [draw.open, { ...draw.open, description: draw.description }]) {
        const run = yield* sendTogether(
          world(draw, pullAnswers(draw.pull)),
          [input, input, draw.close, draw.close].map((body) => signed(draw, body)),
        );
        const replies: ReadonlyArray<{ readonly status: number; readonly body: string }> =
          JSON.parse(run.body);
        expect(replies.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
        expectScope(run, draw);
        const rows = entries(run);
        expect(new Set(rows.map(({ id }) => id)).size).toBe(28);
        const asked = [
          {
            routes: [LIST_PULLS_ROUTE, POST_PULL_ROUTE],
            tag: OPEN,
            for: draw.branches,
            result: { _tag: "FoundOrOpened", id: draw.on, state: "Draft" },
          },
          {
            routes: [LIST_PULLS_ROUTE],
            tag: OPEN,
            for: draw.branches,
            result: { _tag: "FoundOrOpened", id: draw.on, state: "Draft" },
          },
          {
            routes: [GET_PULL_ROUTE, CLOSE_PULL_ROUTE, COMMENT_ROUTE],
            tag: CLOSE,
            for: draw.on,
            result: { _tag: "Closed" },
          },
          {
            routes: [GET_PULL_ROUTE, COMMENT_ROUTE],
            tag: CLOSE,
            for: draw.on,
            result: { _tag: "Closed" },
          },
        ];
        let start = 0;
        let row = 0;
        for (const [index, each] of asked.entries()) {
          const types = [...kept, ...writesOf(each.tag, each.tag === CLOSE)];
          const written = rows.slice(row, row + types.length);
          row += types.length;
          expect(written.map(({ type }) => type)).toEqual(types);
          expect(JSON.parse(replies[index]?.body ?? "")).toEqual({
            records: written.map(({ body }) => body),
          });
          expect(written.find(({ type }) => type === each.tag)?.body).toMatchObject({
            for: each.for,
            result: each.result,
          });
          expect(new Set(written.map(({ id }) => id.split(":")[1])).size).toBe(1);
          const sent = run.seen.slice(start, start + APP_ROUTES.length + each.routes.length + 2);
          expect(sent.map(({ route }) => route)).toEqual([
            ...APP_ROUTES,
            USER_ROUTE,
            ...each.routes,
            REVOKE_ROUTE,
          ]);
          expect(sent.slice(APP_ROUTES.length).map(({ token }) => token)).toEqual(
            each.routes.concat([USER_ROUTE, REVOKE_ROUTE]).map(() => draw.token(index)),
          );
          start += sent.length;
        }
        expect(run.seen).toHaveLength(start);
        expect(run.seen.find(({ route }) => route === POST_PULL_ROUTE)).toMatchObject({
          path: `/repos/${draw.on.repository}/pulls`,
          body: JSON.stringify({
            head: draw.open.source,
            base: draw.open.target,
            title: draw.title,
            body: "description" in input ? input.description : "",
            draft: true,
          }),
        });
        expect(run.seen.find(({ route }) => route === CLOSE_PULL_ROUTE)).toMatchObject({
          path: `/repos/${draw.on.repository}/pulls/${draw.on.number}`,
          body: '{"state":"closed"}',
        });
        expect(
          run.seen
            .filter(({ route }) => route === COMMENT_ROUTE)
            .map(({ path, body }) => ({ path, body })),
        ).toEqual(
          [0, 1].map(() => ({
            path: `/repos/${draw.on.repository}/issues/${draw.on.number}/comments`,
            body: JSON.stringify({ body: draw.note }),
          })),
        );
        noPrivateText(run, draw, 4);
      }
    }),
  runs,
);

it.effect.prop(
  "P5: an exact source lookup ignores other heads and rereads after a concurrent open",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const nearby = [
        pull({
          ...draw.pull,
          number: draw.on.number + 1,
          sourceRepository: `${draw.on.repository}-fork`,
        }),
        pull({ ...draw.pull, number: draw.on.number + 2, source: draw.open.source.toLowerCase() }),
      ];
      for (const [state, race] of [
        ["Draft", false],
        ["Open", false],
        ["Draft", true],
      ] as const) {
        let lookups = 0;
        const found = pull({ ...draw.pull, target: `${draw.open.target}-other`, state });
        const run = yield* World.send(
          world(draw, [
            {
              route: LIST_PULLS_ROUTE,
              reply: () => json(race && lookups++ === 0 ? nearby : [...nearby, found]),
            },
            {
              route: POST_PULL_ROUTE,
              reply: () =>
                json(
                  {
                    message: MESSAGE,
                    errors: [
                      {
                        resource: "PullRequest",
                        code: "custom",
                        message: `A pull request already exists for ${draw.on.repository.split("/")[0]}:${draw.open.source}.`,
                      },
                    ],
                  },
                  422,
                ),
            },
          ]),
          signed(draw, draw.open),
        );
        expect(run.status).toBe(200);
        expectWrite(run, draw, { _tag: "FoundOrOpened", id: draw.on, state }, OPEN);
        expect(hostRoutes(run)).toEqual(
          race
            ? [LIST_PULLS_ROUTE, POST_PULL_ROUTE, LIST_PULLS_ROUTE, REVOKE_ROUTE]
            : [LIST_PULLS_ROUTE, REVOKE_ROUTE],
        );
        noPrivateText(run, draw);
      }
    }),
  runs,
);

const failedWrite = (status: number, samePath: string) => {
  const reply = json({ message: MESSAGE }, status);
  return {
    ...reply,
    headers: {
      ...reply.headers,
      ...(status === 307 ? { location: samePath } : {}),
      ...(status === 429 ? { "retry-after": "0" } : {}),
    },
  };
};

it.effect.prop(
  "P6: write refusals and uncertain writes are reported without replay, and a failed note leaves the applied close as it was",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const reason = { reason: "host_refused", refused: "denied" };
      const pulls = `/repos/${draw.on.repository}/pulls`;
      const comments = `/repos/${draw.on.repository}/issues/${draw.on.number}/comments`;
      for (const [status, why] of [
        [403, reason],
        [502, uncertain],
        [307, uncertain],
        [429, { reason: "host_unavailable" }],
      ] as const) {
        let attempts = 0;
        const sending = World.send(
          world(draw, [
            { route: LIST_PULLS_ROUTE, reply: () => json([]) },
            {
              route: POST_PULL_ROUTE,
              reply: () => failedWrite(attempts++ === 0 ? status : 403, pulls),
            },
          ]),
          signed(draw, draw.open),
        );
        const run = yield* status === 429 ? TestClock.withLive(sending) : sending;
        expect(run.status, `open POST ${status}`).toBe(502);
        expectWrite(run, draw, { _tag: "Failed", why }, OPEN);
        expect(hostRoutes(run)).toEqual([LIST_PULLS_ROUTE, POST_PULL_ROUTE, REVOKE_ROUTE]);
        noPrivateText(run, draw);
      }
      for (const [status, why] of [
        [307, uncertain],
        [429, { reason: "host_unavailable" }],
      ] as const) {
        let attempts = 0;
        const sending = World.send(
          world(draw, [
            { route: GET_PULL_ROUTE, reply: () => json(pull(draw.pull)) },
            {
              route: CLOSE_PULL_ROUTE,
              reply: () =>
                failedWrite(attempts++ === 0 ? status : 403, `${pulls}/${draw.on.number}`),
            },
          ]),
          signed(draw, draw.close),
        );
        const run = yield* status === 429 ? TestClock.withLive(sending) : sending;
        expect(run.status, `close PATCH ${status}`).toBe(502);
        expectWrite(run, draw, { _tag: "Failed", why }, CLOSE);
        expect(hostRoutes(run)).toEqual([GET_PULL_ROUTE, CLOSE_PULL_ROUTE, REVOKE_ROUTE]);
        expect(run.seen.at(-1)?.token).toBe(draw.token(0));
        noPrivateText(run, draw);
      }
      for (const status of [403, 502, 307, 429]) {
        let attempts = 0;
        const sending = World.send(
          world(draw, [
            { route: GET_PULL_ROUTE, reply: () => json(pull(draw.pull)) },
            { route: CLOSE_PULL_ROUTE, reply: () => json(pull({ ...draw.pull, state: "Closed" })) },
            {
              route: COMMENT_ROUTE,
              reply: () => failedWrite(attempts++ === 0 ? status : 403, comments),
            },
          ]),
          signed(draw, draw.close),
        );
        const run = yield* status === 429 ? TestClock.withLive(sending) : sending;
        expect(run.status, `close note POST ${status}`).toBe(502);
        // The close applied; only the note failed, and its own result says how.
        const why =
          status === 403 ? reason : status === 429 ? { reason: "host_unavailable" } : uncertain;
        expectWrite(run, draw, { _tag: "Closed" }, CLOSE, { _tag: "Failed", why });
        expect(hostRoutes(run)).toEqual([
          GET_PULL_ROUTE,
          CLOSE_PULL_ROUTE,
          COMMENT_ROUTE,
          REVOKE_ROUTE,
        ]);
        noPrivateText(run, draw);
      }
    }),
  runs,
);

it.effect.prop(
  "P6: a missing or merged change request is recorded as a safe refusal without a close or note",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const { reply, reason } of [
        { reply: json({ message: MESSAGE }, 404), reason: "no_such_change_request" },
        { reply: json(pull({ ...draw.pull, state: "Merged" })), reason: "change_request_ended" },
      ]) {
        const run = yield* World.send(
          world(draw, [{ route: GET_PULL_ROUTE, reply: () => reply }]),
          signed(draw, draw.close),
        );
        expect(run.status).toBe(502);
        expectWrite(run, draw, { _tag: "Failed", why: { reason } }, CLOSE);
        expect(hostRoutes(run)).toEqual([GET_PULL_ROUTE, REVOKE_ROUTE]);
        noPrivateText(run, draw);
      }
    }),
  runs,
);

it.effect.prop(
  "P6: keeping a write retries only the same ledger entry and cannot acknowledge an unkept result",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const [input, tag] of [
        [draw.open, OPEN],
        [draw.close, CLOSE],
      ] as const) {
        for (const { afterCommit, fails } of [
          { afterCommit: false, fails: 1 },
          { afterCommit: true, fails: 1 },
          { afterCommit: false, fails: 2 },
        ]) {
          const attempts: Array<unknown> = [];
          const setup = world(
            draw,
            tag === OPEN
              ? pullAnswers(draw.pull)
              : [
                  { route: GET_PULL_ROUTE, reply: () => json(pull(draw.pull)) },
                  {
                    route: CLOSE_PULL_ROUTE,
                    reply: () => json(pull({ ...draw.pull, state: "Closed" })),
                  },
                  {
                    route: COMMENT_ROUTE,
                    reply: () =>
                      json(
                        { id: draw.on.number, html_url: "https://github.invalid/close-note" },
                        201,
                      ),
                  },
                ],
          );
          const mapLedger = (inner: RemoteLedger["Service"]) =>
            Effect.succeed({
              ...inner,
              append: (stream, id, value, placement) =>
                Effect.suspend(() => {
                  const append = inner.append(stream, id, value, placement);
                  if (value.type !== tag) return append;
                  attempts.push({ stream, id, value });
                  if (attempts.length > fails) return append;
                  const failed = Effect.fail(new Unreachable({ cause: Redacted.make(MESSAGE) }));
                  return afterCommit ? Effect.andThen(append, failed) : failed;
                }),
            } satisfies RemoteLedger["Service"]);
          const run = yield* World.send({ ...setup, mapLedger }, signed(draw, input));
          expect(run.status).toBe(fails === 1 ? 200 : 503);
          expect(attempts).toHaveLength(2);
          expect(attempts[0]).toEqual(attempts[1]);
          // A close whose result is not kept is not known to have applied, so no note starts after it.
          expect(hostRoutes(run)).toEqual(
            tag === OPEN
              ? [LIST_PULLS_ROUTE, POST_PULL_ROUTE, REVOKE_ROUTE]
              : fails === 1
                ? [GET_PULL_ROUTE, CLOSE_PULL_ROUTE, COMMENT_ROUTE, REVOKE_ROUTE]
                : [GET_PULL_ROUTE, CLOSE_PULL_ROUTE, REVOKE_ROUTE],
          );
          expect(entries(run).map(({ type }) => type)).toEqual(
            fails === 1 ? [...kept, ...writesOf(tag, true)] : [...kept, STARTED],
          );
          expect(JSON.parse(run.body)).toEqual({ records: entries(run).map(({ body }) => body) });
          noPrivateText(run, draw);
        }
      }
      for (const at of [2, 6]) {
        const setup = world(draw, []);
        const run = yield* World.send(
          { ...setup, breaks: { at, as: "Unreachable" } },
          signed(draw, draw.open),
        );
        expect(run.status).toBe(503);
        expect(hostRoutes(run)).toEqual(at === 2 ? [] : [REVOKE_ROUTE]);
        expect(entries(run).map(({ type }) => type)).toEqual(at === 2 ? [] : kept.slice(0, -1));
      }

      const stalled = yield* Deferred.make<void>();
      const stopped = yield* World.within(
        {
          ...world(draw, pullAnswers(draw.pull)),
          mapClient: HttpClient.transform((reply, request) =>
            request.method === "POST" && request.url.endsWith("/pulls")
              ? Effect.andThen(
                  reply,
                  Effect.andThen(Deferred.succeed(stalled, undefined), Effect.never),
                )
              : reply,
          ),
        },
        () =>
          Effect.gen(function* () {
            const asking = yield* Effect.forkChild(World.requestIn(signed(draw, draw.open)));
            yield* Effect.raceFirst(Deferred.await(stalled), Effect.asVoid(Fiber.await(asking)));
            yield* Fiber.interrupt(asking);
            return yield* Fiber.await(asking);
          }),
        (exit) =>
          Effect.succeed({
            status: 0,
            headers: [],
            body: "",
            failures: Exit.isFailure(exit) ? [Cause.pretty(exit.cause)] : [],
          }),
      );
      expect(stopped.failures).toHaveLength(1);
      expect(entries(stopped).map(({ type }) => type)).toEqual([...kept, STARTED, OPEN]);
      expect(entries(stopped).at(-1)?.body).toMatchObject({
        result: { _tag: "Failed", why: uncertain },
      });
      expect(hostRoutes(stopped)).toEqual([LIST_PULLS_ROUTE, POST_PULL_ROUTE, REVOKE_ROUTE]);
      noPrivateText(stopped, draw);
    }),
  runs,
);

// ---------------------------------------------------------------------------------------------------------
// L5 to L9 of the plan for ticket 3803: each bot write keeps its start before it leaves
// ---------------------------------------------------------------------------------------------------------

/** Every host write and every record append of a run, in the order they happened. */
const ordered = (setup: World.World) => {
  const order: Array<string> = [];
  const observed: World.World = {
    ...setup,
    mapClient: HttpClient.transform((reply, request) =>
      Effect.tap(reply, () =>
        Effect.sync(() => {
          if (request.method !== "GET" && !new URL(request.url).pathname.startsWith("/app/"))
            order.push(`${request.method} ${new URL(request.url).pathname}`);
        }),
      ),
    ),
    mapLedger: (inner) =>
      Effect.succeed({
        ...inner,
        append: (stream, id, value, placement) =>
          inner.append(stream, id, value, placement).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                if (stream.startsWith(Target.PREFIX)) {
                  const body = value.body as { readonly operation?: string };
                  order.push(value.type === STARTED ? `start ${body.operation}` : value.type);
                }
              }),
            ),
          ),
      }),
  };
  return { order, observed };
};

const closeAnswers = (
  draw: Example,
  close: "applied" | "refused" | "lost",
  note: "applied" | "refused" | "lost",
): ReadonlyArray<GitHubTest.Answer> => [
  { route: GET_PULL_ROUTE, reply: () => json(pull(draw.pull)) },
  {
    route: CLOSE_PULL_ROUTE,
    reply: () =>
      close === "applied"
        ? json(pull({ ...draw.pull, state: "Closed" }))
        : json({ message: MESSAGE }, close === "refused" ? 403 : 502),
  },
  {
    route: COMMENT_ROUTE,
    reply: () =>
      note === "applied"
        ? json({ id: draw.on.number, html_url: "https://github.invalid/close-note" }, 201)
        : json({ message: MESSAGE }, note === "refused" ? 403 : 502),
  },
];

// L5. Plant: in `BotWrite.run`, send the call before the start's append.
it.effect.prop(
  "L5 every write GitHub sees follows the kept start of that ask and operation: the open's POST after its start, the close's PATCH after the close's start, the note's POST after the note's start, and each result after its write",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const repo = draw.on.repository;
      const opening = ordered(world(draw, pullAnswers(draw.pull)));
      const opened = yield* World.send(opening.observed, signed(draw, draw.open));
      expect(opened.status).toBe(200);
      expect(opening.order).toEqual([
        "start open",
        `POST /repos/${repo}/pulls`,
        OPEN,
        "DELETE /installation/token",
      ]);
      const closing = ordered(world(draw, closeAnswers(draw, "applied", "applied")));
      const closed = yield* World.send(closing.observed, signed(draw, draw.close));
      expect(closed.status).toBe(200);
      expect(closing.order).toEqual([
        "start close",
        `PATCH /repos/${repo}/pulls/${draw.on.number}`,
        CLOSE,
        "start closeNote",
        `POST /repos/${repo}/issues/${draw.on.number}/comments`,
        NOTE,
        "DELETE /installation/token",
      ]);
      for (const run of [opened, closed]) {
        const starts = entries(run).filter(({ type }) => type === STARTED);
        for (const start of starts)
          expect(start.metadata["build"]).toMatchObject({ "vcs.ref.head.revision": World.COMMIT });
        noPrivateText(run, draw);
      }
    }),
  runs,
);

// L6. Plant: ignore the start's failure and send anyway (the unreachable class sends a PATCH); draw a fresh id when retrying the start (the
// lost reply class keeps two starts and sends two PATCHes).
it.effect.prop(
  "L6 a start that is not kept sends nothing, and the ask answers 503; a start kept whose reply was lost is sent again under the same id, gets its first answer, and the write leaves once",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const [input, tag] of [
        [draw.open, OPEN],
        [draw.close, CLOSE],
      ] as const) {
        for (const how of ["Unreachable", "TooBig", "LostReply"] as const) {
          let tries = 0;
          const setup = world(
            draw,
            tag === OPEN ? pullAnswers(draw.pull) : closeAnswers(draw, "applied", "applied"),
          );
          const mapLedger = (inner: RemoteLedger["Service"]) =>
            Effect.succeed({
              ...inner,
              append: (stream, id, value, placement) =>
                Effect.suspend(() => {
                  const append = inner.append(stream, id, value, placement);
                  if (value.type !== STARTED || (tries++ > 0 && how !== "Unreachable"))
                    return append;
                  if (how === "TooBig") return Effect.fail(new TooBig({ limit: 1, bytes: 2 }));
                  const lost = Effect.fail(new Unreachable({ cause: Redacted.make(MESSAGE) }));
                  return how === "LostReply" ? Effect.andThen(append, lost) : lost;
                }),
            } satisfies RemoteLedger["Service"]);
          const run = yield* World.send({ ...setup, mapLedger }, signed(draw, input));
          const label = `${tag} ${how}`;
          const writes = hostRoutes(run).filter(
            (route) =>
              route !== REVOKE_ROUTE && route !== GET_PULL_ROUTE && route !== LIST_PULLS_ROUTE,
          );
          if (how === "LostReply") {
            expect(run.status, label).toBe(200);
            expect(writes, label).toEqual(
              tag === OPEN ? [POST_PULL_ROUTE] : [CLOSE_PULL_ROUTE, COMMENT_ROUTE],
            );
            expect(
              entries(run).map(({ type }) => type),
              label,
            ).toEqual([...kept, ...writesOf(tag, true)]);
          } else {
            expect(run.status, label).toBe(503);
            expect(hostRoutes(run), label).toEqual([REVOKE_ROUTE]);
            expect(
              entries(run).map(({ type }) => type),
              label,
            ).toEqual(kept);
          }
          noPrivateText(run, draw);
        }
      }
    }),
  runs,
);

// L7. Plant: map `write_may_have_applied` to not applied in the result classifier (the second close sends a PATCH).
it.effect.prop(
  "L7 scenario: the host closes the pull and the reply is lost; reopening the project over the same ledger finds that close Unknown, a second close ask answers 409 target_held with no read and no PATCH, and a comment ask on the same number posts once; GitHub saw one PATCH",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const ledger = yield* World.freshLedger;
      let patches = 0;
      const answers: ReadonlyArray<GitHubTest.Answer> = [
        { route: GET_PULL_ROUTE, reply: () => json(pull(draw.pull)) },
        {
          route: CLOSE_PULL_ROUTE,
          reply: () => {
            patches += 1;
            return json({ message: MESSAGE }, 502);
          },
        },
      ];
      const first = yield* World.send(
        { ...world(draw, answers), ledger },
        signed(draw, draw.close),
      );
      expect(first.status).toBe(502);
      expect(hostRoutes(first)).toEqual([GET_PULL_ROUTE, CLOSE_PULL_ROUTE, REVOKE_ROUTE]);
      const stream = entries(first).find(({ type }) => type === STARTED)?.stream ?? "";
      const statuses = BotWrite.attempts(entries(first).filter((entry) => entry.stream === stream));
      expect(Result.map(statuses, (all) => all.map((each) => each._tag))).toEqual(
        Result.succeed(["Unknown"]),
      );

      // Reopened: a new world over the same ledger.
      const again = yield* World.send(
        { ...world(draw, answers), ledger },
        signed(draw, draw.close),
      );
      expect(again.status).toBe(409);
      expect(hostRoutes(again)).toEqual([REVOKE_ROUTE]);
      const answered = JSON.parse(again.body);
      expect(answered.refused).toBe("target_held");
      expect(answered.records.map(({ _tag }: { readonly _tag: string }) => _tag)).toEqual(kept);

      const commenting = commentWorld(draw);
      const commented = yield* World.send(
        { ...commenting, ledger },
        signed(draw, { _tag: "CommentOnIssue", on: draw.on, text: draw.note }),
      );
      expect(commented.status).toBe(200);
      expect(routes(commented).filter((route) => route === COMMENT_ROUTE)).toHaveLength(1);
      expect(patches).toBe(1);
      for (const run of [first, again, commented]) noPrivateText(run, draw);
    }),
  runs,
);

/** A world where the asker may comment, and GitHub answers an issue at the draw's number. */
const commentWorld = (draw: Example): World.World => ({
  file: Law.tomlOf({
    appId: APP_ID,
    askers: [draw.asker],
    rows: [Law.holds(draw.asker.name, "comment", draw.on.repository), Law.FETCHER],
  }),
  env: Law.envOf(draw.pair.pkcs8, [draw.asker]),
  answers: [
    ...Law.answers({
      appId: APP_ID,
      repository: draw.on.repository,
      installationToken: draw.token(9),
      host: "good",
    }).filter((answer) => answer.route !== TOKEN_ROUTE),
    {
      route: TOKEN_ROUTE,
      reply: () =>
        json(
          {
            token: draw.token(9),
            expires_at: "2099-01-01T00:00:00Z",
            repository_selection: "selected",
            repositories: [repositoryAnswer(draw.on.repository)],
            permissions: { issues: "write", metadata: "read" },
          },
          201,
        ),
    },
    ...issueAnswers(draw.on.number, "https://github.invalid/comment"),
  ],
});

const OUTCOMES = ["applied", "refused", "lost"] as const;

// L8. Plant: keep one combined result as before (the note's failure written as the close's lost reply); start the note when the close is
// unknown.
it.effect.prop(
  "L8 a close and its note keep separate starts and results: the note starts only after an applied close; the answer is 200 when both applied and 502 when either was refused or lost, for every pair of close and note outcomes",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const whyOf = (outcome: "refused" | "lost") =>
        outcome === "refused" ? { reason: "host_refused", refused: "denied" } : uncertain;
      for (const close of OUTCOMES) {
        for (const note of OUTCOMES) {
          const label = `close ${close}, note ${note}`;
          const run = yield* World.send(
            world(draw, closeAnswers(draw, close, note)),
            signed(draw, draw.close),
          );
          expect(run.status, label).toBe(close === "applied" && note === "applied" ? 200 : 502);
          const closeResult =
            close === "applied" ? { _tag: "Closed" } : { _tag: "Failed", why: whyOf(close) };
          const noteResult =
            close !== "applied"
              ? undefined
              : note === "applied"
                ? { _tag: "Posted" }
                : { _tag: "Failed", why: whyOf(note) };
          expectWrite(run, draw, closeResult, CLOSE, noteResult);
          const starts = entries(run).filter(({ type }) => type === STARTED);
          expect(
            starts.map(({ body }) => (body as { readonly operation: string }).operation),
            label,
          ).toEqual(close === "applied" ? ["close", "closeNote"] : ["close"]);
          expect(
            new Set(
              entries(run)
                .filter(({ type }) => type !== "Decided" && type !== "Granted")
                .map(({ stream }) => stream),
            ).size,
            label,
          ).toBe(1);
          // A refused close is read once more, since a refusal can race with a merge (codehost's own rule); a note follows only an applied one.
          expect(hostRoutes(run), label).toEqual([
            GET_PULL_ROUTE,
            CLOSE_PULL_ROUTE,
            ...(close === "refused" ? [GET_PULL_ROUTE] : []),
            ...(close === "applied" ? [COMMENT_ROUTE] : []),
            REVOKE_ROUTE,
          ]);
        }
      }
    }),
  runs,
);

// L9. Plant: put the note into `ChangeRequestNoteAttempt` or the `WriteStarted` body.
it.effect.prop(
  "L9 no title, description, note, token or key fragment appears in any entry of any stream, the answer, the spans or the logs, for an open and for every pair of close and note outcomes",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const opened = yield* World.send(
        world(draw, pullAnswers(draw.pull)),
        signed(draw, { ...draw.open, description: draw.description }),
      );
      noPrivateText(opened, draw);
      for (const close of OUTCOMES) {
        for (const note of OUTCOMES) {
          noPrivateText(
            yield* World.send(
              world(draw, closeAnswers(draw, close, note)),
              signed(draw, draw.close),
            ),
            draw,
          );
        }
      }
    }),
  runs,
);
