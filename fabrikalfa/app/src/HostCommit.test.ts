import { expect, it } from "@effect/vitest";
import { type RemoteLedger, TooBig, Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Cause, Deferred, Effect, Exit, Fiber, Redacted, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { HttpClient } from "effect/http";
import { TestClock } from "effect/testing";

import { gitData, routes } from "./commit-answers.test-support.ts";
import {
  APP_ID,
  APP_ROUTES,
  REVOKE_ROUTE,
  TOKEN_ROUTE,
  USER_ROUTE,
} from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { STREAM } from "./Record.ts";
import * as Target from "./Target.ts";

const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 40 }), seed: 2670 } };
const cases = {
  name: Law.askerName,
  place: Law.askerName,
  word: Law.askerName,
  hex: Law.token,
  bearer: Law.token,
  token: Law.token,
  key: Law.pick([0, 1]),
  bytes: Arbitrary.array(
    Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))),
    {
      maxLength: 12,
    },
  ),
};

type Draw = {
  readonly [K in keyof typeof cases]: (typeof cases)[K] extends Arbitrary.Arbitrary<infer A>
    ? A
    : never;
};

const example = ({ name, place, word, hex, bearer, token, key, bytes }: Draw) => {
  const repository = "kamp-us/tea-fabrika";
  const branch = `fabrikalfa/try/${word}`;
  const parent = `a${hex.slice(0, 39)}`;
  const held = `b${hex.slice(0, 39)}`;
  const made = `c${hex.slice(0, 39)}`;
  const path = `${word}-試し.txt`;
  const removed = `${word}-old.txt`;
  const fileMark = `private-commit-file-${hex.slice(0, 16)}`;
  const contents = Base64.encode(
    Uint8Array.from([...new TextEncoder().encode(fileMark), ...bytes]),
  );
  const message = `  ${word} 試し\n`;
  const asker = { name, token: bearer, binding: Law.bindingOf(name) };
  const pem = Law.keyAt(key).pkcs8;

  return {
    repository,
    otherRepository: `kamp-us/other-${place}`,
    branch,
    parent,
    held,
    made,
    path,
    removed,
    fileMark,
    contents,
    message,
    asker,
    key: pem,
    keyWindows: Law.keyWindowsOf(pem),
    token: `ghs_law_${token}`,
    input: {
      _tag: "CommitOnBranch",
      repository,
      on: { _tag: "OnBranch", branch, parent },
      changes: [
        [path, contents],
        [removed, "absent"],
      ],
      message,
    },
  };
};

type Example = ReturnType<typeof example>;

interface Setup {
  readonly head?: string | null;
  readonly rows?: ReadonlyArray<ReturnType<typeof Law.holds>>;
  readonly tokenFields?: object;
  readonly tokenStatus?: number;
  readonly wider?: boolean;
  readonly events?: Array<string>;
}

const setupFor = (draw: Example, setup: Setup = {}) => {
  const host = gitData({
    commits: [draw.parent, draw.held],
    branches: setup.head === null ? [] : [[draw.branch, setup.head ?? draw.parent]],
    made: draw.made,
    files: [draw.removed],
    onReadCommit: () => {
      setup.events?.push("read commit");
    },
  });
  const world: World.World = {
    file:
      (setup.wider === true ? "[codehost.grant]\nwider = true\n\n" : "") +
      Law.tomlOf({
        appId: APP_ID,
        askers: [draw.asker],
        rows: setup.rows ?? [Law.holds(draw.asker.name, "push", draw.repository), Law.FETCHER],
      }),
    env: Law.envOf(draw.key, [draw.asker]),
    answers: [
      ...Law.answers({
        appId: APP_ID,
        repository: draw.repository,
        installationToken: draw.token,
        host: "good",
      }).map((answer) => {
        if (answer.route === REVOKE_ROUTE && setup.events !== undefined) {
          return {
            ...answer,
            reply: (input: Parameters<typeof answer.reply>[0]) => {
              setup.events?.push(REVOKE_ROUTE);
              return answer.reply(input);
            },
          };
        }
        if (answer.route !== TOKEN_ROUTE) return answer;
        return {
          route: answer.route,
          reply: () => ({
            status: setup.tokenStatus ?? 201,
            headers: { "content-type": "application/json" },
            body: JSON.stringify({
              token: draw.token,
              expires_at: "2099-01-01T00:00:00Z",
              permissions: { contents: "write", metadata: "read" },
              repository_selection: "selected",
              repositories: [
                { id: 1, name: draw.repository.split("/")[1], full_name: draw.repository },
              ],
              ...setup.tokenFields,
            }),
          }),
        };
      }),
      ...host.answers,
    ],
    mapLedger: (inner) =>
      Effect.succeed({
        ...inner,
        append: (stream, id, entry, placement) =>
          inner.append(stream, id, entry, placement).pipe(
            Effect.tap(() =>
              Effect.sync(() => {
                setup.events?.push(entry.type);
              }),
            ),
          ),
      }),
  };
  return { host, world };
};

