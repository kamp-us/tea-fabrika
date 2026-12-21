// N0 to N3 of the plan for ticket 3920: the grant route's own 409 for a bot write whose grant kept no GitHub repository id. No GitHub answer
// reaches that branch today (the token answer's repository always has an id), so this file swaps `grants` of `@kalfa/codehost/github` for
// one that drops `repositoryId` from each grant it gives; everything else in the module, and every check before the grant, is the real code.
// For open, close, comment and commit, the route answers 409 `no_repository_id` with the kept records, sends no write to GitHub, and tries no
// write start (the bot write gate would refuse one with the same reply, so the append count is what shows the route's own branch).
import { expect, it } from "@effect/vitest";
import { AccessGrant } from "@kalfa/codehost";
import type * as GitHubTest from "@kalfa/github/test";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Effect, Layer, Schema } from "effect";
import { vi } from "vitest";

import { routes as commitRoutes } from "./commit-answers.test-support.ts";
import {
  APP_ID,
  APP_ROUTE,
  CLOSE_PULL_ROUTE,
  COMMENT_ROUTE,
  GET_PULL_ROUTE,
  INSTALLATION_ROUTE,
  ISSUE_ROUTE,
  LIST_PULLS_ROUTE,
  POST_PULL_ROUTE,
  REVOKE_ROUTE,
  TOKEN_ROUTE,
  USER_ROUTE,
} from "./github-answers.test-support.ts";
import * as World from "./grant-world.test-support.ts";
import * as Law from "./laws.test-support.ts";
import { STREAM } from "./Record.ts";
import * as Target from "./Target.ts";

/** The same grants service, but each grant it gives has no `repositoryId`; its secret and its revoke are kept. */
const withoutRepositoryId = <R>(
  layer: Layer.Layer<AccessGrant.AccessGrants, never, R>,
): Layer.Layer<AccessGrant.AccessGrants, never, R> =>
  Layer.effect(
    AccessGrant.AccessGrants,
    Effect.map(Effect.service(AccessGrant.AccessGrants), (inner) =>
      AccessGrant.AccessGrants.of({
        ...inner,
        grant: (ask) =>
          Effect.map(inner.grant(ask), (granted) => {
            const { repositoryId: _, ...rest } = granted.given;
            return new AccessGrant.AccessGrant({
              given: new AccessGrant.Given(rest),
              secret: granted.secret,
              revoke: granted.revoke,
            });
          }),
      }),
    ),
  ).pipe(Layer.provide(layer));

vi.mock(import("@kalfa/codehost/github"), async (importOriginal) => {
  const original = await importOriginal();
  return {
    ...original,
    grants: (settings, options) => withoutRepositoryId(original.grants(settings, options)),
  };
});

const runs = { arbitrary: { runs: runsFor({ fast: 8, full: 40 }), seed: Law.SEED } };
const drawn = {
  name: Law.askerName,
  bearer: Law.token,
  token: Law.token,
  key: Law.pick([0, 1]),
  repository: Law.pick(Law.REPOSITORIES),
  place: Law.askerName,
  word: Law.askerName,
  number: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 }))),
};

type Draw = {
  readonly [K in keyof typeof drawn]: (typeof drawn)[K] extends Arbitrary.Arbitrary<infer A>
    ? A
    : never;
};

/**
 * Each bot write the route starts, as its own law file builds it: the actions its asker holds (every one the host gives for it, so open and
 * close each need both), its repository and its body.
 */
interface Operation {
  readonly actions: ReadonlyArray<Law.Action>;
  readonly repository: string;
  readonly input: object;
}

const operations = {
  open: ({ repository, word }: Draw) => ({
    actions: ["open", "close"],
    repository,
    input: {
      _tag: "OpenChangeRequest",
      repository,
      source: `work/${word}`,
      target: `Main-${word}`,
      title: `Draft ${word}`,
    },
  }),
  close: ({ repository, number, word }: Draw) => ({
    actions: ["open", "close"],
    repository,
    input: {
      _tag: "CloseChangeRequest",
      on: { repository, number },
      note: ` \t**${word}** café 漢字\n `,
    },
  }),
  comment: ({ place, number, word }: Draw) => ({
    actions: ["comment"],
    repository: `kamp-us/${place}`,
    input: {
      _tag: "CommentOnIssue",
      on: { repository: `kamp-us/${place}`, number },
      text: ` \t **${word}** 漢字\n `,
    },
  }),
  // HostCommit.test.ts commits on its one fixed repository.
  commit: ({ token, word }: Draw) => ({
    actions: ["push"],
    repository: "kamp-us/tea-fabrika",
    input: {
      _tag: "CommitOnBranch",
      repository: "kamp-us/tea-fabrika",
      on: { _tag: "OnBranch", branch: `fabrikalfa/try/${word}`, parent: `a${token.slice(0, 39)}` },
      changes: [[`${word}-試し.txt`, "aGVsbG8="]],
      message: `  ${word} 試し\n`,
    },
  }),
} satisfies Record<string, (draw: Draw) => Operation>;

