// I1, the real GitHub matches the stand-in. It is an integration law: it reaches api.github.com over the network, so the laptop refuses
// it by its name and it runs only in a proof run and on main's full run, anonymously, with no token. It reads three things once, then
// checks them against what the stand-in's replies copy (the vectors are what GitHub sent on 2026-11-23). GitHub counts an anonymous
// address at 60 reads an hour, and a shared runner may have used them up, so the law asks `GET /rate_limit` first, which GitHub does
// not count, and skips with a plain reason when too few are left, or when a read fails with `RateLimited`. Any other failure
// fails. I2 is the same for `pages`: it reads the branches of octocat/Hello-World, one to a page, and checks that the link GitHub writes
// is followed to the end. I3 sends a query list the way the client writes it, on `GET /advisories`, and checks that GitHub reads it as
// a list and not as its last value only.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Option, Predicate, Redacted, Schema, Stream } from "effect";
import { FetchHttpClient } from "effect/http";

import * as GitHub from "./GitHub.ts";
import { liveSettings, makeRequest, send } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import { ADVISORIES, BRANCHES, GET_REPO, ZEN } from "./Octokit.test-support.ts";

const SKIP =
  "GitHub's anonymous limit of 60 an hour is used up for this address; this law did not run";

/** The reads this law makes count against the limit: the repository read, `/zen`, the missing repository, and the version read. */
const NEEDED = 4;

const Repo = Schema.Struct({ id: Schema.Int, full_name: Schema.String, private: Schema.Boolean });

const ReadRepo = GitHub.route(GET_REPO, { auth: "none", success: Repo });

const ReadZen = GitHub.route(ZEN, { body: "text", auth: "none", success: Schema.String });

const RateLimit = GitHub.route("GET /rate_limit", {
  auth: "none",
  success: Schema.Struct({
    resources: Schema.Struct({ core: Schema.Struct({ remaining: Schema.Finite }) }),
  }),
});

// Nobody is logged in: each route here sends no token, so the login the Layer holds is never read.
const live = GitHubLive.layer({
  login: new GitHub.Login.Token({ token: Redacted.make("not-a-token") }),
  settings: liveSettings({}),
}).pipe(Layer.provide(FetchHttpClient.layer));

/** Whether a failure is GitHub saying the limit is used up: the client reads that from the reply's headers. */
const limited = (error: GitHub.GitHubError | GitHub.RateLimited): boolean =>
  Predicate.isTagged(error, "RateLimited");

// I1. Plant: drop the `user-agent` header (GitHub answers 403 with HTML); skip on every 403 and not only the rate limit's (the no-user-agent
// 403 skips); send `X-GitHub-Api-Version: 2026-13-99` (GitHub answers 400).
it("I1 vector: an anonymous read of octocat/Hello-World, /zen and a missing repository over the real client gives what the stand-in's replies copy", async ({
  skip,
}) => {
  // vector: octocat/Hello-World, /zen and a missing repository on api.github.com, as read on 2026-11-23; the law has no generated input.
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      const left = yield* GitHub.call(RateLimit, {});

      if (left.resources.core.remaining < NEEDED) {
        return undefined;
      }

      const repo = yield* GitHub.call(ReadRepo, {
        params: { owner: "octocat", repo: "Hello-World" },
      });
      const zen = yield* GitHub.call(ReadZen, {});

      const missing = yield* GitHub.call(ReadRepo, {
        params: { owner: "octocat", repo: "no-such-repo-xyz-1945" },
      }).pipe(Effect.exit);

      const version = yield* send(
        makeRequest({
          method: "GET",
          path: "/repos/octocat/Hello-World",
          auth: GitHub.Auth.None(),
        }),
      );

      return { repo, zen, missing, version };
    }).pipe(
      Effect.provide(live),
      Effect.catch((error) => (limited(error) ? Effect.void : Effect.fail(error))),
    ),
  );

  if (outcome === undefined) {
    return skip(SKIP);
  }

  expect(outcome.repo).toEqual({ id: 1296269, full_name: "octocat/Hello-World", private: false });
  expect(outcome.zen.length, "a text that is not empty").toBeGreaterThan(0);

  if (Exit.isFailure(outcome.missing)) {
    const failed = Option.getOrUndefined(Cause.findErrorOption(outcome.missing.cause));

    if (failed !== undefined && limited(failed)) {
      return skip(SKIP);
    }

    expect(Predicate.isTagged(failed, "GitHubError")).toBe(true);

    if (
      Predicate.isTagged(failed, "GitHubError") &&
      Predicate.isTagged(failed.reason, "ClientError")
    ) {
      expect(failed.reason.status).toBe(404);
      expect(failed.reason.message).toBe("Not Found");
      expect(failed.reason.documentationUrl, "a documentation address").toBeDefined();
    } else {
      expect.fail("the missing repository did not fail as a ClientError");
    }
  } else {
    expect.fail("the missing repository was read");
  }

  expect(outcome.version.headers["x-github-api-version-selected"]).toBe(GitHub.apiVersion);
});