const request = (draw: Example, input: unknown = draw.input) => ({
  method: "POST",
  authorization: `Bearer ${draw.asker.token}`,
  body: JSON.stringify(Law.identified(input)),
});

/** fabrikalfa's own records, in the order kept: the grant's on the records stream and the commit's start and result on its branch's stream. */
const saved = (run: World.Run) =>
  run.entries.filter((entry) => entry.stream === STREAM || entry.stream.startsWith(Target.PREFIX));
const recordTags = (run: World.Run) => saved(run).map((entry) => entry.type);
const seenRoutes = (run: World.Run) => run.seen.map((entry) => entry.route);
const wrote = ["Decided", "Decided", "Granted", "WriteStarted", "CommitWritten"];
const readAsk = Schema.decodeUnknownSync(Schema.Struct({ ask: Schema.String }));
const noPrivateValues = (run: World.Run, draw: Example, more: ReadonlyArray<string> = []) => {
  const jwts = run.seen.flatMap(({ route, token }) =>
    APP_ROUTES.includes(route) && token !== undefined ? [token] : [],
  );
  const marks = [
    draw.path,
    draw.removed,
    draw.message,
    draw.fileMark,
    draw.contents,
    draw.token,
    draw.asker.token,
    ...jwts,
    ...more,
  ].flatMap(Law.encodings);
  expect(
    World.leaks(run, marks, draw.keyWindows).length,
    "commit data, credentials or diagnostics escaped",
  ).toBe(0);
};

it.effect.prop(
  "H1: the signed host commit uses only push and keeps the result after moving its branch",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const tokenPermissions of [
        { contents: "write" },
        { contents: "write", metadata: "read" },
      ]) {
        const events: Array<string> = [];
        const { host, world } = setupFor(draw, {
          tokenFields: { permissions: tokenPermissions },
          events,
        });
        const run = yield* World.send(world, request(draw));
        expect(run.status).toBe(200);
        expect(host.at(draw.branch)).toBe(draw.made);
        expect(recordTags(run)).toEqual(wrote);
        expect(JSON.parse(run.body)).toEqual({ records: saved(run).map((entry) => entry.body) });
        expect(new Set(saved(run).map(({ body }) => readAsk(body).ask)).size).toBe(1);
        // L5: the commit's reads and writes follow its kept start.
        expect(events.slice(-7)).toEqual([
          "Granted",
          "Permitted",
          "WriteStarted",
          "read commit",
          "CommitWritten",
          REVOKE_ROUTE,
          // The request's own answer, once the write is done with.
          "Answered",
        ]);
        expect(saved(run).find(({ type }) => type === "Granted")?.body).toEqual({
          _tag: "Granted",
          asker: draw.asker.name,
          ask: expect.any(String),
          at: expect.any(String),
          for: { repository: draw.repository, actions: ["push"] },
          given: {
            account: { id: Law.BOT.id, name: Law.BOT.login },
            repository: draw.repository,
            repositoryId: 1,
            gives: ["push"],
            actions: ["push"],
            expires: expect.any(String),
          },
        });
        expect(saved(run).at(-1)?.body).toMatchObject({
          asker: draw.asker.name,
          for: { repository: draw.repository, branch: draw.branch, old: draw.parent },
          result: { _tag: "Committed", next: draw.made },
        });
        expect(run.seen.find((entry) => entry.route === TOKEN_ROUTE)?.body).toBe(
          JSON.stringify({
            repositories: [draw.repository.split("/")[1]],
            permissions: { contents: "write" },
          }),
        );
        const step = (route: string) => run.seen.find((entry) => entry.route === route);
        expect(step(routes.blob)).toMatchObject({
          token: draw.token,
          body: JSON.stringify({ content: draw.contents, encoding: "base64" }),
        });
        expect(JSON.parse(step(routes.writeTree)?.body ?? "{}")).toEqual({
          tree: [{ path: draw.path, mode: "100644", type: "blob", sha: "2".repeat(40) }],
        });
        const posted = JSON.parse(step(routes.writeCommit)?.body ?? "{}");
        expect(posted).toMatchObject({
          message: draw.message,
          parents: [draw.parent],
        });
        expect(posted).not.toHaveProperty("author");
        expect(posted).not.toHaveProperty("committer");
        expect(step(routes.move)).toMatchObject({
          token: draw.token,
          path: `/repos/${draw.repository}/git/refs/${encodeURIComponent(`heads/${draw.branch}`)}`,
          body: JSON.stringify({ sha: draw.made, force: false }),
        });
        expect(seenRoutes(run).slice(-3)).toEqual([routes.ref, routes.move, REVOKE_ROUTE]);
        expect(seenRoutes(run).filter((route) => route === routes.move)).toHaveLength(1);
        for (const route of [
          routes.commit,
          routes.tree,
          routes.blob,
          routes.writeTree,
          routes.writeCommit,
          routes.ref,
          routes.move,
          REVOKE_ROUTE,
        ]) {
          expect(step(route)?.token, route).toBe(draw.token);
        }
        noPrivateValues(run, draw);
      }
    }),
  runs,
);

