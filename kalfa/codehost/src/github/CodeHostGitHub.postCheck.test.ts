import { expect, it } from "@effect/vitest";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Redacted } from "effect";
import * as Check from "../Check.ts";
import { SEED, withMost } from "../CodeHost.test-support.ts";
import * as CodeHostTest from "../CodeHostTest.ts";
import { postCheckScene } from "../PostCheck.test-support.ts";
import { NEVER_WAIT, raw, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { grantOf, GRANT_SECRET } from "./Grants.test-support.ts";
import { postCheckSubject } from "./PostCheckSubject.test-support.ts";
import { CreateCheckRun, ListNamedCheckRuns } from "./Routes.ts";

const name = "GitHub post check";
CodeHostTest.postChecks(name, postCheckSubject, { runs: 100, timeout: 60_000 });

it("scenario: the GitHub adapter runs the shared post check laws", () => {
  expect(CodeHostTest.lawsRun(name)).toEqual([...CodeHostTest.POST_CHECK_LAWS].toSorted());
});

it.effect.prop(
  "G8 a postCheck-only grant uses the grant token for the lookup and create",
  { world: postCheckScene },
  ({ world }) =>
    Effect.gen(function* () {
      const expires = DateTime.add(yield* DateTime.now, { seconds: 1 });
      const grant = yield* grantOf(world.repository, ["postCheck"], expires);
      const post = { name: world.name, state: "None" as const };
      const answers = [
        raw(ListNamedCheckRuns.route, 200, '{"check_runs":[],"total_count":0}'),
        raw(
          CreateCheckRun.route,
          201,
          JSON.stringify({
            id: 1,
            name: world.name,
            head_sha: world.head,
            status: "completed",
            conclusion: "neutral",
            details_url: null,
          }),
        ),
      ];
      yield* Effect.gen(function* () {
        expect(yield* Check.postCheck(world.repository, world.head, post)).toEqual(new Check.Check(post));
        const requests = yield* sent;
        expect(requests.map(({ route }) => route)).toEqual([ListNamedCheckRuns.route, CreateCheckRun.route]);
        for (const request of requests) {
          expect(request.auth._tag).toBe("Token");
          if (request.auth._tag === "Token") expect(Redacted.value(request.auth.token)).toBe(GRANT_SECRET);
        }
      }).pipe(
        Effect.provide(CodeHostGitHub.granted(grant, withMost(5))),
        Effect.provide(recorded(GitHubTest.layer(answers, NEVER_WAIT))),
      );
    }),
  { arbitrary: { runs: 100, seed: SEED }, timeout: 60_000 },
);
