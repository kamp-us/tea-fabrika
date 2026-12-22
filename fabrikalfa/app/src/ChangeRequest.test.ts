import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Schema } from "effect";

import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { STREAM } from "./Record.ts";

const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 40 }), seed: Law.SEED } };
const actions = ["open", "close"] as const;
const drawn = {
  appId: Law.appId,
  name: Law.askerName,
  token: Law.token,
  repository: Law.pick(Law.REPOSITORIES),
  branch: Law.askerName,
  number: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))),
};

type Draw = {
  readonly [K in keyof typeof drawn]: (typeof drawn)[K] extends Arbitrary.Arbitrary<infer A>
    ? A
    : never;
};
type Action = (typeof actions)[number];

const example = ({ appId, name, token, repository, branch, number }: Draw) => {
  const asker = { name, binding: Law.bindingOf(name), token };
  const open = {
    _tag: "OpenChangeRequest",
    repository,
    source: `work/${branch}`,
    target: `Main-${branch}`,
    title: `Draft ${branch}`,
  };
  const close = {
    _tag: "CloseChangeRequest",
    on: { repository, number },
    note: ` \t**${branch}** café 漢字\n `,
  };
  const world = (rows: ReadonlyArray<Law.Row>): World.World => ({
    file: Law.tomlOf({ appId, askers: [asker], rows: [...rows, Law.FETCHER] }),
    env: Law.envOf(Law.keyAt(0).pkcs8, [asker]),
    answers: Law.answers({
      appId,
      repository,
      installationToken: "ghs_change_request",
      host: "good",
    }),
  });
  const holds = (action: Action, place: string = repository) => Law.holds(name, action, place);
  return { asker, repository, open, close, world, holds };
};

type Example = ReturnType<typeof example>;

const signed = (draw: Example, input: unknown): World.RequestInput => ({
  method: "POST",
  authorization: `Bearer ${draw.asker.token}`,
  body: JSON.stringify(Law.identified(input)),
});

const expectDecisions = (run: World.Run, draw: Example, allowed: ReadonlyArray<Action>) => {
  const request = expect.stringContaining("fabrikalfa/requests/");
  expect(run.entries.map(({ stream, type }) => [stream, type])).toEqual([
    [request, "Requested"],
    ...actions.map(() => [STREAM, "Decided"]),
    [request, "Answered"],
  ]);
  expect(run.records).toMatchObject(
    actions.map((permission) => ({
      _tag: "Decided",
      asker: draw.asker.name,
      for: {
        subject: `asker:${draw.asker.name}`,
        permission,
        object: `repository:${draw.repository}`,
      },
      result: allowed.includes(permission) ? "allowed" : "refused",
    })),
  );
  expect(JSON.parse(run.body)).toEqual({
    records: run.entries.filter(({ stream }) => stream === STREAM).map(({ body }) => body),
  });
  expect(run.seen).toEqual([]);
};

it.effect.prop(
  "P1: signed change requests reach permission checks and bad bearers or bodies have no effects",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const { open, close } = draw;
      const valid = [open, { ...open, description: ` \n_${data.branch}_ café\n` }, close];
      const world = draw.world([]);
      const accepted = yield* Effect.forEach(valid, (body) =>
        World.send(world, signed(draw, body)),
      );
      expect(
        accepted.map(({ status }) => status),
        "open, open with description, and close reach permission checks",
      ).toEqual([403, 403, 403]);
      for (const run of accepted) expectDecisions(run, draw, []);

      const blank = ["", " \u2003\u00a0\n"];
      const invalid = [
        { ...open, repository: `/${draw.repository}` },
        { ...open, source: `${open.source}//head` },
        { ...open, target: `${open.target}..base` },
        ...blank.map((title) => ({ ...open, title })),
        { ...close, on: { ...close.on, repository: `/${draw.repository}` } },
        ...[0, -data.number, data.number + 0.5].map((number) => ({
          ...close,
          on: { ...close.on, number },
        })),
        ...blank.map((note) => ({ ...close, note })),
        { ...open, asker: "other" },
        { ...open, actions: ["read"] },
        { ...open, draft: false },
        { ...open, sourceRepository: `${draw.repository}-fork` },
        { ...close, asker: "other" },
        { ...close, on: { ...close.on, extra: true } },
      ];

      const unauthenticated = valid.flatMap((input) => {
        const body = JSON.stringify(input);
        return [
          { method: "POST", body },
          { method: "POST", body, authorization: `Bearer unknown-${data.token}` },
        ];
      });
      for (const { request, status } of [
        ...invalid.map((input) => ({ request: signed(draw, input), status: 400 })),
        ...unauthenticated.map((request) => ({ request, status: 401 })),
      ]) {
        const run = yield* World.send(world, request);
        expect(run.status, request.body).toBe(status);
        expect(run.reads).toBe(0);
        expect(run.appends).toBe(0);
        expect(run.entries).toEqual([]);
        expect(run.seen).toEqual([]);
      }
    }),
  runs,
);

it.effect.prop(
  "P2: either missing permission on the exact repository stops both asks before key access or GitHub traffic",
  drawn,
  (data) =>
    Effect.gen(function* () {
      const draw = example(data);
      const elsewhere = `${draw.repository}-other`;
      const cases = [
        { rows: [draw.holds("open")], allowed: ["open"] },
        { rows: [draw.holds("close")], allowed: ["close"] },
        { rows: actions.map((action) => draw.holds(action, elsewhere)), allowed: [] },
      ] as const;
      for (const { rows, allowed } of cases) {
        const world = draw.world(rows);
        const refused = yield* Effect.forEach([draw.open, draw.close], (body) =>
          World.send(world, signed(draw, body)),
        );
        expect(
          refused.map(({ status }) => status),
          `open and close with permissions [${allowed.join(", ")}]`,
        ).toEqual([403, 403]);
        for (const run of refused) expectDecisions(run, draw, allowed);
      }
    }),
  runs,
);