/** Every route a write could go on. Each is answered, so a write that is sent is seen, not a stand-in death. */
const WRITE_ROUTES: ReadonlyArray<GitHubTest.Answer["route"]> = [
  ISSUE_ROUTE,
  COMMENT_ROUTE,
  LIST_PULLS_ROUTE,
  POST_PULL_ROUTE,
  GET_PULL_ROUTE,
  CLOSE_PULL_ROUTE,
  ...Object.values(commitRoutes),
];
const refusedWrite: ReadonlyArray<GitHubTest.Answer> = WRITE_ROUTES.map((route) => ({
  route,
  reply: () => ({
    status: 422,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ message: "the law answers no write" }),
  }),
}));

/** The only routes a grant with no repository id goes on: the App, its installation, the token, the bot, and the token's revoke. */
const GRANT_ROUTES = [APP_ROUTE, INSTALLATION_ROUTE, TOKEN_ROUTE, USER_ROUTE, REVOKE_ROUTE];

const ask = (data: Draw, operation: keyof typeof operations) => {
  const { actions, repository, input } = operations[operation](data);
  const asker = { name: data.name, binding: Law.bindingOf(data.name), token: data.bearer };
  const installationToken = `ghs_law_${data.token}`;
  const world: World.World = {
    file: Law.tomlOf({
      appId: APP_ID,
      askers: [asker],
      rows: [...actions.map((action) => Law.holds(data.name, action, repository)), Law.FETCHER],
    }),
    env: Law.envOf(Law.keyAt(data.key).pkcs8, [asker]),
    answers: [
      ...Law.answers({ appId: APP_ID, repository, installationToken, host: "good" }),
      ...refusedWrite,
    ],
  };
  return Effect.map(
    World.send(world, {
      method: "POST",
      authorization: `Bearer ${asker.token}`,
      body: JSON.stringify(input),
    }),
    (run) => ({ run, installationToken, held: actions.length }),
  );
};

const refusedForNoId = (operation: keyof typeof operations) => (data: Draw) =>
  Effect.gen(function* () {
    const { run, installationToken, held } = yield* ask(data, operation);
    const kept = run.records.map((record) => record._tag);

    // N0: the grant reached and was kept, and the double took: its given names no repository id.
    expect(kept, "the asker's decisions, the key's, then the grant").toEqual([
      ...Array.from({ length: held + 1 }, () => "Decided"),
      "Granted",
    ]);
    const granted = run.records.at(-1);
    expect(
      granted?._tag === "Granted" && !("repositoryId" in granted.given),
      "the kept grant has no repository id",
    ).toBe(true);

    // N1: 409 no_repository_id, with exactly the records kept.
    expect(run.status).toBe(409);
    expect(JSON.parse(run.body)).toEqual({
      records: run.entries.filter(({ stream }) => stream === STREAM).map(({ body }) => body),
      refused: "no_repository_id",
    });

    // N2: no write reaches GitHub, and the token is revoked once.
    expect(run.seen.map(({ route }) => route)).toEqual(GRANT_ROUTES);
    expect(run.seen.filter(({ route }) => route === REVOKE_ROUTE)).toMatchObject([
      { token: installationToken },
    ]);

    // N3: no write start is tried: every append tried is kept, and none is on a write target's stream.
    expect(run.appends, "appends tried").toBe(run.entries.length);
    expect(run.entries.filter(({ stream }) => stream.startsWith(Target.PREFIX))).toEqual([]);
  });

it.effect.prop(
  "N0-N3 open: a grant with no repository id gets 409 no_repository_id, sends no write and tries no write start",
  drawn,
  refusedForNoId("open"),
  runs,
);

it.effect.prop(
  "N0-N3 close: a grant with no repository id gets 409 no_repository_id, sends no write and tries no write start",
  drawn,
  refusedForNoId("close"),
  runs,
);

it.effect.prop(
  "N0-N3 comment: a grant with no repository id gets 409 no_repository_id, sends no write and tries no write start",
  drawn,
  refusedForNoId("comment"),
  runs,
);

it.effect.prop(
  "N0-N3 commit: a grant with no repository id gets 409 no_repository_id, sends no write and tries no write start",
  drawn,
  refusedForNoId("commit"),
  runs,
);