it.effect.prop(
  "H3: unsigned and malformed asks never reach the host or the ledger",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const { world } = setupFor(draw);
      const signed = request(draw);
      const on = (fields: object) => ({ ...draw.input, on: { ...draw.input.on, ...fields } });
      const checks = [
        [405, { method: "GET" }],
        [401, { ...signed, authorization: "Basic other", body: "{" }],
        [401, { method: "POST", body: signed.body }],
        [401, { ...signed, authorization: `Bearer ${draw.asker.token}-other` }],
        [400, { ...signed, body: "{" }],
        [400, request(draw, { ...draw.input, repository: "not-a-repo" })],
        [400, request(draw, { ...draw.input, actions: ["push"] })],
        [400, request(draw, { ...draw.input, asker: "owner" })],
        [400, request(draw, { ...draw.input, author: "owner" })],
        [400, request(draw, { ...draw.input, committer: "owner" })],
        [400, request(draw, { ...draw.input, date: "2026-11-30T00:00:00Z" })],
        [400, request(draw, { ...draw.input, repository: draw.otherRepository })],
        [400, request(draw, { ...draw.input, repository: draw.repository.toUpperCase() })],
        [400, request(draw, { ...draw.input, changes: [["../other", draw.contents]] })],
        [400, request(draw, { ...draw.input, changes: [[draw.path, "%%%"]] })],
        [400, request(draw, { ...draw.input, message: "" })],
        [400, request(draw, { ...draw.input, message: "a\0b" })],
        [400, request(draw, on({ branch: "main" }))],
        [400, request(draw, on({ branch: `someone/${draw.path}` }))],
        [400, request(draw, on({ branch: `fabrikalfa/try-${draw.path}` }))],
        [400, request(draw, on({ branch: "fabrikalfa/try" }))],
        [400, request(draw, on({ branch: "fabrikalfa/try/" }))],
        [400, request(draw, on({ _tag: "NewBranch" }))],
        [400, request(draw, on({ branch: "bad..branch" }))],
        [400, request(draw, on({ parent: "not-a-commit" }))],
        [400, request(draw, on({ extra: true }))],
      ] as const;

      for (const [status, input] of checks) {
        const run = yield* World.send(world, input);
        expect(run.status).toBe(status);
        if (status === 405) expect(new Map(run.headers).get("allow")).toBe("POST");
        expect(run.entries).toEqual([]);
        expect(run.seen).toEqual([]);
      }

      // A malformed typed ask must stop even if the bare grant would be allowed.
      const { world: readerWorld } = setupFor(draw, {
        rows: [
          Law.holds(draw.asker.name, "push", draw.repository),
          Law.holds(draw.asker.name, "read", draw.repository),
          Law.FETCHER,
        ],
        tokenFields: {
          permissions: {
            contents: "read",
            pull_requests: "read",
            issues: "read",
            checks: "read",
            statuses: "read",
            metadata: "read",
          },
        },
      });
      const surplus = yield* World.send(
        readerWorld,
        request(draw, { ...draw.input, actions: ["read"] }),
      );
      expect(surplus.status).toBe(400);
      expect(surplus.reads).toBe(0);
      expect(surplus.appends).toBe(0);
      expect(surplus.entries).toEqual([]);
      expect(surplus.seen).toEqual([]);
    }),
  runs,
);

