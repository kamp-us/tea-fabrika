import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Option, Redacted, Result, Layer } from "effect";
import { TestClock } from "effect/testing";

import type { Action } from "../AccessGrant.ts";
import * as Author from "../Author.ts";
import { changeScene, changeWorld } from "../ChangeRequest.test-support.ts";
import * as ChangeRequest from "../ChangeRequest.ts";
import * as ChangeRequests from "../ChangeRequests.ts";
import {
  changeId,
  failureWord,
  path,
  SEED,
  shown,
  traced,
  withMost,
} from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import { Read } from "../Read.ts";
import {
  asked,
  ManyPulls,
  NEVER_WAIT,
  onePull,
  pullPages,
  raw,
  recorded,
  sent,
  toPull,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { grantOf, GRANT_SECRET } from "./Grants.test-support.ts";
import { PostPull } from "./Routes.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const LIST = ManyPulls.route;
const CREATE = PostPull.route;
const access = ["open", "close"] as const;

const underGrant = <A, E>(
  repository: ChangeRequest.ChangeRequestId["repository"],
  call: Effect.Effect<A, E, CodeHost.CodeHost | CodeHost.OpenWriter | CodeHost.CloseWriter>,
  replies: ReadonlyArray<GitHubTest.Answer>,
  options: {
    readonly most?: number;
    readonly actions?: ReadonlyArray<Action>;
    readonly expired?: boolean;
  } = {},
) =>
  Effect.gen(function* () {
    const expires = DateTime.add(yield* DateTime.now, { seconds: 1 });
    const grant = yield* grantOf(repository, options.actions ?? access, expires);
    if (options.expired === true) yield* TestClock.adjust("1 second");
    return yield* Effect.gen(function* () {
      const trace = yield* traced(Effect.result(call));
      return { ...trace, requests: yield* sent };
    }).pipe(
      Effect.provide(
        CodeHostGitHub.granted(grant, withMost(options.most ?? 1000)).pipe(
          Layer.provideMerge(recorded(GitHubTest.layer(replies, NEVER_WAIT))),
        ),
      ),
    );
  });

const word = (result: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isFailure(result) ? failureWord(result.failure) : "answers";

const read = <A>(query: Read<A>) => CodeHost.CodeHost.use((host) => host.get(query));

const sourceOf = (ask: ChangeRequest.OpenAsk) =>
  new ChangeRequest.SourceBranch({
    repository: Option.some(ask.source.repository),
    name: ask.source.name,
  });

const scoped = (ask: ChangeRequest.OpenAsk, reverse = false) =>
  new ChangeRequest.Filter({
    states: reverse ? ["Open", "Draft"] : ["Draft", "Open"],
    source: sourceOf(ask),
  });

const assertLookup = (
  request: GitHub.Request,
  repository: string,
  ask: ChangeRequest.OpenAsk,
  page: number,
) => {
  expect(request.route).toBe(LIST);
  expect(asked(request)).toBe(repository);
  expect(request.query).toEqual({
    state: "open",
    head: `${ask.source.repository.split("/")[0]}:${ask.source.name}`,
    per_page: page === 1 ? 100 : "100",
    ...(page === 1 ? {} : { page: String(page) }),
  });
  expect(request.auth._tag).toBe("Token");
  if (request.auth._tag === "Token") expect(Redacted.value(request.auth.token)).toBe(GRANT_SECRET);
};

it.effect.prop(
  "G12 scoped lookup checks every page for exact live sources, sorts and counts only matches",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      for (const ask of world.asks) {
        const { repository } = world;
        const source = sourceOf(ask);
        const low = new ChangeRequest.Open({
          ...world.open,
          id: changeId(repository, drawn.number + 8),
          source,
        });
        const high = new ChangeRequest.Draft({
          ...world.open,
          id: changeId(repository, drawn.number + 9),
          source,
          _tag: "Draft",
        });
        const near = [
          ...world.near.slice(0, 2).map(
            (each) =>
              new ChangeRequest.Open({
                ...each,
                source: new ChangeRequest.SourceBranch({ ...source, name: each.source.name }),
              }),
          ),
          new ChangeRequest.Open({
            ...world.near[2]!,
            source: new ChangeRequest.SourceBranch({
              ...source,
              repository: Option.some(path(`${ask.source.repository.split("/")[0]}/another`)),
            }),
          }),
          ...(ask.source.repository === repository
            ? []
            : [
                new ChangeRequest.Open({
                  ...world.near[2]!,
                  id: changeId(repository, drawn.number + 7),
                  source: new ChangeRequest.SourceBranch({
                    ...source,
                    repository: Option.some(path(ask.source.repository.toUpperCase())),
                  }),
                }),
              ]),
          world.near[3]!,
          new ChangeRequest.Closed({ ...world.closed, source }),
          new ChangeRequest.Merged({ ...world.merged, source }),
        ];
        const lists = [pullPages([[...near.map(toPull), toPull(high)], [toPull(low)]])];
        const found = yield* underGrant(
          repository,
          ChangeRequests.openOrFind(repository, ask),
          lists,
        );
        expect(word(found.answer)).toBe("answers");
        expect(Result.getOrThrow(found.answer)).toEqual(low);
        expect(found.requests).toHaveLength(2);
        found.requests.forEach((request, index) =>
          assertLookup(request, repository, ask, index + 1),
        );
        expect(
          found.spans.filter((span) => span.name.startsWith("codehost.")).map((span) => span.name),
        ).toEqual([
          "codehost.openOrFind",
          "codehost.get", // One read span can cover more than one GitHub page.
        ]);
        const query = Read.changeRequests(repository, scoped(ask, true));
        expect(
          Result.getOrThrow(
            (yield* underGrant(repository, read(query), lists, { most: 2 })).answer,
          ),
        ).toEqual([low, high]);
        const over = yield* underGrant(
          repository,
          read(query),
          [pullPages([near.map(toPull), [toPull(high)], [toPull(low)], []])],
          { most: 1 },
        );
        expect(word(over.answer)).toBe("TooMany");
        expect(over.requests).toHaveLength(3);
      }
    }),
  RUNS,
);

