// Shared fixtures and assertions for the live conditional GET laws.
import { assert, expect } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Redacted } from "effect";
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http";
import { failure, SEED, ZenAsLogin } from "./GitHub.test-support.ts";
import * as GitHub from "./GitHub.ts";
import { reply } from "./GitHubLive.test-support.ts";
import type { Run, Script } from "./GitHubLive.wire.test-support.ts";

export const conditionalRuns = { arbitrary: { seed: SEED, runs: 30 } };
export const saved = (text: string, etag?: string, headers: Record<string, string> = {}, status = 200) =>
  reply(text, status, { ...headers, ...(etag === undefined ? {} : { etag }) });
export const unchanged = (headers: HeadersInit = {}) => reply(null, 304, headers);
export const readZen = (token?: string) =>
  GitHub.call(ZenAsLogin, {}, token === undefined ? undefined : { token: Redacted.make(token) });
export const conditionalLogin = { login: "ghp_mock" };

export const rewriteMiddleRequests = (name: string, value: string) => {
  let exchanges = 0;
  return Layer.effect(
    HttpClient.HttpClient,
    Effect.map(
      HttpClient.HttpClient,
      HttpClient.mapRequest((request) => {
        const exchange = exchanges++;
        return exchange === 1 || exchange === 2 ? HttpClientRequest.setHeader(request, name, value) : request;
      }),
    ),
  ).pipe(Layer.provide(FetchHttpClient.layer));
};

export const scriptedReplies =
  (...answers: ReadonlyArray<Response | "fails">): Script =>
  (_seen, index) => {
    const answer = answers[index];
    if (answer === undefined || answer === "fails") throw new Error("the stand-in did not answer");
    return answer;
  };

export const readValues = <A, E>(run: Run<A, E>): A => {
  assert.isTrue(Exit.isSuccess(run.exit), Exit.isFailure(run.exit) ? Cause.pretty(run.exit.cause) : undefined);
  if (Exit.isSuccess(run.exit)) return run.exit.value;
  throw new Error("expected the program to return its reads");
};

export const reason = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) => {
  const error = failure(exit);
  return error?._tag === "GitHubError" ? error.reason : error;
};

export const unpaired = (exit: Exit.Exit<unknown, GitHub.GitHubError | GitHub.RateLimited>) => {
  expect(failure(exit)?._tag).toBe("GitHubError");
  expect(reason(exit)).toMatchObject({
    _tag: "Undecodable",
    side: "answer",
    message: "GitHub answered 304, which this client does not read",
  });
};
