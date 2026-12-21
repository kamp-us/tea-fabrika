import { expect, it } from "@effect/vitest";
import { BadRow, type RemoteLedger, StorageFailed, TooBig, Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Cause, Deferred, Effect, Exit, Fiber, Redacted, Schema } from "effect";
import { HttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import {
  APP_ID,
  APP_ROUTE,
  APP_ROUTES,
  COMMENT_ROUTE,
  INSTALLATION_ROUTE,
  ISSUE_ROUTE,
  REVOKE_ROUTE,
  TOKEN_ROUTE,
  USER_ROUTE,
} from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { STREAM } from "./Record.ts";
import * as VariableLaw from "./RepositoryVariable.test-support.ts";
import * as Target from "./Target.ts";

const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 40 }), seed: Law.SEED } };
const drawn = {
  name: Law.askerName,
  place: Law.askerName,
  number: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))),
  word: Law.askerName,
  key: Law.pick([0, 1]),
  bearer: Law.token,
  token: Law.token,
};

const example = ({
  name,
  place,
  number,
  word,
  key,
  bearer,
  token,
}: {
  readonly name: string;
  readonly place: string;
  readonly number: number;
  readonly word: string;
  readonly key: number;
  readonly bearer: string;
  readonly token: string;
}) => {
  const repository = `kamp-us/${place}`;
  const text = ` \t **${word}** 漢字\n `;
  const asker = { name, binding: Law.bindingOf(name), token: bearer };
  const pair = Law.keyAt(key);
  return {
    repository,
    number,
    text,
    asker,
    pair,
    keyWindows: Law.keyWindowsOf(pair.pkcs8),
    token: `ghs_law_${token}`,
    link: `https://github.com/${repository}/issues/${number}#issuecomment-${number + 1}`,
    input: { _tag: "CommentOnIssue", on: { repository, number }, text },
  };
};

type Example = ReturnType<typeof example>;
const privateMessage = "synthetic private upstream diagnostic";
const json = (body: unknown, status: number) => ({
  status,
  headers: { "content-type": "application/json" },
  body: JSON.stringify(body),
});
const onlyIssues = { issues: "write" };
const permissions = { ...onlyIssues, metadata: "read" };

interface Setup {
  readonly rows?: ReadonlyArray<ReturnType<typeof Law.holds>>;
  readonly wider?: boolean;
  readonly tokenFields?: object;
  readonly tokenStatus?: number;
  readonly issue?: { readonly status: number; readonly body: unknown };
  readonly comment?: {
    readonly status: number;
    readonly body: unknown;
    readonly location?: string;
  };
  readonly events?: Array<string>;
}

const world = (draw: Example, options: Setup = {}): World.World => ({
  file:
    (options.wider ? "[codehost.grant]\nwider = true\n\n" : "") +
    Law.tomlOf({
      appId: APP_ID,
      askers: [draw.asker],
      rows: options.rows ?? [Law.holds(draw.asker.name, "comment", draw.repository), Law.FETCHER],
    }),
  env: Law.envOf(draw.pair.pkcs8, [draw.asker]),
  answers: [
    ...Law.answers({
      appId: APP_ID,
      repository: draw.repository,
      installationToken: draw.token,
      host: "good",
    }).filter((answer) => answer.route !== TOKEN_ROUTE),
    {
      route: TOKEN_ROUTE,
      reply: () =>
        json(
          {
            token: draw.token,
            expires_at: "2099-01-01T00:00:00Z",
            permissions,
            repository_selection: "selected",
            repositories: [repositoryAnswer(draw.repository)],
            ...options.tokenFields,
          },
          options.tokenStatus ?? 201,
        ),
    },
    {
      route: ISSUE_ROUTE,
      reply: ({ params }) => {
        options.events?.push("lookup");
        return json(
          options.issue?.body ?? { number: Number(params["issue_number"]) },
          options.issue?.status ?? 200,
        );
      },
    },
    {
      route: COMMENT_ROUTE,
      reply: () => {
        options.events?.push("post");
        const reply = json(
          options.comment?.body ?? { id: draw.number + 1, html_url: draw.link },
          options.comment?.status ?? 201,
        );
        if (options.comment?.location !== undefined) {
          return { ...reply, headers: { ...reply.headers, location: options.comment.location } };
        }
        return reply.status === 429
          ? { ...reply, headers: { ...reply.headers, "retry-after": "0" } }
          : reply;
      },
    },
  ],
  mapLedger: (inner) =>
    Effect.succeed({
      ...inner,
      append: (stream, id, entry, placement) =>
        inner.append(stream, id, entry, placement).pipe(
          Effect.tap(() =>
            Effect.sync(() => {
              options.events?.push(entry.type);
            }),
          ),
        ),
    }),
});