/** I2 reads one page for each of the branches octocat/Hello-World had on 2026-11-28 (3), and its own check of the limit is not counted. */
const NEEDED_PAGES = 4;

const ReadBranches = GitHub.route(BRANCHES, {
  auth: "none",
  query: { per_page: Schema.Int },
  success: Schema.Array(Schema.Struct({ name: Schema.String })),
});

// I2. Plant: end the stream after the first page (the at-least-2 check is red); read the next link's `rel` as the last link's (the
// stream ends at page 1).
it("I2 vector: the real GitHub pages the branches of octocat/Hello-World as the fake does, one to a page, to the end", async ({
  skip,
}) => {
  // vector: the branches of octocat/Hello-World on api.github.com, as read on 2026-11-28 (3 branches then); the law has no generated input.
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      const left = yield* GitHub.call(RateLimit, {});

      if (left.resources.core.remaining < NEEDED_PAGES) {
        return undefined;
      }

      return yield* Stream.runCollect(
        GitHub.pages(ReadBranches, {
          params: { owner: "octocat", repo: "Hello-World" },
          query: { per_page: 1 },
        }),
      );
    }).pipe(
      Effect.provide(live),
      Effect.catch((error) => (limited(error) ? Effect.void : Effect.fail(error))),
    ),
  );

  if (outcome === undefined) {
    return skip(SKIP);
  }

  expect(outcome.length, "at least two pages").toBeGreaterThanOrEqual(2);

  for (const page of outcome) {
    expect(page, "one branch to a page").toHaveLength(1);
  }

  const names = outcome.flatMap((page) => page.map((branch) => branch.name));

  expect(new Set(names).size, "no branch twice").toBe(names.length);
});

/** I3 reads the newest advisory of each of two CWEs, then both CWEs in one list; its own check of the limit is not counted. */
const NEEDED_LIST = 3;

const Advisories = GitHub.route(ADVISORIES, {
  auth: "none",
  query: { cwes: Schema.Array(Schema.String), per_page: Schema.Int },
  success: Schema.Array(
    Schema.Struct({
      ghsa_id: Schema.String,
      published_at: Schema.String,
      cwes: Schema.NullOr(Schema.Array(Schema.Struct({ cwe_id: Schema.String }))),
    }),
  ),
});

/** The CWEs an advisory names. */
const cweIds = (advisory: {
  readonly cwes: ReadonlyArray<{ readonly cwe_id: string }> | null;
}): ReadonlyArray<string> => (advisory.cwes ?? []).map((each) => each.cwe_id);

// I3. Plant: go back to `UrlParams.fromInput` (GitHub keeps the last CWE only, so the first advisory is the older one).
it("I3 vector: the real GitHub reads a query list the client sends as a list, not as its last value", async ({
  skip,
}) => {
  // vector: the global advisories of CWE-79 and CWE-89 on api.github.com, newest first, as GitHub answers on the day it runs; the law
  // has no generated input, since only GitHub can say how it reads a query.
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      const left = yield* GitHub.call(RateLimit, {});

      if (left.resources.core.remaining < NEEDED_LIST) {
        return undefined;
      }

      const newest = (cwe: string) =>
        GitHub.call(Advisories, { query: { cwes: [cwe], per_page: 1 } }).pipe(
          Effect.map((list) => ({ cwe, advisory: list[0] })),
        );

      const first = yield* newest("79");
      const second = yield* newest("89");

      if (first.advisory === undefined || second.advisory === undefined) {
        return {
          told: "a CWE has no advisory, so the law could not tell the forms apart",
        } as const;
      }

      if (
        first.advisory.ghsa_id === second.advisory.ghsa_id ||
        first.advisory.published_at === second.advisory.published_at
      ) {
        return {
          told: "the newest advisory of each CWE is the same, or both came out at once",
        } as const;
      }

      const [newer, older] =
        Date.parse(first.advisory.published_at) > Date.parse(second.advisory.published_at)
          ? [first, second]
          : [second, first];

      // The older CWE last: a reader that keeps only the last value answers the older advisory first.
      const both = yield* GitHub.call(Advisories, {
        query: { cwes: [newer.cwe, older.cwe], per_page: 2 },
      });

      return { newer: newer.advisory, both } as const;
    }).pipe(
      Effect.provide(live),
      Effect.catch((error) => (limited(error) ? Effect.void : Effect.fail(error))),
    ),
  );

  if (outcome === undefined) {
    return skip(SKIP);
  }

  if ("told" in outcome) {
    return skip(outcome.told);
  }

  expect(outcome.both[0]?.ghsa_id, "the newest of either CWE comes first").toBe(
    outcome.newer?.ghsa_id,
  );

  for (const advisory of outcome.both) {
    expect(
      cweIds(advisory).some((id) => id === "CWE-79" || id === "CWE-89"),
      `${advisory.ghsa_id} names CWE-79 or CWE-89`,
    ).toBe(true);
  }
});
