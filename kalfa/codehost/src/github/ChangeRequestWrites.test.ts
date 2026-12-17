import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Effect, type Layer, Option, Result, Schema } from "effect";

import * as ChangeRequest from "../ChangeRequest.ts";
import { changeId, failureWord, SEED, type World } from "../CodeHost.test-support.ts";
import * as Writes from "./ChangeRequestWrites.ts";
import {
  failingAt,
  NEVER_WAIT,
  OnePull,
  onePull,
  PostAComment,
  type PullJson,
  raw,
  recorded,
  sent,
  toPull,
  worlds,
} from "./CodeHostGitHub.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const CREATE = "POST /repos/{owner}/{repo}/pulls";
const CLOSE = "PATCH /repos/{owner}/{repo}/pulls/{pull_number}";
const GET = OnePull.route;
const NOTE = PostAComment.route;
const noteReply = GitHubTest.answer(
  PostAComment,
  () => ({ id: 8, html_url: "https://example.test/comment" }),
  {
    status: 201,
  },
);

const withGitHub = <A, E>(
  call: Effect.Effect<A, E, GitHub.GitHub>,
  github: Layer.Layer<GitHub.GitHub>,
) =>
  Effect.gen(function* () {
    const result = yield* Effect.result(call);
    const requests = yield* sent;

    return {
      result,
      requests: requests.map(({ route, params, body }) => ({ route, params, payload: body })),
    };
  }).pipe(Effect.provide(recorded(github)));

const withReplies = <A, E>(
  call: Effect.Effect<A, E, GitHub.GitHub>,
  ...replies: ReadonlyArray<GitHubTest.Answer>
) => withGitHub(call, GitHubTest.layer(replies, NEVER_WAIT));

const word = (result: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isFailure(result) ? failureWord(result.failure) : "answers";

const pullFields = (world: World, sourceRepository = world.repository) => ({
  id: changeId(world.repository, world.scene.number),
  source: new ChangeRequest.SourceBranch({
    repository: Option.some(sourceRepository),
    name: world.shared,
  }),
  target: world.held[0]!.target,
  newest: world.held[0]!.newest,
  author: world.held[0]!.author,
  title: `Host title ${world.marker}`,
  description: `Host body ${world.marker}`,
});

const authoredPull = (
  world: World,
  tag: "Open" | "Draft",
  sourceRepository: World["repository"],
) => {
  const fields = pullFields(world, sourceRepository);
  return tag === "Draft" ? new ChangeRequest.Draft(fields) : new ChangeRequest.Open(fields);
};

const openAsk = (world: World, sourceRepository = world.repository, draft = false) =>
  new ChangeRequest.OpenAsk({
    source: { repository: sourceRepository, name: world.shared },
    target: world.held[0]!.target,
    draft,
    title: `Open ${world.marker}`,
    description: `Ask body\n\n${world.marker}`,
  });

const replyWithPull = (route: typeof CREATE | typeof CLOSE, pull: PullJson) =>
  raw(route, route === CREATE ? 201 : 200, JSON.stringify(pull));

const splitWorld = (world: World) => {
  const [owner, repository] = world.repository.split("/");
  return { owner, repo: repository };
};

it.effect.prop(
  "G1 Open sends the exact ask and returns the host's Draft or Open",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const params = splitWorld(world);
      const cases = [
        { source: world.repository, head: world.shared, label: "same repository" },
        {
          source: world.other,
          head: `${world.other.split("/")[0]}:${world.shared}`,
          label: "other owner",
        },
        {
          source: world.empty,
          head: world.shared,
          headRepo: world.empty,
          label: "same owner fork",
        },
      ];
      const reached = new Set<string>();

      for (const { source, head, headRepo, label } of cases) {
        for (const tag of ["Draft", "Open"] as const) {
          const ask = openAsk(world, source, tag === "Draft");
          const expected = authoredPull(world, tag, source);
          const pull = toPull(expected);
          const { result, requests } = yield* withReplies(
            Writes.open(world.repository, ask),
            replyWithPull(CREATE, { ...pull, base: { ...pull.base, sha: "8".repeat(40) } }),
          );

          expect(word(result), label).toBe("answers");
          expect(Result.getOrThrow(result), label).toEqual(expected);
          expect(requests, label).toEqual([
            {
              route: CREATE,
              params,
              payload: {
                head,
                base: ask.target,
                title: ask.title,
                body: ask.description,
                draft: ask.draft,
                ...(headRepo === undefined ? {} : { head_repo: headRepo }),
              },
            },
          ]);
          reached.add(`${label}: ${tag}`);
        }
      }

      expect(reached).toEqual(
        new Set(cases.flatMap(({ label }) => [`${label}: Draft`, `${label}: Open`])),
      );
    }),
  RUNS,
);

const validation = (entries: ReadonlyArray<Schema.Json>) =>
  raw(CREATE, 422, JSON.stringify({ message: "Validation Failed", errors: entries }));