const repositoryAnswer = (full_name: string, index = 0) => ({
  id: index + 1,
  name: full_name.split("/")[1],
  full_name,
});
const signed = (draw: Example, input: unknown = draw.input) => ({
  method: "POST",
  authorization: `Bearer ${draw.asker.token}`,
  body: JSON.stringify(Law.identified(input)),
});
const write = (draw: Example, setup = world(draw)) => World.send(setup, signed(draw));
/** fabrikalfa's own records, in the order kept: the grant's on the records stream and the comment's start and result on its target's. */
const records = (run: World.Run) =>
  run.entries.filter((entry) => entry.stream === STREAM || entry.stream.startsWith(Target.PREFIX));
const tags = (run: World.Run) => records(run).map((entry) => entry.type);
const routes = (run: World.Run) => run.seen.map((entry) => entry.route);
const kept = ["Decided", "Decided", "Granted", "WriteStarted", "CommentWritten"];
const foot = (run: World.Run) => records(run).at(-1)?.body;
const noMarks = (run: World.Run, draw: Example) => {
  const jwt = run.seen.flatMap(({ route, token }) =>
    APP_ROUTES.includes(route) && token !== undefined ? [token] : [],
  );
  const marks = [draw.text, draw.token, draw.asker.token, privateMessage, ...jwt].flatMap(
    Law.encodings,
  );
  expect(
    World.leaks(run, marks, draw.keyWindows).length,
    "comment text, credentials or host diagnostics escaped",
  ).toBe(0);
};

it.effect.prop(
  "C1: each signed comment posts once after its grant is kept",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const raw of [onlyIssues, permissions]) {
        const events: Array<string> = [];
        const setup = world(draw, { tokenFields: { permissions: raw }, events });
        const run = yield* VariableLaw.sendTogether(setup, [signed(draw), signed(draw)]);
        expect(tags(run)).toEqual([...kept, ...kept]);
        const replies: ReadonlyArray<{ readonly status: number; readonly body: string }> =
          JSON.parse(run.body);
        expect(replies.map(({ status }) => status)).toEqual([200, 200]);
        const entries = records(run);
        expect(new Set(entries.map(({ id }) => id)).size).toBe(10);
        const asks: Array<string> = [];
        for (const [index, reply] of replies.entries()) {
          const rows = entries.slice(index * 5, index * 5 + 5);
          expect(JSON.parse(reply.body)).toEqual({ records: rows.map(({ body }) => body) });
          const ask = String(Reflect.get(Object(rows[0]?.body), "ask"));
          asks.push(ask);
          expect(rows.map(({ body }) => body)).toEqual(
            rows.map(() => expect.objectContaining({ ask, asker: draw.asker.name })),
          );
          expect(rows[2]?.body).toMatchObject({
            for: { repository: draw.repository, actions: ["comment"] },
            given: { repository: draw.repository, gives: ["comment"], actions: ["comment"] },
          });
          expect(rows[3]?.id).toContain("started-comment");
          expect(rows[4]?.id).toContain("comment-written");
          expect(rows[4]?.body).toMatchObject({
            for: draw.input.on,
            result: { _tag: "Posted", link: draw.link },
          });
        }
        expect(new Set(asks).size).toBe(2);
        // L5: the comment's lookup and post follow its kept start.
        expect(
          events.filter((event) =>
            ["Granted", "WriteStarted", "lookup", "post", "CommentWritten"].includes(event),
          ),
        ).toEqual([
          "Granted",
          "WriteStarted",
          "lookup",
          "post",
          "CommentWritten",
          "Granted",
          "WriteStarted",
          "lookup",
          "post",
          "CommentWritten",
        ]);
        expect(
          run.seen
            .filter(({ route }) => APP_ROUTES.includes(route))
            .map(({ route, token }) => ({
              route,
              ...Law.jwtProof(token, draw.pair.publicPem),
            })),
        ).toEqual(
          [...APP_ROUTES, ...APP_ROUTES].map((route) => ({
            route,
            verified: true,
            issuer: String(APP_ID),
          })),
        );
        const wires = run.seen.filter(({ route }) =>
          [ISSUE_ROUTE, COMMENT_ROUTE, REVOKE_ROUTE].includes(route),
        );
        const path = `/repos/${draw.repository}/issues/${draw.number}`;
        const sent = [
          { route: ISSUE_ROUTE, path, body: "", token: draw.token },
          {
            route: COMMENT_ROUTE,
            path: `${path}/comments`,
            body: JSON.stringify({ body: draw.text }),
            token: draw.token,
          },
          { route: REVOKE_ROUTE, path: "/installation/token", body: "", token: draw.token },
        ];
        expect(wires).toEqual([...sent, ...sent]);
        const asked = JSON.stringify({
          repositories: [draw.repository.split("/")[1]],
          permissions: onlyIssues,
        });
        expect(
          run.seen.filter(({ route }) => route === TOKEN_ROUTE).map(({ body }) => body),
        ).toEqual([asked, asked]);
        noMarks(run, draw);
      }
    }),
  runs,
);

