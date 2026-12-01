import { expect, it } from "@effect/vitest";
import { type RemoteLedger, Unreachable } from "@kalfa/ledger";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Redacted, Schema } from "effect";
import { Base64 } from "effect/encoding";
import { gitData, routes } from "./commit-answers.test-support.ts";
import { APP_ID, REVOKE_ROUTE, TOKEN_ROUTE } from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { STREAM } from "./Record.ts";

const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 40 }), seed: 2670 } };
const cases = {
  name: Law.askerName,
  place: Law.askerName,
  word: Law.askerName,
  hex: Law.token,
  bearer: Law.token,
  token: Law.token,
  key: Law.pick([0, 1]),
  bytes: Arbitrary.array(Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 255 }))), {
    maxLength: 12,
  }),
};

type Draw = {
  readonly [K in keyof typeof cases]: (typeof cases)[K] extends Arbitrary.Arbitrary<infer A> ? A : never;
};

const example = ({ name, place, word, hex, bearer, token, key, bytes }: Draw) => {
  const repository = "kamp-us/tea-fabrika";
  const branch = `fabrikalfa/try/${word}`;
  const parent = `a${hex.slice(0, 39)}`;
  const held = `b${hex.slice(0, 39)}`;
  const made = `c${hex.slice(0, 39)}`;
  const path = `${word}-試し.txt`;
  const contents = Base64.encode(Uint8Array.from(bytes));
  const message = `  ${word} 試し\n`;
  const asker = { name, token: bearer, binding: Law.bindingOf(name) };

  return {
    repository,
    otherRepository: `kamp-us/other-${place}`,
    branch,
    parent,
    held,
    made,
    path,
    contents,
    message,
    asker,
    key: Law.keyAt(key).pkcs8,
    token: `ghs_law_${token}`,
    input: {
      _tag: "CommitOnBranch",
      repository,
      on: { _tag: "OnBranch", branch, parent },
      changes: [[path, contents]],
      message,
    },
  };
};

type Example = ReturnType<typeof example>;

interface Setup {
  readonly head?: string;
  readonly rows?: ReadonlyArray<ReturnType<typeof Law.holds>>;
  readonly tokenFields?: object;
  readonly tokenStatus?: number;
  readonly wider?: boolean;
}

const setupFor = (draw: Example, setup: Setup = {}) => {
  const host = gitData({
    commits: [draw.parent, draw.held],
    branches: [[draw.branch, setup.head ?? draw.parent]],
    made: draw.made,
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
      ...Law.answers({ appId: APP_ID, repository: draw.repository, installationToken: draw.token, host: "good" }).map(
        (answer) => {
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
                repositories: [{ id: 1, name: draw.repository.split("/")[1], full_name: draw.repository }],
                ...setup.tokenFields,
              }),
            }),
          };
        },
      ),
      ...host.answers,
    ],
  };
  return { host, world };
};

const request = (draw: Example, input: unknown = draw.input) => ({
  method: "POST",
  authorization: `Bearer ${draw.asker.token}`,
  body: JSON.stringify(input),
});

const saved = (run: World.Run) => run.entries.filter((entry) => entry.stream === STREAM);
const recordTags = (run: World.Run) => saved(run).map((entry) => entry.type);
const seenRoutes = (run: World.Run) => run.seen.map((entry) => entry.route);
const wrote = ["Decided", "Decided", "Granted", "CommitWritten"];

