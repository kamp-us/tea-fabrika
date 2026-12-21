import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import {
  Cause,
  Context,
  DateTime,
  Deferred,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Predicate,
  Redacted,
  type Schema,
} from "effect";
import { TestClock } from "effect/testing";

import type { AccessGrant } from "../AccessGrant.ts";
import { failureWord, path, SEED, traced, withMost } from "../CodeHost.test-support.ts";
import { CodeHost } from "../CodeHost.ts";
import {
  hostSettings,
  HOST_SETTINGS_LAWS,
  type HostSettingsSubject,
  lawsRun,
} from "../CodeHostTest.test-support.ts";
import type { ReadError } from "../Errors.ts";
import { hostSettingsDraw, hostSettingsWorld } from "../HostSettings.test-support.ts";
import type { Field, HostSettings } from "../HostSettings.ts";
import { checkSettingsSpan } from "../HostSettingsTest.test-support.ts";
import { Read } from "../Read.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { asked, NEVER_WAIT, POLL, raw, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { GRANT_SECRET, grantOf } from "./Grants.test-support.ts";

const GET = "GET /repos/{owner}/{repo}";
const MOST = withMost(1);
const runs = 100;
const run = { arbitrary: { runs, seed: SEED } };
const draws = { drawn: hostSettingsDraw };
const read = (repository: RepositoryPath) =>
  CodeHost.use((host) => host.get(Read.hostSettings(repository)));

const wire = (value: Pick<HostSettings, Field>) => ({
  allow_merge_commit: value.mergeCommit,
  allow_squash_merge: value.squash,
  allow_rebase_merge: value.rebase,
  default_branch: value.defaultBranch,
  delete_branch_on_merge: value.deleteSourceBranch,
  allow_auto_merge: value.autoMerge,
});
const body = (value: Schema.Json, status = 200) => raw(GET, status, JSON.stringify(value));

const fake = (answer: GitHubTest.Answer) => GitHubTest.layer([answer], NEVER_WAIT);

class Hosted extends Context.Service<
  Hosted,
  {
    readonly held: Map<string, HostSettings>;
    failure: Option.Option<ReadError>;
  }
>()("@kalfa/codehost/github/test/HostSettings") {}

const fromCell = Layer.effect(
  GitHub.GitHub,
  Hosted.use((cell) =>
    Effect.succeed(
      GitHub.GitHub.of({
        poll: POLL,
        send: (request) =>
          Effect.suspend(() => {
            const stored = cell.held.get(asked(request));
            const failure = Option.getOrUndefined(cell.failure);
            const answer =
              failure === undefined
                ? stored === undefined
                  ? body({ message: "missing" }, 404)
                  : body(wire(stored))
                : failure._tag === "HostUnavailable"
                  ? raw(GET, 503, "")
                  : failure._tag === "HostRefused"
                    ? body({ message: "synthetic refusal" }, 403)
                    : raw(GET, 200, "{ not json");
            return GitHub.GitHub.use((github) => github.send(request)).pipe(
              Effect.provide(fake(answer)),
            );
          }),
      }),
    ),
  ),
);

const subject: HostSettingsSubject<Hosted> = {
  host: () =>
    CodeHostGitHub.layer(MOST).pipe(
      Layer.provide(fromCell),
      Layer.provideMerge(
        Layer.effect(
          Hosted,
          Effect.sync(() => ({ held: new Map(), failure: Option.none() })),
        ),
      ),
    ),
  set: (repository, value) =>
    Hosted.use((cell) =>
      Effect.sync(() => {
        cell.held.set(repository, value);
      }),
    ),
  fail: (error) =>
    Hosted.use((cell) =>
      Effect.sync(() => {
        cell.failure = error;
      }),
    ),
};

const suiteName = "GitHub host settings";
hostSettings(suiteName, subject, { runs, timeout: 5000 });

it("HS8 scenario: GitHub completes every shared host settings law", () => {
  expect(HOST_SETTINGS_LAWS).toEqual(["HS3", "HS4", "HS5"]);
  expect(lawsRun(suiteName)).toEqual(HOST_SETTINGS_LAWS);
});

