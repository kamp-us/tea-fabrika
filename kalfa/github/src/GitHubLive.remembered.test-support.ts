// What the remembered-answer laws (GitHubLive.remembered.test.ts) share: replies with and without a tag, a run over the live
// Layer whose bound comes from the real settings group, and the checks for an answer read or refused.
import { assert, expect } from "@effect/vitest";
import type { SettingGroup } from "@kalfa/config";
import { Cause, Effect, Exit, Redacted } from "effect";

import { failure, SEED, ZenAsLogin } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { githubGroupSettings, liveSettings, reply } from "./GitHubLive.test-support.ts";
import { type Run, type Script, through } from "./GitHubLive.wire.test-support.ts";
import type * as Settings from "./Settings.ts";

export const rememberedRuns = { arbitrary: { seed: SEED, runs: 30 } };

/** A 2xx GitHub sends, with a tag when one is given. */
export const saved = (
  text: string | null,
  etag?: string,
  headers: Readonly<Record<string, string>> = {},
  status = 200,
) => reply(text, status, { ...headers, ...(etag === undefined ? {} : { etag }) });

/** GitHub's `304 Not Modified`: no body, and the headers given. */
export const unchanged = (headers: Readonly<Record<string, string>> = {}) =>
  reply(null, 304, headers);

/** `GET /zen` as the login, or with a call's own token. */
export const readZen = (token?: string) =>
  GitHub.call(ZenAsLogin, {}, token === undefined ? undefined : { token: Redacted.make(token) });

/** The stand-in answers each request with the next reply; `fails` is an exchange that got no answer. */
export const scriptedReplies =
  (...answers: ReadonlyArray<Response | "fails">): Script =>
  (_seen, index) => {
    const answer = answers[index];

    if (answer === undefined || answer === "fails") {
      throw new TypeError("the stand-in did not answer");
    }

    return answer;
  };

/** The live settings, with the bound the real settings group gives for this environment: 500 when the environment is empty. */
export const boundSettings = (
  env: Readonly<Record<string, string>> = {},
  live: Parameters<typeof liveSettings>[0] = {},
): Effect.Effect<Settings.Values, SettingGroup.SettingsError> =>
  Effect.map(githubGroupSettings(env), (group) => ({
    ...liveSettings(live),
    rememberedAnswers: group.rememberedAnswers,
  }));

/** A run over the live Layer as the plain token `ghp_mock`, or as `login`, with the bound `env` gives. */
export const remembering = <A, E>(
  program: Effect.Effect<A, E, GitHub.GitHub>,
  script: Script,
  options: {
    readonly login?: string;
    readonly as?: GitHub.Login.Login;
    readonly env?: Readonly<Record<string, string>>;
  } = {},
): Effect.Effect<Run<A, E | GitHub.GitHubError | GitHub.RateLimited>, SettingGroup.SettingsError> =>
  Effect.flatMap(boundSettings(options.env), (settings) =>
    through(
      program,
      {
        login: options.login ?? "ghp_mock",
        settings,
        ...(options.as === undefined ? {} : { as: options.as }),
      },
      script,
    ),
  );

/** What the program returned: the run must have succeeded. */
export const readValues = <A, E>(run: Run<A, E>): A => {
  assert.isTrue(
    Exit.isSuccess(run.exit),
    Exit.isFailure(run.exit) ? Cause.pretty(run.exit.cause) : undefined,
  );

  if (Exit.isSuccess(run.exit)) {
    return run.exit.value;
  }

  throw new Error("expected the program to return its reads");
};

/** The reason a call failed with, or its `RateLimited`. */
export const reason = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) => {
  const error = failure(exit);

  return error?._tag === "GitHubError" ? error.reason : error;
};

/** A 304 that was not paired: it fails as today, an answer this client does not read. */
export const unpaired = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) => {
  expect(failure(exit)?._tag).toBe("GitHubError");
  expect(reason(exit)).toMatchObject({
    _tag: "Undecodable",
    side: "answer",
    message: "GitHub answered 304, which this client does not read",
  });
};

/** The `github.call` spans of a run. */
export const callSpans = <A, E>(run: Run<A, E>) =>
  run.spans.filter((span) => span.name === "github.call");

export const STATUS = "http.response.status_code";

export const MARKER = "kalfa.github.remembered_answer";