it.effect.prop(
  "H4: push and App key permissions must both pass before any request leaves",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const cases = [
        [Law.FETCHER],
        [Law.holds(draw.asker.name, "read", draw.repository), Law.FETCHER],
        [Law.holds(draw.asker.name, "push", draw.otherRepository), Law.FETCHER],
        [Law.holds(draw.asker.name, "push", draw.repository.toUpperCase()), Law.FETCHER],
        [Law.holds(draw.asker.name, "push", draw.repository)],
      ];

      for (const [index, rows] of cases.entries()) {
        const { host, world } = setupFor(draw, { rows });
        const run = yield* World.send(world, request(draw));
        expect(run.status).toBe(403);
        expect(run.seen).toEqual([]);
        expect(host.at(draw.branch)).toBe(draw.parent);
        const permission = {
          subject: `asker:${draw.asker.name}`,
          permission: "push",
          object: `repository:${draw.repository}`,
        };
        expect(saved(run).map((entry) => entry.body)).toEqual(
          index === 4
            ? [
                expect.objectContaining({ for: permission, result: "allowed" }),
                expect.objectContaining({
                  for: expect.objectContaining({ permission: "fetch" }),
                  result: "refused",
                }),
              ]
            : [expect.objectContaining({ for: permission, result: "refused" })],
        );
        expect(recordTags(run)).toEqual(index === 4 ? ["Decided", "Decided"] : ["Decided"]);
      }

      const { host, world } = setupFor(draw);
      const noKey = yield* World.send(
        {
          ...world,
          env: {
            [Law.DIGEST_BINDING]: Law.DIGEST_KEY,
            [draw.asker.binding]: Law.sha256(draw.asker.token),
          },
        },
        request(draw),
      );
      expect(noKey.status).toBe(503);
      expect(noKey.seen).toEqual([]);
      expect(recordTags(noKey)).toEqual(["Decided", "Decided", "GrantFailed"]);
      const noGrantRecord = yield* World.send(
        { ...world, breaks: { at: 5, as: "Unreachable" } },
        request(draw),
      );
      expect(noGrantRecord.status).toBe(503);
      expect(recordTags(noGrantRecord)).toEqual(["Decided", "Decided"]);
      expect(seenRoutes(noGrantRecord).some((route) => route.includes("/git/"))).toBe(false);
      expect(seenRoutes(noGrantRecord).at(-1)).toBe(REVOKE_ROUTE);
      expect(host.at(draw.branch)).toBe(draw.parent);
    }),
  runs,
);

it.effect.prop(
  "H6: a failed keep never sends a second host commit or a success without a record",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const ledgerFault = "synthetic ledger fault";
      for (const { afterAppend, failures } of [
        { afterAppend: false, failures: 1 },
        { afterAppend: true, failures: 1 },
        { afterAppend: false, failures: 2 },
      ]) {
        const { host, world } = setupFor(draw);
        const attempts: Array<unknown> = [];
        const run = yield* World.send(
          {
            ...world,
            mapLedger: (inner) =>
              Effect.succeed({
                ...inner,
                append: (stream, id, value, placement) =>
                  Effect.suspend(() => {
                    const append = inner.append(stream, id, value, placement);
                    if (value.type !== "CommitWritten") return append;
                    attempts.push({ stream, id, value });
                    if (attempts.length > failures) return append;
                    const fail = Effect.fail(
                      new Unreachable({ cause: Redacted.make(ledgerFault) }),
                    );
                    return afterAppend ? Effect.andThen(append, fail) : fail;
                  }),
              } satisfies RemoteLedger["Service"]),
          },
          request(draw),
        );

        expect(host.at(draw.branch)).toBe(draw.made);
        expect(seenRoutes(run).slice(-3)).toEqual([routes.ref, routes.move, REVOKE_ROUTE]);
        expect(seenRoutes(run).filter((route) => route === routes.move)).toHaveLength(1);
        expect(attempts).toEqual([attempts[0], attempts[0]]);
        expect(run.status).toBe(failures === 1 ? 200 : 503);
        expect(recordTags(run)).toEqual(failures === 1 ? wrote : wrote.slice(0, -1));
        expect(JSON.parse(run.body)).toEqual({ records: saved(run).map((entry) => entry.body) });
        noPrivateValues(run, draw, [ledgerFault]);
      }
    }),
  runs,
);