it.effect.prop(
  "G2 Open gives a specific refusal only for proven duplicates or missing branches",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const ask = openAsk(world);
      const { owner } = splitWorld(world);
      const custom = (message: string) => ({ resource: "PullRequest", code: "custom", message });
      // The duplicate shape was reported against REST by github.com/google/go-github/issues/1441.
      const duplicate = custom(`A pull request already exists for ${owner}:${ask.source.name}.`);
      // These missing entries are synthetic. GitHub documents the "missing" code for a missing resource.
      const missingHead = { resource: "PullRequest", field: "head", code: "missing" };
      const missingBase = { resource: "PullRequest", field: "base", code: "missing" };
      const cases = [
        [validation([duplicate]), "DuplicatePull"],
        [validation([missingHead]), "MissingHead"],
        [validation([missingBase]), "MissingBase"],
        [validation([missingHead, duplicate]), "DuplicatePull"],
        [
          validation([custom(`No commits between ${ask.target} and ${ask.source.name}`)]),
          "HostRefused denied",
        ],
        [validation([{ ...missingHead, code: "invalid" }]), "HostRefused denied"],
        [validation([{ ...missingBase, code: "missing_field" }]), "HostRefused denied"],
        [
          validation([
            custom(`A pull request already exists for ${owner}:other/${ask.source.name}.`),
          ]),
          "HostRefused denied",
        ],
        [validation([{ ...duplicate, resource: "Issue" }]), "HostRefused denied"],
        [
          validation([
            "Validation Failed",
            { resource: "PullRequest", field: "title", code: "invalid" },
          ]),
          "HostRefused denied",
        ],
      ] as const;

      for (const [reply, expected] of cases) {
        const { result, requests } = yield* withReplies(Writes.open(world.repository, ask), reply);
        expect(word(result)).toBe(expected);
        expect(requests.map(({ route }) => route)).toEqual([CREATE]);
      }
    }),
  RUNS,
);

it.effect.prop(
  "G3 Close reads the pull and sends only the writes required by its state and note",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const id = changeId(world.repository, world.scene.number);
      const params = { ...splitWorld(world), pull_number: String(id.number) };
      const noteParams = { ...splitWorld(world), issue_number: String(id.number) };
      const fields = pullFields(world);
      const closed = new ChangeRequest.Closed(fields);
      const merged = new ChangeRequest.Merged({ ...fields, mergedAs: fields.newest });
      const open = new ChangeRequest.Open(fields);
      const closedReply = replyWithPull(CLOSE, toPull(closed));
      const cases = [
        {
          reply: onePull(toPull(new ChangeRequest.Draft(fields))),
          patch: true,
          expected: "answers",
        },
        { reply: onePull(toPull(open)), patch: true, expected: "answers" },
        { reply: onePull(toPull(closed)), patch: false, expected: "answers" },
        { reply: onePull(toPull(merged)), patch: false, expected: "MergedPull" },
        { reply: raw(GET, 404, "{}"), patch: false, expected: "MissingPull" },
        {
          reply: onePull({ ...toPull(open), number: id.number + 1 }),
          patch: false,
          expected: "HostRefused moved",
        },
        {
          reply: onePull({
            ...toPull(open),
            base: { ...toPull(open).base, repo: { id: 0, full_name: world.other } },
          }),
          patch: false,
          expected: "HostRefused moved",
        },
        { reply: raw(GET, 200, "{}"), patch: false, expected: "HostRefused denied" },
      ];

      for (const { reply, patch, expected } of cases) {
        for (const note of [undefined, `Note \n${world.marker}\r\n`, ""]) {
          const { result, requests } = yield* withReplies(
            Writes.close(id, note),
            reply,
            closedReply,
            noteReply,
          );
          expect(word(result)).toBe(expected);
          if (expected === "answers") expect(Result.getOrThrow(result)).toEqual(closed);
          expect(requests).toEqual([
            { route: GET, params, payload: undefined },
            ...(patch ? [{ route: CLOSE, params, payload: { state: "closed" } }] : []),
            ...(expected === "answers" && note !== undefined
              ? [{ route: NOTE, params: noteParams, payload: { body: note } }]
              : []),
          ]);
        }
      }

      let read = 0;
      const afterMerge = {
        route: GET,
        reply: (request: GitHub.Request) =>
          onePull(toPull(++read === 1 ? open : merged)).reply(request),
      };
      const race = yield* withReplies(
        Writes.close(id, world.marker),
        afterMerge,
        raw(CLOSE, 422, "{}"),
        noteReply,
      );
      expect(word(race.result)).toBe("MergedPull");
      expect(race.requests.map(({ route }) => route)).toEqual([GET, CLOSE, GET]);
    }),
  RUNS,
);

