import { expect, it } from "@effect/vitest";
// I1, the real GitHub matches the stand-in. It is an integration law: it reaches api.github.com over the network, so the laptop refuses
// it by its name and it runs only in a proof run and on main's full run, anonymously, with no token. It reads three things once, then
// checks them against what the stand-in's replies copy (the vectors are what GitHub sent on 2026-11-23). GitHub counts an anonymous
// address at 60 reads an hour, and a shared runner may have used them up, so the law asks `GET /rate_limit` first, which GitHub does
// not count, and skips with a plain reason when too few are left, or when a read answers the limit's own message. Any other failure
// fails. I2 is the same for `pages`: it reads the branches of octocat/Hello-World, one to a page, and checks that the link GitHub writes
// is followed to the end. I3 (ticket 1953) builds the live Layer as the App with a throwaway key and checks the real GitHub refuses it
// as the stand-in does in A4; it needs no secret. I4 is the one real App login: it skips unless the App's key is given, so it runs
// only on the owner's Mac.
import * as Secrets from "@kalfa/secrets";
import * as MemoryStore from "@kalfa/secrets/memory";
import { Cause, Effect, Exit, Layer, Option, Predicate, Redacted, Result, Schema, Stream } from "effect";
import { Base64 } from "effect/encoding";
import { FetchHttpClient } from "effect/http";
import { AppKey, ITEM, putFirst, world } from "./App.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { liveSettings, makeRequest, send } from "./GitHubLive.test-support.ts";
import * as GitHubLive from "./GitHubLive.ts";
import { BRANCHES, GET_REPO, ZEN } from "./Octokit.test-support.ts";

const SKIP = "GitHub's anonymous limit of 60 an hour is used up for this address; this law did not run";

/** The reads this law makes count against the limit: the repository read, `/zen`, the missing repository, and the version read. */
const NEEDED = 4;

const Repo = Schema.Struct({ id: Schema.Int, full_name: Schema.String, private: Schema.Boolean });

const ReadRepo = GitHub.route(GET_REPO, { auth: "none", success: Repo });

const ReadZen = GitHub.route(ZEN, { body: "text", auth: "none", success: Schema.String });

const RateLimit = GitHub.route("GET /rate_limit", {
  auth: "none",
  success: Schema.Struct({ resources: Schema.Struct({ core: Schema.Struct({ remaining: Schema.Finite }) }) }),
});

// Nobody is logged in: each route here sends no token, so the login the Layer holds is never read.
const live = GitHubLive.layer({
  login: new GitHub.Login.Token({ token: Redacted.make("not-a-token") }),
  settings: liveSettings({}),
}).pipe(Layer.provide(FetchHttpClient.layer));