it.effect.prop(
  "H6: host failures and interrupted moves keep a bounded reason and revoke the grant",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const marker = "synthetic private host\n detail";
      const nested = `${draw.path}/nested`;
      const cases = [
        { route: routes.commit, status: 404, reason: "no_such_commit" },
        {
          route: routes.commit,
          status: 200,
          reason: "host_unreadable",
          body: { sha: draw.held, tree: { sha: "1".repeat(40) } },
        },
        { route: routes.move, status: 403, reason: "host_refused" },
        { route: routes.move, status: 200, reason: "write_may_have_applied", apply: true },
        { reason: "no_change", changes: [] },
        {
          reason: "path_in_the_way",
          changes: [
            [draw.path, draw.contents],
            [nested, draw.contents],
          ],
        },
      ];
      const failed = (run: World.Run, reason: string) => {
        expect(recordTags(run)).toEqual(wrote);
        expect(saved(run).at(-1)?.body).toMatchObject({
          result: { _tag: "Failed", why: { reason } },
        });
        noPrivateValues(run, draw, [marker, nested]);
        expect(seenRoutes(run).at(-1)).toBe(REVOKE_ROUTE);
      };

      for (const each of cases) {
        const { host, world } = setupFor(draw);
        const answers = world.answers.map((answer) =>
          answer.route !== each.route
            ? answer
            : {
                ...answer,
                reply: (...input: Parameters<typeof answer.reply>) => {
                  if (each.apply === true) answer.reply(...input);
                  return {
                    status: each.status,
                    headers: { "content-type": "application/json" },
                    body: JSON.stringify(each.body ?? { message: marker }),
                  };
                },
              },
        );
        const input = request(
          draw,
          each.changes === undefined ? draw.input : { ...draw.input, changes: each.changes },
        );
        const run = yield* World.send({ ...world, answers }, input);
        expect(run.status).toBe(502);
        expect(JSON.parse(run.body)).toEqual({ records: saved(run).map((entry) => entry.body) });
        const moves = seenRoutes(run).filter((route) => route === routes.move);
        expect(moves).toHaveLength(each.route === routes.move ? 1 : 0);
        failed(run, each.reason);
        expect(host.at(draw.branch)).toBe(each.apply === true ? draw.made : draw.parent);
      }

      const events: Array<string> = [];
      const { host, world } = setupFor(draw, { events });
      const stalled = yield* Deferred.make<void>();
      const interrupted = yield* World.within(
        {
          ...world,
          mapClient: HttpClient.transform((response, request) =>
            request.method === "PATCH" && request.url.includes("/git/refs/")
              ? Effect.andThen(
                  response,
                  Effect.andThen(Deferred.succeed(stalled, undefined), Effect.never),
                )
              : response,
          ),
        },
        () =>
          Effect.gen(function* () {
            const asking = yield* Effect.forkChild(World.requestIn(request(draw)));
            yield* Effect.raceFirst(Deferred.await(stalled), Effect.asVoid(Fiber.await(asking)));
            yield* Fiber.interrupt(asking);
            return yield* Fiber.await(asking);
          }),
        (exit) =>
          Exit.isSuccess(exit)
            ? World.responseOf(exit.value)
            : Effect.sync(() => {
                expect(Cause.hasInterrupts(exit.cause)).toBe(true);
                return { status: 0, headers: [], body: "", failures: [Cause.pretty(exit.cause)] };
              }),
      );
      expect(interrupted.failures).toHaveLength(1);
      expect(host.at(draw.branch)).toBe(draw.made);
      failed(interrupted, "write_may_have_applied");
      expect(seenRoutes(interrupted).slice(-3)).toEqual([routes.ref, routes.move, REVOKE_ROUTE]);
      expect(events.slice(-2)).toEqual(["CommitWritten", REVOKE_ROUTE]);
    }),
  runs,
);

