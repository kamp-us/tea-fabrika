import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, Effect, Layer, Match, Option, type Schema } from "effect";

import { SEED, withMost } from "../CodeHost.test-support.ts";
import type { ReviewCheckSeed, ReviewCheckSubject } from "../CodeHostTest.test-support.ts";
import type { Errors, Review } from "../index.ts";
import { asked, NEVER_WAIT, POLL, raw, recorded } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

export const REVIEWS = "GET /repos/{owner}/{repo}/pulls/{pull_number}/reviews";
export const RUNS = "GET /repos/{owner}/{repo}/commits/{ref}/check-runs";
export const STATUS = "GET /repos/{owner}/{repo}/commits/{ref}/status";

export const runs = 100;
export const property = { arbitrary: { runs, seed: SEED } };
export const host = (answers: ReadonlyArray<GitHubTest.Answer>, most: number) =>
  CodeHostGitHub.layer(withMost(most)).pipe(
    Layer.provideMerge(recorded(GitHubTest.layer(answers, NEVER_WAIT))),
  );

export const reviewRow = (review: Review.Review, id: number) => ({
  id,
  state: review._tag === "Approve" ? "APPROVED" : "CHANGES_REQUESTED",
  user: { id: review.reviewer.id, login: review.reviewer.name },
  commit_id: review.commit,
});

export const runRow = (
  head_sha: string,
  name: string,
  status: string,
  conclusion: string | null,
  completed_at: string | null = null,
  started_at: string | null = null,
  id = 1,
) => ({ id, head_sha, name, status, conclusion, started_at, completed_at });

export const statusAt = (
  context: string,
  state: string,
  updated_at = "2024-01-01T10:00:00Z",
  id = 1,
) => ({
  id,
  context,
  state,
  updated_at,
  created_at: "2024-01-01T00:00:00Z",
});

export const statusPage = (sha: string, ...statuses: ReadonlyArray<Schema.Json>) => ({
  sha,
  statuses,
  state: "failure",
});
export const runPage = (...check_runs: ReadonlyArray<Schema.Json>) => ({
  total_count: 0,
  check_runs,
});

export const response = (body: Schema.Json, status = 200, headers?: GitHub.Reply["headers"]) =>
  raw(REVIEWS, status, JSON.stringify(body), headers).reply;

export const pages = (
  route: GitHub.RouteName,
  ...pages: ReadonlyArray<Schema.Json | GitHubTest.Answer["reply"]>
): GitHubTest.Answer => ({
  route,
  reply: (request) => {
    const number = Number(request.query["page"] ?? 1);
    const value = pages[number - 1];
    if (value === undefined) throw new Error(`Unexpected page ${number} of ${route}`);
    if (typeof value === "function") return value(request);
    const query = new URLSearchParams({
      per_page: "100",
      ...(route === RUNS ? { filter: "all" } : {}),
      page: String(number + 1),
    });
    return response(
      value,
      200,
      number < pages.length
        ? { link: `<https://api.github.com${request.path}?${query}>; rel="next"` }
        : {},
    )(request);
  },
});

export const tripwire: GitHubTest.Answer["reply"] = () => {
  throw new Error("A page after the overflow witness was requested");
};

export const changeKey = (repository: string, number: string | number) => `${repository}#${number}`;
const commitKey = (repository: string, commit: string) => `${repository}@${commit}`;

type ReviewRow = Omit<ReturnType<typeof reviewRow>, "state"> & { readonly state: string };
type ReadName = "reviews" | "checks";

export interface Held {
  readonly reviews: Map<string, ReadonlyArray<ReviewRow>>;
  readonly checks: Map<string, ReadonlyMap<string, Schema.Json>>;
  readonly failing: Map<ReadName, Errors.ReadError>;
}

export class Hosted extends Context.Service<Hosted, Held>()(
  "@kalfa/codehost/github/test/ReviewChecks",
) {}

export const hold = (seed: ReviewCheckSeed): Held => ({
  reviews: new Map(seed.changeRequests.map(({ id }) => [changeKey(id.repository, id.number), []])),
  checks: new Map(
    seed.commits.map(({ repository, commit }) => [commitKey(repository, commit), new Map()]),
  ),
  failing: new Map(),
});

const fault = (route: GitHub.RouteName, failure: Errors.ReadError): GitHubTest.Answer =>
  Match.valueTags(failure, {
    HostUnavailable: () => raw(route, 503, ""),
    HostRefused: () => raw(route, 403, '{"message":"refused"}'),
    HostUnreadable: () => raw(route, 200, "{ not json"),
    TooMany: () => ({ route, reply: tripwire }),
  });

export const answer = (held: Held, request: GitHub.Request): GitHubTest.Answer => {
  const route = request.route;
  const repository = asked(request);
  const failing = held.failing.get(route === REVIEWS ? "reviews" : "checks");
  if (failing !== undefined) return fault(route, failing);
  const ref = request.params["ref"] ?? "";
  const checks = held.checks.get(commitKey(repository, ref));
  const reviews = held.reviews.get(changeKey(repository, request.params["pull_number"] ?? ""));
  const body =
    route === REVIEWS
      ? reviews
      : checks === undefined
        ? undefined
        : route === STATUS
          ? statusPage(ref)
          : runPage(...checks.values());
  return body === undefined ? raw(route, 404, '{"message":"missing"}') : pages(route, body);
};

const fromCell = Layer.effect(
  GitHub.GitHub,
  Hosted.use((held) =>
    Effect.succeed(
      GitHub.GitHub.of({
        send: (request) =>
          GitHub.GitHub.use((fake) => fake.send(request)).pipe(
            Effect.provide(GitHubTest.layer([answer(held, request)])),
          ),
        poll: POLL,
      }),
    ),
  ),
);

export const subject: ReviewCheckSubject<Hosted> = {
  host: (seed, settings) =>
    CodeHostGitHub.layer(settings).pipe(
      Layer.provide(fromCell),
      Layer.provideMerge(
        Layer.effect(
          Hosted,
          Effect.sync(() => hold(seed)),
        ),
      ),
    ),
  addReview: (id, review) =>
    Hosted.use((held) =>
      Effect.sync(() => {
        const key = changeKey(id.repository, id.number);
        const rows = held.reviews.get(key) ?? [];
        held.reviews.set(key, [...rows, reviewRow(review, rows.length + 1)]);
      }),
    ),
  dismissReview: (id, index) =>
    Hosted.use((held) =>
      Effect.sync(() => {
        const key = changeKey(id.repository, id.number);
        const rows = held.reviews.get(key) ?? [];
        const chosen = rows.filter((row) => row.state !== "DISMISSED")[index];
        held.reviews.set(
          key,
          rows.map((row) => (row === chosen ? { ...row, state: "DISMISSED" } : row)),
        );
      }),
    ),
  setCheck: (repository, commit, check) =>
    Hosted.use((held) =>
      Effect.sync(() => {
        const key = commitKey(repository, commit);
        const checks = new Map(held.checks.get(key));
        const verdict = { Pending: null, Passed: "success", Failed: "failure", None: "neutral" }[
          check.state
        ];
        checks.set(
          check.name,
          runRow(commit, check.name, verdict === null ? "queued" : "completed", verdict),
        );
        held.checks.set(key, checks);
      }),
    ),
  fail: (name, error) =>
    Hosted.use((held) =>
      Effect.sync(() => {
        if (Option.isSome(error)) held.failing.set(name, error.value);
        else held.failing.delete(name);
      }),
    ),
};