/** Whether a failure is GitHub saying the limit is used up. */
const limited = (error: GitHub.GitHubError | GitHub.RateLimited): boolean =>
  Predicate.isTagged(error, "GitHubError") &&
  Predicate.isTagged(error.reason, "ClientError") &&
  (error.reason.status === 403 || error.reason.status === 429) &&
  (error.reason.message ?? "").startsWith("API rate limit exceeded");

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

      const repo = yield* GitHub.call(ReadRepo, { params: { owner: "octocat", repo: "Hello-World" } });
      const zen = yield* GitHub.call(ReadZen, {});

      const missing = yield* GitHub.call(ReadRepo, {
        params: { owner: "octocat", repo: "no-such-repo-xyz-1945" },
      }).pipe(Effect.exit);

      const version = yield* send(
        makeRequest({ method: "GET", path: "/repos/octocat/Hello-World", auth: GitHub.Auth.None() }),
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

    if (Predicate.isTagged(failed, "GitHubError") && Predicate.isTagged(failed.reason, "ClientError")) {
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
        GitHub.pages(ReadBranches, { params: { owner: "octocat", repo: "Hello-World" }, query: { per_page: 1 } }),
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

// ---- the App login against the real GitHub (ticket 1953)

const isGitHubError = Schema.is(GitHub.GitHubError);

/** Our App's public id, which GitHub answers for. */
const OUR_APP = "5640348";

/** An App id no App has. */
const NO_APP = "999999999999";

/** The live Layer logged in as the App, over the real client, with the key the memory world holds. */
const asApp = (appId: string) =>
  GitHubLive.layer({ login: new GitHub.Login.App({ appId, key: AppKey }), settings: liveSettings({}) }).pipe(
    Layer.provide(FetchHttpClient.layer),
  );

/** What building the Layer as `appId` failed with: the `LoginFailed` cause, or the exit when it built or failed some other way. */
const startFailure = (exit: Exit.Exit<unknown, GitHub.GitHubError>) => {
  const error = Option.getOrUndefined(Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none());

  return Predicate.isTagged(error, "GitHubError") && Predicate.isTagged(error.reason, "LoginFailed")
    ? error.reason.cause
    : undefined;
};

/** Whether a start failed on GitHub's rate limit. */
const startLimited = (cause: unknown): boolean => isGitHubError(cause) && limited(cause);

const APP_SKIP = "GitHub's rate limit is used up for this address; this law did not run";

// I3. Plant: skip the start check (the Layer builds, red); send the JWT without its signature part (GitHub's answer changes from the 401
// message, red).
it("I3 vector: the real GitHub refuses a throwaway key with our App's id (401, the JWT could not be decoded) and an unknown App id (404, Integration not found), and the Layer does not build", async ({
  skip,
}) => {
  // vector: the two answers api.github.com gave a throwaway key on 2026-11-29, quoted in the plan; the law has no generated input.
  const outcome = await Effect.runPromise(
    Effect.gen(function* () {
      yield* putFirst;

      const ours = yield* Effect.void.pipe(Effect.provide(asApp(OUR_APP)), Effect.exit);
      const none = yield* Effect.void.pipe(Effect.provide(asApp(NO_APP)), Effect.exit);

      return { ours: startFailure(ours), none: startFailure(none) };
    }).pipe(Effect.provide(world)),
  );

  if (startLimited(outcome.ours) || startLimited(outcome.none)) {
    return skip(APP_SKIP);
  }

  for (const [name, cause, status, message] of [
    ["our App's id, a throwaway key", outcome.ours, 401, "A JSON web token could not be decoded"],
    ["an unknown App id", outcome.none, 404, "Integration not found"],
  ] as const) {
    expect(isGitHubError(cause), `${name}: the start failed with what call gave`).toBe(true);

    if (isGitHubError(cause) && Predicate.isTagged(cause.reason, "ClientError")) {
      expect(cause.operation, name).toBe("GET /app");
      expect(cause.reason.status, name).toBe(status);
      expect(cause.reason.message, name).toBe(message);
    } else {
      expect.fail(`${name}: the start did not fail as a ClientError`);
    }
  }
});

const KEY_SKIP =
  "no App key is in this environment (KALFA_GITHUB_APP_KEY and KALFA_GITHUB_APP_ID); the owner runs this law once by hand";

const TheApp = GitHub.route("GET /app", {
  auth: "app",
  success: Schema.Struct({
    id: Schema.Int,
    slug: Schema.String,
    client_id: Schema.optionalKey(Schema.String),
  }),
});

/** A key as `botpush.mjs` reads it: PEM text, or its base64. */
const pemText = (given: string): string =>
  given.includes("-----BEGIN")
    ? given
    : Result.match(Base64.decode(given), {
        onFailure: () => given,
        onSuccess: (bytes) => new TextDecoder().decode(bytes),
      });

// I4. Plant: write the claims with `exp` 700 s ahead (GitHub answers 401, red); send a "login" route with no token under the App login
// (401, red). It runs only where the App's key is given, which is the owner's Mac.
it("I4 vector: one GET /app as our App builds the Layer and answers the App's own id and slug", async ({ skip }) => {
  // vector: our App's record on api.github.com, read once by the owner's command; the law has no generated input.
  const appId = process.env["KALFA_GITHUB_APP_ID"];
  const key = process.env["KALFA_GITHUB_APP_KEY"];

  if (appId === undefined || appId === "" || key === undefined || key === "") {
    return skip(KEY_SKIP);
  }

  const app = await Effect.runPromise(
    Effect.gen(function* () {
      const signer = yield* Secrets.Signer.Signer;
      const read = yield* signer.read(Secrets.Signature.rsaPkcs1v15Sha256, Redacted.make(pemText(key)));

      yield* MemoryStore.Contents.use((contents) => contents.putKey(ITEM, read));

      return yield* GitHub.call(TheApp, {}).pipe(Effect.provide(asApp(appId)));
    }).pipe(Effect.provide(Layer.merge(world, Secrets.Signer.layer))),
  );

  expect([String(app.id), app.client_id], "the App GitHub answered for is ours").toContain(appId);
  expect(app.slug.length, "a slug").toBeGreaterThan(0);

  // The one line this law prints: the App's id and slug, nothing of the key or the token.
  process.stdout.write(`I4: GitHub answered as the App ${app.id}, ${app.slug}\n`);
});