it.effect.prop(
  "H6: a rate-limited or redirected ref PATCH is never sent again",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const marker = "synthetic private replay diagnostic";
      const movePath = `/repos/${draw.repository}/git/refs/${encodeURIComponent(`heads/${draw.branch}`)}`;
      for (const [status, reason] of [
        [429, "host_unavailable"],
        [307, "write_may_have_applied"],
      ] as const) {
        const { host, world } = setupFor(draw);
        const rateLimited = yield* Deferred.make<void>();
        let patches = 0;
        const sending = World.send(
          {
            ...world,
            file: world.file.replace(
              'longest-wait = "0 seconds"',
              'longest-wait = "30 seconds"\nredirects = 4',
            ),
            mapClient: HttpClient.transform((response, request) =>
              response.pipe(
                Effect.tap((reply) =>
                  request.method === "PATCH" && reply.status === 429
                    ? Deferred.succeed(rateLimited, undefined)
                    : Effect.void,
                ),
              ),
            ),
            answers: world.answers.map((answer) =>
              answer.route !== routes.move
                ? answer
                : {
                    ...answer,
                    reply: (input) => {
                      if (patches++ > 0) return answer.reply(input);
                      return {
                        status,
                        headers: {
                          "content-type": "application/json",
                          ...(status === 307 ? { location: movePath } : { "retry-after": "0" }),
                        },
                        body: JSON.stringify({ message: marker }),
                      };
                    },
                  },
            ),
          },
          request(draw),
        );
        const run = yield* Effect.gen(function* () {
          const pending = yield* Effect.forkChild(sending);
          if (status === 429) {
            yield* Effect.raceFirst(
              Deferred.await(rateLimited),
              Effect.asVoid(Fiber.await(pending)),
            );
            yield* TestClock.adjust("2 seconds");
          }
          return yield* Fiber.join(pending);
        });
        expect(patches, `PATCH ${status}`).toBe(1);
        expect(host.at(draw.branch)).toBe(draw.parent);
        expect(run.status).toBe(502);
        expect(recordTags(run)).toEqual(wrote);
        expect(saved(run).at(-1)?.body).toMatchObject({
          result: { _tag: "Failed", why: { reason } },
        });
        expect(JSON.parse(run.body)).toEqual({ records: saved(run).map((entry) => entry.body) });
        expect(seenRoutes(run).slice(-3)).toEqual([routes.ref, routes.move, REVOKE_ROUTE]);
        expect(run.seen.at(-1)?.token).toBe(draw.token);
        noPrivateValues(run, draw, [marker]);
      }
    }),
  runs,
);

it.effect.prop(
  "H5: an out-of-scope installation token is revoked before it can reach Git Data",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const repositories = [draw.repository, draw.otherRepository].map((full_name, index) => ({
        id: index + 1,
        name: full_name.split("/")[1],
        full_name,
      }));
      const cases: ReadonlyArray<Setup> = [
        { tokenFields: { permissions: { contents: "read" } } },
        { tokenFields: { permissions: { contents: "write", issues: "read" } } },
        { tokenFields: { permissions: { contents: "write", metadata: "write" } } },
        { tokenFields: { permissions: { contents: "write", issues: "write" } }, wider: true },
        { tokenFields: { repositories: repositories.slice(1) } },
        { tokenFields: { repositories } },
        { tokenFields: { repository_selection: "all" } },
        { tokenFields: { repository_selection: undefined } },
        { tokenFields: { single_file: "one.txt" } },
        { tokenStatus: 200 },
      ];

      for (const setup of cases) {
        const { host, world } = setupFor(draw, setup);
        const run = yield* World.send(world, request(draw));
        expect(run.status).toBe(502);
        expect(recordTags(run)).toEqual(["Decided", "Decided", "GrantFailed"]);
        expect(seenRoutes(run)).toContain(TOKEN_ROUTE);
        expect(seenRoutes(run).some((route) => route.includes("/git/"))).toBe(false);
        expect(seenRoutes(run).filter((route) => route === REVOKE_ROUTE)).toHaveLength(1);
        expect(seenRoutes(run).at(-1)).toBe(REVOKE_ROUTE);
        expect(run.seen.at(-1)?.token).toBe(draw.token);
        expect(host.at(draw.branch)).toBe(draw.parent);
        noPrivateValues(run, draw);
      }
    }),
  runs,
);