it.effect.prop(
  "G12 scoped lookup refuses wider filters, other targets, expired grants and grants without open",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const { repository } = world;
      const good = scoped(world.asks[1]);
      const source = sourceOf(world.asks[1]);
      const filterCases = [
        new ChangeRequest.Filter({}),
        new ChangeRequest.Filter({ states: ["Draft", "Open"] }),
        new ChangeRequest.Filter({
          states: ["Draft", "Open"],
          source: new ChangeRequest.SourceBranch({ ...source, repository: Option.none() }),
        }),
        new ChangeRequest.Filter({ source }),
        new ChangeRequest.Filter({ source, states: ["Open"] }),
        new ChangeRequest.Filter({ source, states: ["Open", "Open"] }),
        new ChangeRequest.Filter({ source, states: ["Draft", "Open", "Open"] }),
        new ChangeRequest.Filter({ source, states: ["Draft", "Closed"] }),
        new ChangeRequest.Filter({ ...good, author: Author.ghost }),
      ];
      const filters = filterCases.map((filter) => ({
        query: Read.changeRequests(repository, filter),
        label: JSON.stringify(filter),
      }));
      const cases = [
        ...filters,
        { label: "single", query: Read.changeRequest(world.open.id) },
        { label: "another target", query: Read.changeRequests(world.other, good) },
        { label: "case alias", query: Read.changeRequests(path(repository.toUpperCase()), good) },
        {
          label: "expired",
          query: Read.changeRequests(repository, good),
          options: { expired: true },
        },
        {
          label: "close only",
          query: Read.changeRequests(repository, good),
          options: { actions: ["close"] as const },
        },
      ];
      for (const { query, label, ...each } of cases) {
        const { answer, requests } = yield* underGrant(
          repository,
          CodeHost.CodeHost.use((host) => host.get<unknown>(query)),
          [pullPages([[]]), onePull(toPull(world.open))],
          "options" in each ? each.options : {},
        );
        expect(word(answer), label).toBe(
          label === "expired" ? "HostRefused expired" : "HostRefused grant",
        );
        expect(requests, label).toEqual([]);
      }
      // A broad reader may use the same query and keeps its existing unscoped route.
      const broad = yield* underGrant(
        repository,
        read(Read.changeRequests(repository, good)),
        [pullPages([[]])],
        {
          actions: ["read"],
        },
      );
      expect(Result.getOrThrow(broad.answer)).toEqual([]);
      expect(broad.requests.map(({ query }) => query)).toEqual([{ state: "open", per_page: 100 }]);
    }),
  RUNS,
);

it.effect.prop(
  "G12 scoped lookup never opens on a failed page or a wrong base repository",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const { repository } = world;
      const ask = world.asks[1];
      const live = toPull(new ChangeRequest.Open({ ...world.open, source: sourceOf(ask) }));
      const wrongBase = { ...live, base: { ...live.base, repo: toPull(world.remote).base.repo } };
      for (const page of [1, 2]) {
        const paged = pullPages(page === 1 ? [[live]] : [[live], []]);
        for (const [status, body, expected] of [
          [503, "{}", "HostUnavailable"],
          [200, "not JSON", "HostUnreadable"],
          [200, JSON.stringify([wrongBase]), "HostUnreadable"],
        ] as const) {
          const answer = {
            route: LIST,
            reply: (request: GitHub.Request) =>
              Number(request.query["page"] ?? 1) === page
                ? raw(LIST, status, body).reply(request)
                : paged.reply(request),
          };
          const result = yield* underGrant(repository, ChangeRequests.openOrFind(repository, ask), [
            answer,
          ]);
          expect(word(result.answer), `page ${page}: ${body}`).toBe(expected);
          expect(result.requests).toHaveLength(page);
          result.requests.forEach((request, index) =>
            assertLookup(request, repository, ask, index + 1),
          );
        }
      }
    }),
  RUNS,
);