it.effect.prop(
  "C2: the route checks the method, bearer and exact comment body before any effects",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const setup = world(draw);
      const request = signed(draw);
      const invalid = [
        { ...draw.input, asker: draw.asker.name },
        { ...draw.input, actions: ["read"] },
        { ...draw.input, on: { ...draw.input.on, extra: true } },
        { ...draw.input, on: { ...draw.input.on, repository: "/invalid" } },
        ...[0, -draw.number, draw.number + 0.5].map((number) => ({
          ...draw.input,
          on: { ...draw.input.on, number },
        })),
        ...["", " \u2003\u00a0\n"].map((text) => ({ ...draw.input, text })),
      ];
      const absentHash = Law.envOf(Law.keyAt(0).pkcs8, []);
      const cases = [
        { status: 405, request: { ...request, method: "PUT" }, setup },
        { status: 401, request: { method: "POST", body: request.body }, setup },
        { status: 401, request: { ...request, authorization: "Bearer wrong" }, setup },
        { status: 401, request: { ...request, authorization: "Bearer two words" }, setup },
        { status: 401, request: { ...request, authorization: "Bearer wrong", body: "{" }, setup },
        { status: 401, request, setup: { ...setup, env: absentHash } },
        {
          status: 401,
          request,
          setup: { ...setup, env: { ...absentHash, [draw.asker.binding]: "invalid" } },
        },
        { status: 400, request: { ...request, body: "{" }, setup },
        ...invalid.map((input) => ({ status: 400, request: signed(draw, input), setup })),
      ];
      for (const each of cases) {
        const run = yield* World.send(each.setup, each.request);
        expect(run.status, each.request.body).toBe(each.status);
        if (each.status === 405) expect(run.headers).toContainEqual(["allow", "POST"]);
        expect(run.entries).toEqual([]);
        expect(run.seen).toEqual([]);
      }
      expect((yield* write(draw, setup)).status).toBe(200);
    }),
  runs,
);

it.effect.prop(
  "C3: the exact repository comment and key-fetch permissions gate the host",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const holds = (action: Law.Action, repository: string) =>
        Law.holds(draw.asker.name, action, repository);
      const cases = [
        [holds("read", draw.repository), Law.FETCHER],
        [holds("comment", `${draw.repository}-other`), Law.FETCHER],
        [holds("comment", draw.repository.toUpperCase()), Law.FETCHER],
        [holds("comment", draw.repository)],
      ];
      for (const [index, rows] of cases.entries()) {
        const run = yield* write(draw, world(draw, { rows }));
        expect(run.status).toBe(403);
        expect(run.seen).toEqual([]);
        // The request's own two entries, and each decision.
        expect(run.entries).toHaveLength(index === 3 ? 4 : 3);
        expect(records(run).map(({ body }) => body)).toEqual(
          index === 3
            ? [
                expect.objectContaining({
                  for: expect.objectContaining({ permission: "comment" }),
                  result: "allowed",
                }),
                expect.objectContaining({
                  for: expect.objectContaining({ permission: "fetch" }),
                  result: "refused",
                }),
              ]
            : [
                expect.objectContaining({
                  for: {
                    subject: `asker:${draw.asker.name}`,
                    permission: "comment",
                    object: `repository:${draw.repository}`,
                  },
                  result: "refused",
                }),
              ],
        );
      }
    }),
  runs,
);

