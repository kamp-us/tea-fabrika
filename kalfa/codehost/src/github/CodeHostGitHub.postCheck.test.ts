import { expect, it } from "@effect/vitest";
import type * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Redacted, Layer } from "effect";

import * as Check from "../Check.ts";
import { SEED, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { HostUnreadable } from "../Errors.ts";
import { postCheckScene } from "../PostCheck.test-support.ts";
import { Read } from "../Read.ts";
import { NEVER_WAIT, raw, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { grantOf, GRANT_SECRET } from "./Grants.test-support.ts";
import { postCheckSubject } from "./PostCheckSubject.test-support.ts";
import { runRow, statusAt, statusPage } from "./ReviewChecks.test-support.ts";
import { CombinedStatus, CreateCheckRun, ListNamedCheckRuns, UpdateCheckRun } from "./Routes.ts";

const RUNS = { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 };
const name = "GitHub post check";
CodeHostTest.postChecks(name, postCheckSubject, { runs: 100, timeout: 60_000 });

it("scenario: the GitHub adapter runs the shared post check laws", () => {
  expect(CodeHostTest.lawsRun(name)).toEqual([...CodeHostTest.POST_CHECK_LAWS].toSorted());
});

it.effect.prop(
  "G8 a postCheck-only grant uses the grant token to create or to page and update",
  { world: postCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const expires = DateTime.add(yield* DateTime.now, { seconds: 1 });
      const grant = yield* grantOf(world.repository, ["postCheck"], expires);
      const post = { name: world.name, state: "None" as const };
      const list = ListNamedCheckRuns.route;
      const completed = {
        ...runRow(world.head, world.name, "completed", "neutral"),
        details_url: null,
      };
      const previous = runRow(world.head, world.name, "queued", null);
      const paged: GitHubTest.Answer = {
        route: list,
        reply: (request) => {
          if (request.query["page"] === "2")
            return raw(list, 200, JSON.stringify({ check_runs: [previous], total_count: 1 })).reply(
              request,
            );
          const query = new URLSearchParams({
            check_name: world.name,
            per_page: "100",
            filter: "all",
            page: "2",
          });
          return raw(list, 200, '{"check_runs":[],"total_count":1}', {
            link: `<https://api.github.com${request.path}?${query}>; rel="next"`,
          }).reply(request);
        },
      };
      for (const [lookup, update, status, routes] of [
        [
          raw(list, 200, '{"check_runs":[],"total_count":0}'),
          CreateCheckRun.route,
          201,
          [list, CreateCheckRun.route],
        ],
        [paged, UpdateCheckRun.route, 200, [list, list, UpdateCheckRun.route]],
      ] as const) {
        yield* Effect.gen(function* () {
          expect(yield* Check.postCheck(world.repository, world.head, post)).toEqual(
            new Check.Check(post),
          );
          const requests = yield* sent;
          expect(requests.map(({ route }) => route)).toEqual(routes);
          expect(
            requests.flatMap(({ auth }) =>
              auth._tag === "Token" ? [Redacted.value(auth.token)] : [],
            ),
          ).toEqual(routes.map(() => GRANT_SECRET));
        }).pipe(
          Effect.provide(
            CodeHostGitHub.granted(grant, withMost(5)).pipe(
              Layer.provideMerge(
                recorded(
                  GitHubTest.layer(
                    [lookup, raw(update, status, JSON.stringify(completed))],
                    NEVER_WAIT,
                  ),
                ),
              ),
            ),
          ),
        );
      }
    }),
  RUNS,
);

it.effect.prop(
  "GitHub confirms a Pending post even when a later combined read cannot establish newest",
  { world: postCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const post = { name: world.name, state: "Pending" as const };
      const queued = { ...runRow(world.head, world.name, "queued", null), details_url: null };
      const list = ListNamedCheckRuns.route;
      const runs: GitHubTest.Answer = {
        route: list,
        reply: (request: GitHub.Request) => {
          const check_runs = request.query["check_name"] === undefined ? [queued] : [];
          return raw(
            list,
            200,
            JSON.stringify({ check_runs, total_count: check_runs.length }),
          ).reply(request);
        },
      };
      const answers = [
        runs,
        raw(CreateCheckRun.route, 201, JSON.stringify(queued)),
        raw(
          CombinedStatus.route,
          200,
          JSON.stringify(statusPage(world.head, statusAt(world.name, "success"))),
        ),
      ];
      yield* Effect.gen(function* () {
        expect(yield* Check.postCheck(world.repository, world.head, post)).toEqual(
          new Check.Check(post),
        );
        const read = CodeHost.CodeHost.use((host) =>
          host.get(Read.checks(world.repository, world.head)),
        );
        expect(yield* Effect.flip(read)).toEqual(new HostUnreadable({}));
        expect((yield* sent).map(({ route }) => route)).toEqual([
          list,
          CreateCheckRun.route,
          CombinedStatus.route,
          list,
        ]);
      }).pipe(
        Effect.provide(
          CodeHostGitHub.layer(withMost(5)).pipe(
            Layer.provideMerge(recorded(GitHubTest.layer(answers, NEVER_WAIT))),
          ),
        ),
      );
    }),
  RUNS,
);