it.effect.prop(
  "G12 empty scoped lookup opens once and a racing duplicate triggers one exact reread",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const { repository } = world;
      const ask = world.asks[1];
      const live = new ChangeRequest.Open({ ...world.open, source: sourceOf(ask) });
      const made = new ChangeRequest.Open({ ...live, target: ask.target });
      const duplicate = raw(
        CREATE,
        422,
        JSON.stringify({
          message: "Validation Failed",
          errors: [
            {
              resource: "PullRequest",
              code: "custom",
              message: `A pull request already exists for ${ask.source.repository.split("/")[0]}:${ask.source.name}.`,
            },
          ],
        }),
      );
      for (const [create, reread, outcome] of [
        [raw(CREATE, 201, JSON.stringify(toPull(made))), undefined, made],
        [duplicate, pullPages([[toPull(live)]]), live],
        [duplicate, pullPages([[]]), "HostUnreadable"],
        [duplicate, raw(LIST, 503, "{}"), "HostUnavailable"],
        [duplicate, raw(LIST, 200, "not JSON"), "HostUnreadable"],
      ] as const) {
        let lookups = 0;
        const empty = pullPages([[]]);
        const result = yield* underGrant(repository, ChangeRequests.openOrFind(repository, ask), [
          {
            route: LIST,
            reply: (request) => (++lookups === 1 ? empty : (reread ?? empty)).reply(request),
          },
          create,
        ]);
        if (typeof outcome === "string") expect(word(result.answer)).toBe(outcome);
        else expect(Result.getOrThrow(result.answer)).toEqual(outcome);
        expect(result.requests.map(({ route }) => route)).toEqual(
          reread === undefined ? [LIST, CREATE] : [LIST, CREATE, LIST],
        );
        for (const request of result.requests) {
          expect(request.auth._tag).toBe("Token");
          if (request.auth._tag === "Token")
            expect(Redacted.value(request.auth.token)).toBe(GRANT_SECRET);
          if (request.route === LIST) assertLookup(request, repository, ask, 1);
        }
        const spans = result.spans.filter((span) => span.name.startsWith("codehost."));
        expect(spans.map(({ name }) => name)).toEqual(
          reread === undefined
            ? ["codehost.openOrFind", "codehost.get", "codehost.open"]
            : ["codehost.openOrFind", "codehost.get", "codehost.open", "codehost.get"],
        );
        for (const span of spans) {
          expect(span.status._tag).toBe("Ended");
          expect(shown(span).join(" ")).not.toContain(world.marker);
          expect(shown(span).join(" ")).not.toContain(GRANT_SECRET);
        }
      }
    }),
  RUNS,
);

it.effect.prop(
  "G12 scoped pagination refuses a link that changes the lookup query",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const {
        repository,
        asks: [, ask],
      } = changeWorld(drawn);
      const head = `${ask.source.repository.split("/")[0]}:${ask.source.name}`;
      for (const query of [
        { state: "open" },
        { state: "closed", head },
        { state: "open", head: `${head}-other` },
        { state: "open", head, base: ask.target },
      ]) {
        const list = pullPages([[], []]);
        const params = new URLSearchParams({ ...query, per_page: "100", page: "2" });
        const changed = {
          route: LIST,
          reply: (request: GitHub.Request) => {
            const reply = list.reply(request);
            return request.query["page"] === undefined
              ? {
                  ...reply,
                  headers: {
                    ...reply.headers,
                    link: `<https://api.github.com${request.path}?${params}>; rel="next"`,
                  },
                }
              : reply;
          },
        };
        const result = yield* underGrant(repository, ChangeRequests.openOrFind(repository, ask), [
          changed,
        ]);
        expect(word(result.answer)).toBe("HostUnreadable");
        expect(result.requests).toHaveLength(1);
        assertLookup(result.requests[0]!, repository, ask, 1);
      }
    }),
  RUNS,
);

it.effect.prop(
  "G12 scoped pages keep the authorized source even if the caller changes the filter",
  { drawn: changeScene },
  ({ drawn }) =>
    Effect.gen(function* () {
      const world = changeWorld(drawn);
      const {
        repository,
        asks: [local, fork],
      } = world;
      const filter = scoped(fork);
      const exact = new ChangeRequest.Open({ ...world.open, source: sourceOf(fork) });
      const pages = pullPages([[], [toPull(world.draft), toPull(exact)]]);
      const changing = {
        route: LIST,
        reply: (request: GitHub.Request) => {
          if (request.query["page"] === undefined) {
            expect(Reflect.set(filter, "source", sourceOf(local))).toBe(true);
            expect(Reflect.set(filter, "matches", () => true)).toBe(true);
          }
          return pages.reply(request);
        },
      };
      const result = yield* underGrant(repository, read(Read.changeRequests(repository, filter)), [
        changing,
      ]);
      expect(Result.getOrThrow(result.answer)).toEqual([exact]);
      expect(result.requests).toHaveLength(2);
      result.requests.forEach((request, index) =>
        assertLookup(request, repository, fork, index + 1),
      );
    }),
  RUNS,
);