it.effect.prop(
  "C4: a failed prerequisite keeps no write and releases any minted token",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const setup = world(draw);
      const unavailable = yield* write(draw, {
        ...setup,
        env: {
          [Law.DIGEST_BINDING]: Law.DIGEST_KEY,
          [draw.asker.binding]: Law.sha256(draw.asker.token),
        },
      });
      expect(unavailable.status).toBe(503);
      expect(routes(unavailable)).toEqual([]);
      expect(tags(unavailable)).toEqual(["Decided", "Decided", "GrantFailed"]);
      expect(foot(unavailable)).toMatchObject({ why: { reason: "key_missing" } });

      for (const at of [2, 5]) {
        const run = yield* write(draw, { ...setup, breaks: { at, as: "Unreachable" } });
        expect(run.status).toBe(503);
        expect(tags(run)).toEqual(at === 2 ? [] : ["Decided", "Decided"]);
        expect(routes(run)).toEqual(
          at === 2 ? [] : [APP_ROUTE, INSTALLATION_ROUTE, TOKEN_ROUTE, USER_ROUTE, REVOKE_ROUTE],
        );
      }

      const cases = [
        { tokenStatus: 403, reason: "host_refused" },
        { tokenStatus: 200, reason: "host_unreadable" },
        {
          tokenFields: { permissions: { issues: "read", metadata: "read" } },
          reason: "host_unreadable",
        },
        {
          tokenFields: { permissions: { ...permissions, contents: "write" } },
          reason: "host_unreadable",
        },
        {
          tokenFields: { permissions: { ...permissions, contents: "read" } },
          reason: "host_unreadable",
        },
        {
          tokenFields: { permissions: { ...permissions, metadata: "write" } },
          reason: "host_unreadable",
        },
        {
          tokenFields: { repositories: [repositoryAnswer(`${draw.repository}-other`)] },
          reason: "repositories",
        },
        {
          tokenFields: {
            repositories: [draw.repository, `${draw.repository}-other`].map(repositoryAnswer),
          },
          reason: "repositories",
        },
        { tokenFields: { repository_selection: "all" }, reason: "host_unreadable" },
        { tokenFields: { single_file: "file" }, reason: "host_unreadable" },
      ];
      for (const wider of [false, true]) {
        for (const each of cases) {
          const run = yield* write(draw, world(draw, { ...each, wider }));
          expect(run.status).toBe(502);
          expect(tags(run)).toEqual(["Decided", "Decided", "GrantFailed"]);
          expect(foot(run)).toMatchObject({ why: { reason: each.reason } });
          expect(routes(run)).not.toContain(ISSUE_ROUTE);
          expect(routes(run)).not.toContain(COMMENT_ROUTE);
          expect(
            run.seen.filter(({ route }) => route === REVOKE_ROUTE).map(({ token }) => token),
          ).toEqual(each.tokenStatus === 403 ? [] : [draw.token]);
        }
      }
    }),
  runs,
);