const target = (word: string) => {
  const owner = `Group${word}é`;
  const repo = "Pr%oject/Part";
  return { owner, repo, repository: path(`${owner}/${repo}`) };
};
type Target = ReturnType<typeof target>;

const observe = (
  repository: RepositoryPath,
  github: Layer.Layer<GitHub.GitHub>,
  grant?: AccessGrant,
) => {
  const host =
    grant === undefined ? CodeHostGitHub.layer(MOST) : CodeHostGitHub.granted(grant, MOST);
  return Effect.gen(function* () {
    const observation = yield* traced(Effect.exit(read(repository)));
    return { ...observation, requests: yield* sent };
  }).pipe(Effect.provide(host.pipe(Layer.provideMerge(recorded(github)))));
};

type Observation = Effect.Success<ReturnType<typeof observe>>;

type Request = { readonly mode: "Login" | "Token"; readonly status?: number };
const checkCall = (
  result: Observation,
  asked: Target,
  request: Request | undefined,
  markers: ReadonlyArray<string>,
) => {
  expect(result.spans.map((span) => span.name)).toEqual(
    request === undefined ? ["codehost.get"] : ["codehost.get", "github.call"],
  );
  expect(result.requests).toHaveLength(request === undefined ? 0 : 1);
  for (const actual of result.requests) {
    expect(actual.route).toBe(GET);
    expect(actual.method).toBe("GET");
    expect(actual.params).toStrictEqual({ owner: asked.owner, repo: asked.repo });
    expect(actual.path).toBe(
      `/repos/${encodeURIComponent(asked.owner)}/${encodeURIComponent(asked.repo)}`,
    );
    expect(actual.query).toStrictEqual({});
    expect(actual.body).toBeUndefined();
    expect(actual.auth._tag).toBe(request?.mode);
    if (actual.auth._tag === "Token")
      expect(Redacted.value(actual.auth.token) === GRANT_SECRET).toBe(true);
  }
  for (const span of result.spans) {
    if (span.name === "codehost.get") {
      checkSettingsSpan(
        span,
        {
          "kalfa.codehost.read": "hostSettings",
          "kalfa.codehost.repository": asked.repository,
        },
        markers,
        "Success",
      );
    } else {
      expect(Option.getOrUndefined(span.parent)).toBe(result.spans[0]);
      checkSettingsSpan(
        span,
        {
          "http.request.method": "GET",
          "kalfa.github.operation": GET,
          ...(request?.status === undefined ? {} : { "http.response.status_code": request.status }),
          ...(request?.status === 429
            ? {
                "kalfa.github.limit": "secondary",
                "kalfa.github.until": "1970-01-01T00:00:10.000Z",
                "kalfa.github.resource": "core",
              }
            : {}),
        },
        markers,
        Exit.isFailure(result.answer) && Cause.hasInterruptsOnly(result.answer.cause)
          ? "Interrupted"
          : result.answer._tag,
      );
    }
  }
};

it.effect(
  "HS5 scenario: interrupting a blocked settings GET keeps the interruption's cause out of both native spans, and the github.call span ends interrupted with no fiber id",
  () =>
    Effect.gen(function* () {
      const asked = target("Interrupt");
      const started = yield* Deferred.make<void>();
      const stopped = yield* Deferred.make<void>();
      const github = Layer.succeed(GitHub.GitHub, {
        poll: POLL,
        send: () =>
          Deferred.succeed(started, undefined).pipe(
            Effect.andThen(Effect.sleep("1 second")),
            Effect.andThen(Effect.die("the blocked send must be interrupted")),
            Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
          ),
      });
      yield* Effect.gen(function* () {
        const observation = yield* traced(
          Effect.gen(function* () {
            const fiber = yield* Effect.forkChild(read(asked.repository));
            yield* Deferred.await(started);
            const interrupt = yield* Effect.forkChild(Fiber.interrupt(fiber), {
              startImmediately: true,
            });
            yield* TestClock.adjust("1 second");
            yield* Fiber.join(interrupt);
            return yield* Fiber.await(fiber);
          }),
        );
        expect(yield* Deferred.isDone(stopped)).toBe(true);
        expect(Exit.hasInterrupts(observation.answer)).toBe(true);
        checkCall({ ...observation, requests: yield* sent }, asked, { mode: "Login" }, []);
      }).pipe(
        Effect.provide(CodeHostGitHub.layer(MOST).pipe(Layer.provideMerge(recorded(github)))),
      );
    }),
);

