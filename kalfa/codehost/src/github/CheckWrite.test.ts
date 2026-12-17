import { expect, it } from "@effect/vitest";
import { CommitId } from "@kalfa/git/CommitId";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Deferred, Effect, Fiber, Layer, Result, Schema } from "effect";

import { failureWord, SEED, type World } from "../CodeHost.test-support.ts";
import * as CheckWrite from "./CheckWrite.ts";
import {
  failingAt,
  NEVER_WAIT,
  raw,
  recorded,
  sent,
  worlds,
} from "./CodeHostGitHub.test-support.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };

const Check = Schema.Struct({ id: Schema.Int });
const List = GitHub.route("GET /repos/{owner}/{repo}/commits/{ref}/check-runs", {
  success: Schema.Struct({ total_count: Schema.Int, check_runs: Schema.Array(Check) }),
});
const Post = GitHub.route("POST /repos/{owner}/{repo}/check-runs", {
  successStatus: 201,
  payload: Schema.Struct({ name: Schema.String, head_sha: Schema.String }),
  success: Check,
});
const Patch = GitHub.route("PATCH /repos/{owner}/{repo}/check-runs/{check_run_id}", {
  payload: Schema.Struct({ status: Schema.Literal("queued") }),
  success: Check,
});

const cases = [
  { state: "Pending", body: { status: "queued" } },
  { state: "Passed", body: { status: "completed", conclusion: "success" } },
  { state: "Failed", body: { status: "completed", conclusion: "failure" } },
  { state: "None", body: { status: "completed", conclusion: "neutral" } },
] as const;

const checkScene = (world: World) => ({
  repo: world.repository,
  name: `${world.marker}/Lint`,
  commit: Schema.decodeUnknownSync(CommitId)(`a${world.scene.hexes[0]}`),
  otherCommit: Schema.decodeUnknownSync(CommitId)(`b${world.scene.hexes[1]}`),
  id: world.scene.number,
});

type Scene = ReturnType<typeof checkScene>;
type Case = (typeof cases)[number];

const check = (scene: Scene, state: Case, id = scene.id) => ({
  id,
  name: scene.name,
  head_sha: String(scene.commit),
  status: state.body.status,
  conclusion: "conclusion" in state.body ? state.body.conclusion : null,
  details_url: `https://example.test/check/${id}`,
});

type CheckJson = ReturnType<typeof check>;

const page = (check_runs: ReadonlyArray<CheckJson>, total_count = check_runs.length) => ({
  total_count,
  check_runs,
});
const listed = (runs: ReadonlyArray<CheckJson>, total?: number) =>
  GitHubTest.answer(List, () => page(runs, total));
const posted = (run: CheckJson) => GitHubTest.answer(Post, () => run, { status: 201 });
const patched = (run: CheckJson) => GitHubTest.answer(Patch, () => run);
const word = (result: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isFailure(result) ? failureWord(result.failure) : "answers";

const tryPost = (scene: Scene, next: Case) =>
  Effect.flatMap(CheckWrite.make, (post) =>
    Effect.result(post(scene.repo, scene.commit, { name: scene.name, state: next.state })),
  );

const over = (...answers: ReadonlyArray<GitHubTest.Answer>) =>
  recorded(GitHubTest.layer(answers, NEVER_WAIT));

it.effect.prop(
  "G5 Check writes use one exact commit and name and preserve the host's run across every state",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const scene = checkScene(world);
      const [owner, repo] = scene.repo.split("/");
      const params = { owner, repo };
      const reached = new Set<string>();

      for (const next of cases) {
        const expected = check(scene, next);
        const created = yield* Effect.gen(function* () {
          const result = yield* tryPost(scene, next);
          expect(word(result)).toBe("answers");
          expect(Result.getOrThrow(result)).toEqual(expected);
          return yield* sent;
        }).pipe(Effect.provide(over(listed([]), posted(expected))));
        expect(created.map(({ route }) => route)).toEqual([List.route, Post.route]);
        expect(created[0]).toMatchObject({
          params: { ...params, ref: scene.commit },
          query: { check_name: scene.name, filter: "all", per_page: 100 },
        });
        expect(created[1]).toMatchObject({
          params,
          body: { name: scene.name, head_sha: scene.commit, ...next.body },
        });
        expect(created[1]?.body).toEqual({
          name: scene.name,
          head_sha: scene.commit,
          ...next.body,
        });

        for (const previous of cases) {
          const match = check(scene, previous);
          const otherName = { ...match, id: scene.id + 1, name: scene.name.toUpperCase() };
          const otherCommit = { ...match, id: scene.id + 2, head_sha: String(scene.otherCommit) };
          const pages = GitHubTest.pages(List, [
            page([otherName], 3),
            page([otherCommit], 3),
            page([match, match], 3),
          ]);
          const changed = yield* Effect.gen(function* () {
            const result = yield* tryPost(scene, next);
            expect(word(result)).toBe("answers");
            expect(Result.getOrThrow(result)).toEqual(expected);
            return yield* sent;
          }).pipe(Effect.provide(over(pages, posted(expected), patched(expected))));
          expect(changed.map(({ route }) => route)).toEqual([
            List.route,
            List.route,
            List.route,
            Patch.route,
          ]);
          for (const [index, request] of changed.slice(0, 3).entries()) {
            expect(request.params).toEqual({ ...params, ref: scene.commit });
            expect(request.query).toEqual({
              check_name: scene.name,
              filter: "all",
              per_page: index === 0 ? 100 : "100",
              ...(index === 0 ? {} : { page: String(index + 1) }),
            });
          }
          expect(changed[3]?.params).toEqual({ ...params, check_run_id: String(scene.id) });
          expect(changed[3]?.body).toEqual(next.body);
          reached.add(`${previous.state} -> ${next.state}`);
        }
      }

      expect(reached).toEqual(
        new Set(
          cases.flatMap((previous) => cases.map((next) => `${previous.state} -> ${next.state}`)),
        ),
      );
    }),
  RUNS,
);