it.effect.prop(
  "C5: a checked target and one POST give a typed outcome without upstream details",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const message = { message: privateMessage };
      const refused = (refused: string) => ({ reason: "host_refused", refused });
      const cases = [
        { issue: { status: 404, body: message }, why: refused("missing") },
        {
          issue: { status: 200, body: { number: draw.number, pull_request: {} } },
          why: refused("kind"),
        },
        { issue: { status: 200, body: { number: draw.number + 1 } }, why: refused("moved") },
        { issue: { status: 200, body: message }, why: { reason: "host_unreadable" } },
        { issue: { status: 502, body: message }, why: { reason: "host_unavailable" } },
        { comment: { status: 403, body: message }, why: refused("denied") },
        { comment: { status: 429, body: message }, why: { reason: "host_unavailable" } },
        {
          comment: {
            status: 307,
            body: message,
            location: `/repos/${draw.repository}/issues/${draw.number}/comments`,
          },
          why: { reason: "write_may_have_applied" },
        },
        { comment: { status: 502, body: message }, why: { reason: "write_may_have_applied" } },
        { comment: { status: 201, body: message }, why: { reason: "write_may_have_applied" } },
      ];
      for (const each of cases) {
        const sending = write(draw, world(draw, each));
        const run = yield* each.comment?.status === 429 ? TestClock.withLive(sending) : sending;
        expect(run.status, JSON.stringify(each)).toBe(502);
        expect(tags(run)).toEqual(kept);
        expect(JSON.parse(run.body)).toEqual({ records: records(run).map(({ body }) => body) });
        expect(foot(run)).toMatchObject({
          for: draw.input.on,
          result: { _tag: "Failed", why: each.why },
        });
        expect(routes(run).slice(4)).toEqual(
          each.comment === undefined
            ? [ISSUE_ROUTE, REVOKE_ROUTE]
            : [ISSUE_ROUTE, COMMENT_ROUTE, REVOKE_ROUTE],
        );
        noMarks(run, draw);
      }
    }),
  runs,
);

const issueOf = (body: unknown) =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      for: Schema.Struct({ number: Schema.Int }),
    }),
  )(body).for.number;

const loseWriteAcknowledgment =
  (
    attempts: Array<unknown>,
    afterCommit: boolean,
    times: number,
    failedIssue: number,
    Failure: typeof Unreachable | typeof BadRow | typeof StorageFailed,
  ) =>
  (inner: RemoteLedger["Service"]) =>
    Effect.succeed({
      ...inner,
      append: (stream, id, value, placement) =>
        Effect.suspend(() => {
          const append = inner.append(stream, id, value, placement);
          if (value.type !== "CommentWritten" || issueOf(value.body) !== failedIssue) return append;
          attempts.push({ stream, id, value });
          if (attempts.length > times) return append;
          const failure = Effect.fail(new Failure({ cause: Redacted.make(privateMessage) }));
          return afterCommit ? Effect.andThen(append, failure) : failure;
        }),
    } satisfies RemoteLedger["Service"]);