it.effect.prop(
  "HS10 a complete 200 reads exactly six fields by one encoded GET, and every incomplete or invalid 200 is unreadable",
  draws,
  ({ drawn }) =>
    Effect.gen(function* () {
      const { current, uniform, branchMarker } = hostSettingsWorld(drawn);
      const asked = target(drawn.word);
      const unused = `not a settings field ${drawn.word}`;
      const invalid = `wrong boolean value ${drawn.word}`;
      const malformed = `raw answer beyond decoding ${drawn.word}`;
      const markers = [branchMarker, unused, invalid, malformed];
      const complete = wire(current);
      for (const value of [current, uniform(false), uniform(true)]) {
        const observation = yield* observe(
          asked.repository,
          fake(
            raw(
              GET,
              200,
              JSON.stringify({
                ...wire(value),
                unrelated: unused,
              }),
              { link: '<https://api.github.com/never-requested>; rel="next"' },
            ),
          ),
        );
        checkCall(observation, asked, { mode: "Login", status: 200 }, markers);
        expect(Exit.isSuccess(observation.answer) && { ...observation.answer.value }).toStrictEqual(
          value,
        );
      }

      const unreadable = [
        body({ default_branch: current.defaultBranch }),
        raw(GET, 200, `{ "${malformed}"`),
        ...["", "HEAD", "x..y"].map((branch) => body({ ...complete, default_branch: branch })),
      ];
      for (const key of Object.keys(complete)) {
        unreadable.push(
          body(Object.fromEntries(Object.entries(complete).filter(([field]) => field !== key))),
          body({ ...complete, [key]: null }),
          body({ ...complete, [key]: key === "default_branch" ? false : invalid }),
        );
      }
      for (const fixture of unreadable) {
        const observation = yield* observe(asked.repository, fake(fixture));
        checkCall(observation, asked, { mode: "Login", status: 200 }, markers);
        const diagnostic = expectReadError(observation.answer, "HostUnreadable", "Undecodable");
        expect(diagnostic).toMatchObject({
          reason: { side: "answer", cause: { _tag: "SchemaError" } },
        });
      }
    }),
  run,
);

const expectReadError = (answer: Observation["answer"], expected: string, reason?: string) => {
  expect(Exit.isFailure(answer)).toBe(true);
  if (!Exit.isFailure(answer)) return;
  const [failure] = answer.cause.reasons;
  expect(failure?._tag).toBe("Fail");
  if (failure?._tag !== "Fail") return;
  const error = failure.error;
  expect(failureWord(error)).toBe(expected);
  const hidden = error._tag === "TooMany" ? undefined : error.cause;
  if (reason === undefined) {
    expect(hidden).toBeUndefined();
    return;
  }
  expect(hidden).toBeDefined();
  const diagnostic = hidden === undefined ? undefined : Redacted.value(hidden);
  if (reason === "RateLimited") {
    expect(Predicate.isTagged(diagnostic, "RateLimited")).toBe(true);
  } else {
    expect(Predicate.isTagged(diagnostic, "GitHubError")).toBe(true);
    if (Predicate.isTagged(diagnostic, "GitHubError")) {
      expect(diagnostic).toMatchObject({ operation: GET, reason: { _tag: reason } });
    }
  }
  return diagnostic;
};