it.effect.prop(
  "H1: the signed host commit uses only push and keeps the result after moving its branch",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      for (const tokenPermissions of [{ contents: "write" }, { contents: "write", metadata: "read" }]) {
        const { host, world } = setupFor(draw, { tokenFields: { permissions: tokenPermissions } });
        const run = yield* World.send(world, request(draw));
        expect(run.status).toBe(200);
        expect(host.at(draw.branch)).toBe(draw.made);
        expect(recordTags(run)).toEqual(wrote);
        expect(JSON.parse(run.body)).toEqual({ records: saved(run).map((entry) => entry.body) });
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
        expect(JSON.parse(step(routes.writeCommit)?.body ?? "{}")).toMatchObject({
          message: draw.message,
          parents: [draw.parent],
        });
        expect(JSON.parse(step(routes.writeCommit)?.body ?? "{}")).not.toHaveProperty("author");
        expect(JSON.parse(step(routes.writeCommit)?.body ?? "{}")).not.toHaveProperty("committer");
        expect(step(routes.move)).toMatchObject({
          token: draw.token,
          path: `/repos/${draw.repository}/git/refs/${encodeURIComponent(`heads/${draw.branch}`)}`,
          body: JSON.stringify({ sha: draw.made, force: false }),
        });
        expect(seenRoutes(run).slice(-3)).toEqual([routes.ref, routes.move, REVOKE_ROUTE]);
        expect(World.leaks(run, [draw.message, draw.token, draw.asker.token])).toEqual([]);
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
        [400, request(draw, { ...draw.input, repository: draw.otherRepository })],
        [400, request(draw, { ...draw.input, repository: draw.repository.toUpperCase() })],
        [400, request(draw, { ...draw.input, changes: [["../other", draw.contents]] })],
        [400, request(draw, { ...draw.input, changes: [[draw.path, "%%%"]] })],
        [400, request(draw, { ...draw.input, message: "a\0b" })],
        [400, request(draw, on({ branch: "main" }))],
        [400, request(draw, on({ branch: `someone/${draw.path}` }))],
        [400, request(draw, on({ branch: `fabrikalfa/try-${draw.path}` }))],
        [400, request(draw, on({ branch: "fabrikalfa/try" }))],
        [400, request(draw, on({ _tag: "NewBranch" }))],
        [400, request(draw, on({ branch: "bad..branch" }))],
        [400, request(draw, on({ parent: "not-a-commit" }))],
        [400, request(draw, on({ extra: true }))],
      ] as const;

      for (const [status, input] of checks) {
        const run = yield* World.send(world, input);
        expect(run.status).toBe(status);
        expect(run.entries).toEqual([]);
        expect(run.seen).toEqual([]);
      }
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
          index === 3
            ? [
                expect.objectContaining({ for: permission, result: "allowed" }),
                expect.objectContaining({ for: expect.objectContaining({ permission: "fetch" }), result: "refused" }),
              ]
            : [expect.objectContaining({ for: permission, result: "refused" })],
        );
        expect(recordTags(run)).toEqual(index === 3 ? ["Decided", "Decided"] : ["Decided"]);
      }
    }),
  runs,
);

it.effect.prop(
  "H6: a failed keep never sends a second host commit or a success without a record",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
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
                    const fail = Effect.fail(new Unreachable({ cause: Redacted.make("synthetic ledger fault") }));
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
      const cases: ReadonlyArray<Setup> = [
        { tokenFields: { permissions: { contents: "read" } } },
        { tokenFields: { permissions: { contents: "write", issues: "read" } } },
        { tokenFields: { permissions: { contents: "write", metadata: "write" } } },
        { tokenFields: { permissions: { contents: "write", issues: "write" } }, wider: true },
        { tokenFields: { repository_selection: "all" } },
        { tokenFields: { single_file: "one.txt" } },
        { tokenStatus: 200 },
      ];

      for (const setup of cases) {
        const { host, world } = setupFor(draw, setup);
        const run = yield* World.send(world, request(draw));
        expect(run.status).toBe(502);
        expect(recordTags(run)).toEqual(["Decided", "Decided", "GrantFailed"]);
        expect(saved(run).at(-1)?.body).toMatchObject({ why: { reason: "host_unreadable" } });
        expect(seenRoutes(run).slice(-2)).toEqual([TOKEN_ROUTE, REVOKE_ROUTE]);
        expect(run.seen.at(-1)?.token).toBe(draw.token);
        expect(host.at(draw.branch)).toBe(draw.parent);
      }
    }),
  runs,
);

it.effect.prop(
  "H2: a stale parent keeps a failed record and leaves the branch where it was",
  cases,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const { host, world } = setupFor(draw, { head: draw.held });
      const run = yield* World.send(world, request(draw));
      expect(run.status).toBe(409);
      expect(host.at(draw.branch)).toBe(draw.held);
      expect(recordTags(run)).toEqual(wrote);
      expect(JSON.parse(run.body)).toEqual({ records: saved(run).map((entry) => entry.body) });
      expect(saved(run).at(-1)?.body).toMatchObject({
        asker: draw.asker.name,
        for: { repository: draw.repository, branch: draw.branch, old: draw.parent },
        result: { _tag: "Failed", why: { reason: "ref_moved" } },
      });
      expect(saved(run).at(-1)?.body).not.toHaveProperty("result.next");
      expect(seenRoutes(run).slice(-2)).toEqual([routes.ref, REVOKE_ROUTE]);
      expect(seenRoutes(run)).not.toContain(routes.move);
      expect(seenRoutes(run)).not.toContain(routes.create);
    }),
  runs,
);