it.effect.prop(
  "C6: keep retries reuse one record and interruption keeps uncertainty before revoke",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const setup = world(draw);
      for (const { afterCommit, times, failure } of [
        { afterCommit: false, times: 1, failure: Unreachable },
        { afterCommit: true, times: 1, failure: BadRow },
        { afterCommit: true, times: 1, failure: StorageFailed },
        { afterCommit: false, times: 2, failure: Unreachable },
      ]) {
        const attempts: Array<unknown> = [];
        const run = yield* write(draw, {
          ...setup,
          mapLedger: loseWriteAcknowledgment(attempts, afterCommit, times, draw.number, failure),
        });
        expect(run.status).toBe(times === 1 ? 200 : 503);
        expect(routes(run).slice(4)).toEqual([ISSUE_ROUTE, COMMENT_ROUTE, REVOKE_ROUTE]);
        expect(attempts).toEqual([attempts[0], attempts[0]]);
        expect(tags(run)).toEqual(times === 1 ? kept : kept.slice(0, -1));
        expect(JSON.parse(run.body)).toEqual({ records: records(run).map(({ body }) => body) });
      }

      const attempts: Array<unknown> = [];
      const other = signed(draw, {
        ...draw.input,
        on: { ...draw.input.on, number: draw.number + 1 },
      });
      const both = yield* VariableLaw.sendTogether(
        {
          ...setup,
          mapLedger: loseWriteAcknowledgment(attempts, false, 2, draw.number, Unreachable),
        },
        [signed(draw), other],
        true,
      );
      const replies: ReadonlyArray<{ readonly status: number; readonly body: string }> = JSON.parse(
        both.body,
      );
      expect(replies.map(({ status }) => status)).toEqual([503, 200]);
      expect(attempts).toEqual([attempts[0], attempts[0]]);
      expect(new Set(records(both).map(({ id }) => id)).size).toBe(9);
      expect(issueOf(records(both).find(({ type }) => type === "CommentWritten")?.body)).toBe(
        draw.number + 1,
      );

      const stalled = yield* Deferred.make<void>();
      const stopped = yield* World.within(
        {
          ...setup,
          mapClient: HttpClient.transform((response, request) =>
            request.method === "POST" && request.url.endsWith("/comments")
              ? Effect.andThen(
                  response,
                  Effect.andThen(Deferred.succeed(stalled, undefined), Effect.never),
                )
              : response,
          ),
        },
        () =>
          Effect.gen(function* () {
            const asking = yield* Effect.forkChild(World.requestIn(signed(draw)));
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
      expect(tags(stopped)).toEqual(kept);
      expect(foot(stopped)).toMatchObject({
        result: { _tag: "Failed", why: { reason: "write_may_have_applied" } },
      });
      expect(routes(stopped).slice(4)).toEqual([ISSUE_ROUTE, COMMENT_ROUTE, REVOKE_ROUTE]);
      noMarks(stopped, draw);

      const closing = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const closed = yield* World.within(
        {
          ...setup,
          mapLedger: (inner) =>
            Effect.succeed({
              ...inner,
              append: (stream, id, value, placement) => {
                const append = inner.append(stream, id, value, placement);
                return value.type === "CommentWritten"
                  ? Effect.andThen(
                      Deferred.succeed(closing, undefined),
                      Effect.andThen(Deferred.await(release), append),
                    )
                  : append;
              },
            } satisfies RemoteLedger["Service"]),
        },
        () =>
          Effect.gen(function* () {
            const asking = yield* Effect.forkChild(World.requestIn(signed(draw)));
            yield* Effect.raceFirst(Deferred.await(closing), Effect.asVoid(Fiber.await(asking)));
            const interrupting = yield* Effect.forkChild(Fiber.interrupt(asking), {
              startImmediately: true,
            });
            yield* Deferred.succeed(release, undefined);
            yield* Fiber.join(interrupting);
          }),
        () => Effect.succeed({ status: 0, headers: [], body: "", failures: [] }),
      );
      expect(tags(closed)).toEqual(kept);
      expect(foot(closed)).toMatchObject({ result: { _tag: "Posted", link: draw.link } });
      expect(routes(closed).slice(4)).toEqual([ISSUE_ROUTE, COMMENT_ROUTE, REVOKE_ROUTE]);
    }),
  runs,
);

// L6 of the plan for ticket 3803, for an issue comment. Plant: ignore the start's failure and post anyway (the unreachable class posts); draw
// a fresh id when retrying the start (the lost reply class keeps two starts and posts twice).
it.effect.prop(
  "L6 comments: a comment start that is not kept posts nothing and the ask answers 503; one kept whose reply was lost is sent again under the same id and the comment posts once",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const how of ["Unreachable", "TooBig", "LostReply"] as const) {
        let tries = 0;
        const run = yield* write(draw, {
          ...world(draw),
          mapLedger: (inner) =>
            Effect.succeed({
              ...inner,
              append: (stream, id, value, placement) =>
                Effect.suspend(() => {
                  const append = inner.append(stream, id, value, placement);
                  if (value.type !== "WriteStarted" || (tries++ > 0 && how !== "Unreachable"))
                    return append;
                  if (how === "TooBig") return Effect.fail(new TooBig({ limit: 1, bytes: 2 }));
                  const lost = Effect.fail(
                    new Unreachable({ cause: Redacted.make(privateMessage) }),
                  );
                  return how === "LostReply" ? Effect.andThen(append, lost) : lost;
                }),
            } satisfies RemoteLedger["Service"]),
        });
        if (how === "LostReply") {
          expect(run.status, how).toBe(200);
          expect(
            routes(run).filter((route) => route === COMMENT_ROUTE),
            how,
          ).toHaveLength(1);
          expect(tags(run), how).toEqual(kept);
        } else {
          expect(run.status, how).toBe(503);
          expect(routes(run).slice(4), how).toEqual([REVOKE_ROUTE]);
          expect(tags(run), how).toEqual(["Decided", "Decided", "Granted"]);
        }
        noMarks(run, draw);
      }
    }),
  runs,
);