it.effect.prop(
  "HS11 remote settings failures use the existing read tags and retain diagnostics only for the caller",
  draws,
  ({ drawn }) =>
    Effect.gen(function* () {
      const asked = target(drawn.word);
      const message = `stand-in provider message ${drawn.word}`;
      yield* TestClock.setTime(0);
      const transport = Layer.succeed(GitHub.GitHub, {
        poll: POLL,
        send: () =>
          Effect.fail(
            new GitHub.GitHubError({
              operation: GET,
              reason: new GitHub.Unavailable({
                mayHaveApplied: false,
                cause: new Error(message),
              }),
            }),
          ),
      });
      for (const [status, expected, reason] of [
        [401, "HostRefused login", "ClientError"],
        [403, "HostRefused denied", "ClientError"],
        [404, "HostRefused missing", "ClientError"],
        [410, "HostRefused missing", "ClientError"],
        [429, "HostUnavailable", "RateLimited"],
        [503, "HostUnavailable", "ServerError"],
        [202, "HostUnreadable", "Undecodable"],
        [undefined, "HostUnavailable", "Unavailable"],
      ] as const) {
        const github =
          status === undefined
            ? transport
            : status === 429
              ? fake(
                  raw(GET, status, JSON.stringify({ message }), {
                    "retry-after": "10",
                    "x-ratelimit-resource": "core",
                  }),
                )
              : fake(body({ message }, status));
        const observation = yield* observe(asked.repository, github);
        checkCall(
          observation,
          asked,
          status === undefined ? { mode: "Login" } : { mode: "Login", status },
          [message],
        );
        const diagnostic = expectReadError(observation.answer, expected, reason);
        if (reason === "ClientError")
          expect(diagnostic).toMatchObject({ reason: { status, message } });
      }
    }),
  run,
);

it.effect.prop(
  "HS11 the exact in-time read grant alone reaches the GET without login fallback or a write action",
  draws,
  ({ drawn }) =>
    Effect.gen(function* () {
      const { current, branchMarker } = hostSettingsWorld(drawn);
      const asked = target(drawn.word);
      const { repository } = asked;
      const expiresAt = 10_000;
      const expires = DateTime.makeUnsafe(expiresAt);
      const complete = fake(body(wire(current)));
      const markers = [branchMarker];
      for (const { on, actions, at, reason } of [
        { on: repository, actions: ["push"], at: expiresAt - 1, reason: "grant" },
        { on: path(`Other/${asked.repo}`), actions: ["read"], at: expiresAt - 1, reason: "grant" },
        {
          on: path(`${asked.owner.toLowerCase()}/${asked.repo}`),
          actions: ["read"],
          at: expiresAt - 1,
          reason: "grant",
        },
        { on: repository, actions: ["read"], at: expiresAt, reason: "expired" },
        { on: repository, actions: ["read"], at: expiresAt + 1, reason: "expired" },
      ] as const) {
        yield* TestClock.setTime(0);
        const grant = yield* grantOf(on, actions, expires);
        yield* TestClock.setTime(at);
        const observation = yield* observe(repository, complete, grant);
        checkCall(observation, asked, undefined, markers);
        expectReadError(observation.answer, `HostRefused ${reason}`);
      }

      yield* TestClock.setTime(0);
      const grant = yield* grantOf(repository, ["read"], expires);
      yield* TestClock.setTime(expiresAt - 1);
      const readOnly = yield* observe(repository, complete, grant);
      checkCall(readOnly, asked, { mode: "Token", status: 200 }, markers);
      expect(Exit.isSuccess(readOnly.answer) && { ...readOnly.answer.value }).toStrictEqual(
        current,
      );
      const partial = Object.fromEntries(
        Object.entries(wire(current)).filter(([key]) => key !== "allow_auto_merge"),
      );
      const cut = yield* observe(repository, fake(body(partial)), grant);
      checkCall(cut, asked, { mode: "Token", status: 200 }, markers);
      expectReadError(cut.answer, "HostUnreadable", "Undecodable");
      const message = `grant refused by the provider ${drawn.word}`;
      const denied = yield* observe(repository, fake(body({ message }, 403)), grant);
      checkCall(denied, asked, { mode: "Token", status: 403 }, [...markers, message]);
      expect(expectReadError(denied.answer, "HostRefused denied", "ClientError")).toMatchObject({
        reason: { message },
      });
    }),
  run,
);