const expectStale = (draw: Example, run: World.Run) => {
  expect(run.status).toBe(409);
  expect(recordTags(run)).toEqual(wrote);
  expect(JSON.parse(run.body)).toEqual({ records: saved(run).map((entry) => entry.body) });
  expect(saved(run).at(-1)?.body).toMatchObject({
    asker: draw.asker.name,
    for: { repository: draw.repository, branch: draw.branch, old: draw.parent },
    result: { _tag: "Failed", why: { reason: "ref_moved" } },
  });
  expect(saved(run).at(-1)?.body).not.toHaveProperty("result.next");
  expect(seenRoutes(run).slice(-2)).toEqual([routes.ref, REVOKE_ROUTE]);
  expect(run.seen.at(-2)).toMatchObject({
    path: `/repos/${draw.repository}/git/ref/${encodeURIComponent(`heads/${draw.branch}`)}`,
    token: draw.token,
  });
  expect(run.seen.at(-1)?.token).toBe(draw.token);
  expect(seenRoutes(run)).not.toContain(routes.move);
  expect(seenRoutes(run)).not.toContain(routes.create);
  noPrivateValues(run, draw);
};

it.effect.prop(
  "H2: a stale parent keeps a failed record and leaves the branch where it was",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const input = request(draw);
      for (const head of [draw.held, null]) {
        const { host, world } = setupFor(draw, { head });
        expectStale(draw, yield* World.send(world, input));
        expect(host.at(draw.branch)).toBe(head ?? undefined);
      }

      const { host, world } = setupFor(draw);
      const first = yield* World.send(world, input);
      expect(first.status).toBe(200);
      expect(host.at(draw.branch)).toBe(draw.made);
      const repeated = yield* World.send(world, input);
      expectStale(draw, repeated);
      expect(host.at(draw.branch)).toBe(draw.made);
      expect(saved(repeated).at(-1)?.id).not.toBe(saved(first).at(-1)?.id);
    }),
  runs,
);

// L6 of the plan for ticket 3803, for a host commit. Plant: ignore the start's failure and commit anyway (the unreachable class moves the
// branch); draw a fresh id when retrying the start (the lost reply class keeps two starts).
it.effect.prop(
  "L6 commits: a commit start that is not kept sends nothing and leaves the branch where it was, and the ask answers 503; one kept whose reply was lost is sent again under the same id and the branch moves once",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const how of ["Unreachable", "TooBig", "LostReply"] as const) {
        let tries = 0;
        const { host, world } = setupFor(draw);
        const run = yield* World.send(
          {
            ...world,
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
                      new Unreachable({ cause: Redacted.make(draw.message) }),
                    );
                    return how === "LostReply" ? Effect.andThen(append, lost) : lost;
                  }),
              } satisfies RemoteLedger["Service"]),
          },
          request(draw),
        );
        if (how === "LostReply") {
          expect(run.status, how).toBe(200);
          expect(
            seenRoutes(run).filter((route) => route === routes.move),
            how,
          ).toHaveLength(1);
          expect(recordTags(run), how).toEqual(wrote);
          expect(host.at(draw.branch), how).toBe(draw.made);
        } else {
          expect(run.status, how).toBe(503);
          expect(
            seenRoutes(run).filter((route) => !APP_ROUTES.includes(route) && route !== USER_ROUTE),
            how,
          ).toEqual([REVOKE_ROUTE]);
          expect(recordTags(run), how).toEqual(wrote.slice(0, -2));
          expect(host.at(draw.branch), how).toBe(draw.parent);
        }
        noPrivateValues(run, draw);
      }
    }),
  runs,
);