it.effect.prop(
  "G6 Check writes refuse failed or incomplete lookups and resolve unclear creates by reading again",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const scene = checkScene(world);
      const [first, next] = cases;
      const existing = check(scene, first);
      const changed = check(scene, next);
      const failures = [
        { replies: [raw(List.route, 404, "{}")], expected: "MissingCommit", after: [] },
        { replies: [raw(List.route, 401, "{}")], expected: "HostRefused login", after: [] },
        { replies: [raw(List.route, 403, "{}")], expected: "HostRefused denied", after: [] },
        { replies: [raw(List.route, 500, "{}")], expected: "HostUnavailable", after: [] },
        { replies: [raw(List.route, 200, "{")], expected: "HostRefused denied", after: [] },
        { replies: [listed([], 1)], expected: "HostRefused denied", after: [] },
        {
          replies: [listed([existing, { ...existing, id: existing.id + 1 }])],
          expected: "HostRefused denied",
          after: [],
        },
        {
          replies: [listed([existing]), raw(Patch.route, 403, "{}")],
          expected: "HostRefused denied",
          after: [Patch.route],
        },
        {
          replies: [listed([existing]), raw(Patch.route, 200, "{")],
          expected: "WriteMayHaveApplied",
          after: [Patch.route],
        },
        {
          replies: [listed([existing]), patched({ ...changed, id: changed.id + 1 })],
          expected: "WriteMayHaveApplied",
          after: [Patch.route],
        },
      ];

      for (const { replies, expected, after } of failures) {
        yield* Effect.gen(function* () {
          const result = yield* tryPost(scene, next);
          expect(word(result), expected).toBe(expected);
          expect((yield* sent).map(({ route }) => route)).toEqual([List.route, ...after]);
        }).pipe(Effect.provide(over(...replies, posted(changed))));
      }

      for (const route of [List.route, Post.route, Patch.route] as const) {
        const replies = [
          listed(route === Patch.route ? [existing] : []),
          posted(changed),
          patched(changed),
        ];
        const expectedRoutes = route === List.route ? [route] : [List.route, route];
        const wireFailures = [
          {
            label: "rate limited",
            layer: GitHubTest.layer(
              [raw(route, 403, "{}", { "retry-after": "100" }), ...replies],
              NEVER_WAIT,
            ),
            expected: "HostUnavailable",
          },
          ...[false, true].map((mayHaveApplied) => ({
            label: mayHaveApplied ? "request sent without an answer" : "request failed before send",
            layer: failingAt(
              route,
              new GitHub.Unavailable({ cause: new Error(world.marker), mayHaveApplied }),
              replies,
            ),
            expected:
              mayHaveApplied && route !== List.route ? "WriteMayHaveApplied" : "HostUnavailable",
          })),
        ];

        for (const { label, layer, expected } of wireFailures) {
          yield* Effect.gen(function* () {
            const result = yield* tryPost(scene, next);
            expect(word(result), `${route}: ${label}`).toBe(expected);
            expect((yield* sent).map((request) => request.route)).toEqual(expectedRoutes);
          }).pipe(Effect.provide(recorded(layer)));
        }
      }

      for (const [field, wrongRun] of [
        ["name", { ...changed, name: changed.name.toUpperCase() }],
        ["commit", { ...changed, head_sha: String(scene.otherCommit) }],
      ] as const) {
        for (const update of [false, true]) {
          const route = update ? Patch.route : Post.route;
          yield* Effect.gen(function* () {
            const result = yield* tryPost(scene, next);
            expect(word(result), `${route} returned the wrong ${field}`).toBe(
              "WriteMayHaveApplied",
            );
            expect((yield* sent).map((request) => request.route)).toEqual([List.route, route]);
          }).pipe(
            Effect.provide(
              over(
                listed(update ? [existing] : []),
                posted(update ? changed : wrongRun),
                patched(update ? wrongRun : changed),
              ),
            ),
          );
        }
      }

      for (const applied of [true, false]) {
        let held: CheckJson | undefined;
        let posts = 0;
        const lookup = GitHubTest.answer(List, () => page(held === undefined ? [] : [held]));
        const create: GitHubTest.Answer = {
          route: Post.route,
          reply: (request) => {
            posts += 1;
            if (posts !== 1) return posted(changed).reply(request);
            if (applied) held = existing;
            return raw(Post.route, 502, "{}").reply(request);
          },
        };
        yield* Effect.gen(function* () {
          const post = yield* CheckWrite.make;
          const pending = yield* Effect.result(
            post(scene.repo, scene.commit, { name: scene.name, state: first.state }),
          );
          expect(word(pending)).toBe("WriteMayHaveApplied");
          expect((yield* sent).map(({ route }) => route)).toEqual([List.route, Post.route]);
          const done = yield* post(scene.repo, scene.commit, {
            name: scene.name,
            state: next.state,
          });
          expect(done).toEqual(changed);
          expect((yield* sent).map(({ route }) => route)).toEqual([
            List.route,
            Post.route,
            List.route,
            applied ? Patch.route : Post.route,
          ]);
        }).pipe(Effect.provide(over(lookup, create, patched(changed))));
      }
    }),
  RUNS,
);

