import { expect } from "@effect/vitest";
// The GitHub subject of the shared watch laws: one fake GitHub that answers pull routes from a cell of held change requests and review
// and check routes from a held set of reviews and checks, as the change request and review fakes do, with a poll interval of its own.
// A watch on GitHub asks again after each `GitHub.poll`, so the subject settles by moving the test clock one interval.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, Duration, Effect, Hash, Layer, Redacted, Ref } from "effect";
import { TestClock } from "effect/testing";

import type * as AccessGrant from "../AccessGrant.ts";
import type * as ChangeRequest from "../ChangeRequest.ts";
import { failureWord } from "../CodeHost.test-support.ts";
import type { ReviewCheckSeed, WatchSubject } from "../CodeHostTest.test-support.ts";
import type * as Errors from "../Errors.ts";
import type * as Settings from "../Settings.ts";
import {
  answersFor,
  ManyPulls,
  OnePull,
  type Held as PullsHeld,
  Hosted as Pulls,
  raw,
  recorded,
  subject as pullSubject,
  type Sent,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import {
  answer,
  changeKey,
  hold,
  Hosted as ReviewChecks,
  subject as reviewCheckSubject,
} from "./ReviewChecks.test-support.ts";

/** How long the subject's GitHub says a watch waits. */
class Interval extends Context.Service<Interval, Duration.Duration>()(
  "@kalfa/codehost/github/test/Interval",
) {}

/** The default branch the fake's repositories have: a host settings read answers it, and a law changes it. */
export class DefaultBranch extends Context.Service<DefaultBranch, Ref.Ref<string>>()(
  "@kalfa/codehost/github/test/DefaultBranch",
) {}

/** What a watch subject's host holds, past `CodeHost`: the cells the fake answers from, its interval and the requests it was sent. */
export type Watched = Pulls | ReviewChecks | DefaultBranch | Interval | Sent;

/** What the GitHub layers take besides the settings, as a law hands it on. */
type Options = Parameters<typeof CodeHostGitHub.layer>[1];

const PULL_ROUTES: ReadonlySet<string> = new Set([OnePull.route, ManyPulls.route]);

const SETTINGS = "GET /repos/{owner}/{repo}";
const ONE_ISSUE = "GET /repos/{owner}/{repo}/issues/{issue_number}";
/** The issue routes, each answered as a repository that has no issues and no comments. */
const NO_ISSUES: ReadonlyArray<GitHubTest.Answer> = [
  raw(ONE_ISSUE, 404, '{"message":"Not Found"}'),
  raw("GET /repos/{owner}/{repo}/issues", 200, "[]"),
  raw("GET /repos/{owner}/{repo}/issues/comments", 200, "[]"),
  raw("GET /repos/{owner}/{repo}/issues/{issue_number}/comments", 200, "[]"),
];

/** A repository's settings, with the default branch the cell holds. */
const settingsOf = (branch: string): GitHubTest.Answer =>
  raw(
    SETTINGS,
    200,
    JSON.stringify({
      allow_merge_commit: true,
      allow_squash_merge: true,
      allow_rebase_merge: false,
      default_branch: branch,
      delete_branch_on_merge: true,
      allow_auto_merge: false,
    }),
  );

/** A fake GitHub whose `poll` is `every`, answering each request from what the cells hold when it is sent. */
const fromCells = (
  every: Duration.Duration,
): Layer.Layer<GitHub.GitHub, never, Pulls | ReviewChecks | DefaultBranch> =>
  Layer.effect(
    GitHub.GitHub,
    Effect.gen(function* () {
      const pulls = yield* Pulls;
      const reviewChecks = yield* ReviewChecks;
      const branch = yield* DefaultBranch;

      return GitHub.GitHub.of({
        send: (request) =>
          Effect.gen(function* () {
            const answers = PULL_ROUTES.has(request.route)
              ? answersFor(yield* Ref.get(pulls), request)
              : request.route === SETTINGS
                ? [settingsOf(yield* Ref.get(branch))]
                : request.route.includes("/issues")
                  ? NO_ISSUES
                  : [answer(reviewChecks, request)];
            return yield* GitHub.GitHub.use((fake) => fake.send(request)).pipe(
              Effect.provide(GitHubTest.layer(answers)),
            );
          }),
        poll: every,
      });
    }),
  );

/** A host's layer over a recorded fake GitHub that answers from the cells of a seed and asks again every `every`. */
const over = <A>(
  seed: ReviewCheckSeed,
  every: Duration.Duration,
  layer: Layer.Layer<A, never, GitHub.GitHub>,
) =>
  layer.pipe(
    Layer.provideMerge(recorded(fromCells(every))),
    Layer.provideMerge(
      Layer.mergeAll(
        Layer.effect(Pulls, Ref.make<PullsHeld>({ held: seed.changeRequests, failing: new Map() })),
        Layer.effect(
          ReviewChecks,
          Effect.sync(() => hold(seed)),
        ),
        Layer.effect(DefaultBranch, Ref.make("main")),
        Layer.succeed(Interval, every),
      ),
    ),
  );

/** A host over GitHub's layer with these settings and options, asking again every `every`. */
export const hostEvery =
  (every: Duration.Duration, options?: Options) =>
  (seed: ReviewCheckSeed, settings: Settings.Values) =>
    over(seed, every, CodeHostGitHub.layer(settings, options));

/** The same, over a grant's layer: each read is checked against the grant first. */
export const grantedEvery =
  (every: Duration.Duration, grant: AccessGrant.AccessGrant, options?: Options) =>
  (seed: ReviewCheckSeed, settings: Settings.Values) =>
    over(seed, every, CodeHostGitHub.granted(grant, settings, options));

/** An interval of 1 to 3600 whole seconds read off the seed, so each drawn world watches at its own pace. */
const intervalOf = (seed: ReviewCheckSeed): Duration.Duration =>
  Duration.seconds(
    1 + (Math.abs(Hash.string(seed.commits.map(({ commit }) => commit).join(" "))) % 3600),
  );

/** The client's failure an error holds as its hidden cause, unwrapped; none when it holds none. */
const hidden = (error: Errors.ReadError): unknown =>
  "cause" in error && Redacted.isRedacted(error.cause) ? Redacted.value(error.cause) : undefined;

/** Lets the host answer: the test clock moves one interval. */
const settle: Effect.Effect<void, never, Interval> = Interval.use(TestClock.adjust);

export const subject: WatchSubject<Watched> = {
  host: (seed, settings) => hostEvery(intervalOf(seed))(seed, settings),
  settle,
  // GitHub makes a new error for each read: the same tag and reason, and the same client failure as its hidden cause.
  sameFailure: (watched, got) => {
    expect(failureWord(watched)).toBe(failureWord(got));
    expect(hidden(watched), "the client's failure, as the hidden cause").toEqual(hidden(got));
  },
  add: (row: ChangeRequest.ChangeRequest) =>
    Effect.gen(function* () {
      const cell = yield* Pulls;
      yield* Ref.update(cell, (now) => ({ ...now, held: [...now.held, row] }));
      const reviewChecks = yield* ReviewChecks;
      const key = changeKey(row.id.repository, row.id.number);
      if (!reviewChecks.reviews.has(key)) reviewChecks.reviews.set(key, []);
    }),
  change: pullSubject.change,
  addReview: reviewCheckSubject.addReview,
  dismissReview: reviewCheckSubject.dismissReview,
  setCheck: reviewCheckSubject.setCheck,
  fail: (name, error) =>
    name === "reviews" || name === "checks"
      ? reviewCheckSubject.fail(name, error)
      : pullSubject.fail(name, error),
};

/** The subject, over a layer handed these options: the shared laws run on it unchanged. */
export const subjectWith = (
  options: (seed: ReviewCheckSeed) => Options,
): WatchSubject<Watched> => ({
  ...subject,
  host: (seed, settings) => hostEvery(intervalOf(seed), options(seed))(seed, settings),
});