it.effect.prop(
  "G4 Error tag reflects every visible write so far",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const ask = openAsk(world);
      const open = authoredPull(world, "Open", world.repository);
      const closed = new ChangeRequest.Closed(pullFields(world));
      const id = open.id;
      const note = `Note ${world.marker}`;
      const opened = toPull(open);
      const closedReply = replyWithPull(CLOSE, toPull(closed));
      const observed = [onePull(opened), closedReply, noteReply];
      const denied = raw(NOTE, 403, "{}");
      const cases = [
        {
          call: Writes.open(world.repository, ask),
          route: CREATE,
          before: [],
          after: [],
          read: false,
          partial: false,
        },
        {
          call: Writes.close(id, note),
          route: GET,
          before: [],
          after: [],
          read: true,
          partial: false,
        },
        {
          call: Writes.close(id, note),
          route: CLOSE,
          before: [GET],
          after: [],
          read: false,
          partial: false,
        },
        {
          call: Writes.close(id, note),
          route: NOTE,
          before: [GET, CLOSE],
          after: [],
          read: false,
          partial: true,
        },
      ] as const;
      const classes = [
        {
          reason: new GitHub.ServerError({ status: 502, mayHaveApplied: true }),
          beforeWrite: "HostUnavailable",
          write: "WriteMayHaveApplied",
        },
        {
          reason: new GitHub.ServerError({ status: 502, mayHaveApplied: false }),
          beforeWrite: "HostUnavailable",
          write: "HostUnavailable",
        },
        {
          reason: new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error(world.marker) }),
          beforeWrite: "HostUnavailable",
          write: "WriteMayHaveApplied",
        },
        {
          reason: new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error(world.marker) }),
          beforeWrite: "HostUnavailable",
          write: "HostUnavailable",
        },
      ] as const;

      for (const { call, route, before, after, read, partial } of cases) {
        for (const { reason, beforeWrite, write } of classes) {
          const { result, requests } = yield* withGitHub<
            ChangeRequest.ChangeRequest,
            { readonly _tag: string }
          >(call, failingAt(route, reason, observed));
          expect(word(result), `${route}, ${reason._tag}, ${reason.mayHaveApplied}`).toBe(
            partial ? "WriteMayHaveApplied" : read ? beforeWrite : write,
          );
          expect(requests.map((item) => item.route)).toEqual([...before, route, ...after]);
        }
      }

      const attempted = [
        [raw(CREATE, 403, "{}", { "retry-after": "100" }), "HostUnavailable"],
        [raw(CREATE, 401, "{}"), "HostRefused login"],
        [raw(CREATE, 404, "{}"), "HostRefused denied"],
        [raw(CREATE, 500, "{}"), "WriteMayHaveApplied"],
        [raw(CREATE, 201, "{"), "WriteMayHaveApplied"],
        [
          replyWithPull(CREATE, { ...opened, base: { ...opened.base, ref: "wrong/base" } }),
          "WriteMayHaveApplied",
        ],
        [
          replyWithPull(CREATE, { ...opened, head: { ...opened.head, ref: "wrong/head" } }),
          "WriteMayHaveApplied",
        ],
        [
          replyWithPull(CREATE, { ...opened, head: { ...opened.head, repo: null } }),
          "WriteMayHaveApplied",
        ],
        [
          replyWithPull(CREATE, {
            ...opened,
            base: { ...opened.base, repo: { id: 0, full_name: world.other } },
          }),
          "WriteMayHaveApplied",
        ],
        [replyWithPull(CREATE, toPull(closed)), "WriteMayHaveApplied"],
      ] as const;

      for (const [reply, expected] of attempted) {
        const { result, requests } = yield* withReplies(Writes.open(world.repository, ask), reply);
        expect(word(result)).toBe(expected);
        expect(requests.map(({ route }) => route)).toEqual([CREATE]);
      }

      const unconfirmed = yield* withReplies(
        Writes.close(id, note),
        raw(GET, 202, JSON.stringify(opened)),
      );
      expect(word(unconfirmed.result)).toBe("HostRefused denied");
      expect(unconfirmed.requests.map(({ route }) => route)).toEqual([GET]);

      for (const reply of [
        raw(CLOSE, 200, "{"),
        raw(CLOSE, 202, JSON.stringify(toPull(closed))),
        replyWithPull(CLOSE, opened),
        replyWithPull(CLOSE, { ...toPull(closed), number: id.number + 1 }),
      ]) {
        const { result, requests } = yield* withReplies(
          Writes.close(id, note),
          onePull(opened),
          reply,
          noteReply,
        );
        expect(word(result)).toBe("WriteMayHaveApplied");
        expect(requests.map(({ route }) => route)).toEqual([GET, CLOSE]);
      }

      const partial = yield* withReplies(
        Writes.close(id, note),
        onePull(opened),
        closedReply,
        denied,
      );
      expect(word(partial.result)).toBe("WriteMayHaveApplied");
      expect(partial.requests.map(({ route }) => route)).toEqual([GET, CLOSE, NOTE]);

      const unconfirmedNote = yield* withReplies(
        Writes.close(id, note),
        onePull(toPull(closed)),
        raw(NOTE, 200, JSON.stringify({ id: 8, html_url: "https://example.test/comment" })),
      );
      expect(word(unconfirmedNote.result)).toBe("WriteMayHaveApplied");
      expect(unconfirmedNote.requests.map(({ route }) => route)).toEqual([GET, NOTE]);

      const definite = yield* withReplies(Writes.close(id, note), onePull(toPull(closed)), denied);
      expect(word(definite.result)).toBe("HostRefused denied");
      expect(definite.requests.map(({ route }) => route)).toEqual([GET, NOTE]);
    }),
  RUNS,
);