it.effect.prop(
  "G7 One check writer serializes lookup through mutation and releases its permit after failure",
  { world: worlds },
  ({ world }) =>
    Effect.gen(function* () {
      const scene = checkScene(world);
      const [first, next] = cases;
      const initial = check(scene, first);
      const changed = check(scene, next);

      for (const firstWriteApplies of [true, false]) {
        let held: CheckJson | undefined;
        let looked = 0;
        const entered = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const lookup = GitHubTest.answer(List, () => {
          looked += 1;
          return page(held === undefined ? [] : [held]);
        });
        const fake = GitHubTest.layer([lookup, posted(changed), patched(changed)], NEVER_WAIT);
        const github = Layer.effect(
          GitHub.GitHub,
          Effect.gen(function* () {
            const service = yield* GitHub.GitHub;
            let firstPost = true;
            return GitHub.GitHub.of({
              poll: service.poll,
              send: (request) => {
                if (request.route !== Post.route || !firstPost) return service.send(request);
                firstPost = false;
                return Effect.gen(function* () {
                  yield* Deferred.succeed(entered, undefined);
                  yield* Deferred.await(release);
                  if (!firstWriteApplies) {
                    return yield* new GitHub.GitHubError({
                      operation: Post.route,
                      reason: new GitHub.ClientError({ status: 403 }),
                    });
                  }
                  held = initial;
                  return posted(initial).reply(request);
                });
              },
            });
          }),
        ).pipe(Layer.provide(fake));

        yield* Effect.gen(function* () {
          const post = yield* CheckWrite.make;
          const one = yield* Effect.forkChild(
            Effect.result(post(scene.repo, scene.commit, { name: scene.name, state: first.state })),
            { startImmediately: true },
          );
          yield* Deferred.await(entered);
          const two = yield* Effect.forkChild(
            post(scene.repo, scene.commit, { name: scene.name, state: next.state }),
            {
              startImmediately: true,
            },
          );
          expect(looked).toBe(1);
          expect((yield* sent).map(({ route }) => route)).toEqual([List.route, Post.route]);
          yield* Deferred.succeed(release, undefined);
          expect(word(yield* Fiber.join(one))).toBe(
            firstWriteApplies ? "answers" : "HostRefused denied",
          );
          expect(yield* Fiber.join(two)).toEqual(changed);
          expect((yield* sent).map(({ route }) => route)).toEqual([
            List.route,
            Post.route,
            List.route,
            firstWriteApplies ? Patch.route : Post.route,
          ]);
        }).pipe(Effect.provide(recorded(github)));
      }
    }),
  RUNS,
);
