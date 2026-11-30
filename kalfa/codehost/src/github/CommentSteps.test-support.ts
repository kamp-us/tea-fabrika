// The comment laws' pieces on GitHub over a plain fake: a fake that holds every number asked, a service that fails one route, and the client
// failures (e1) to (e9), the posts (e8) and the wrong checks (g), each with what a comment gives. `GitDataWorld.test-support.ts` reads the step failures too, for a host commit's steps.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Layer, type Schema } from "effect";
import {
  failingWithError,
  NEVER_WAIT,
  OneIssue,
  OnePull,
  PostAComment,
  pullAsIssue,
  raw,
} from "./CodeHostGitHub.test-support.ts";

// ---------------------------------------------------------------------------------------------------------
// Comments over a plain fake, and the failures at each step
// ---------------------------------------------------------------------------------------------------------

/** A fake that holds every number asked, as the kind asked, and answers the post with this id and a link of the asked path. */
export const anyTarget = (id: number): Layer.Layer<GitHub.GitHub> =>
  GitHubTest.layer([
    GitHubTest.answer(OnePull, ({ params }) => ({ number: Number(params["pull_number"]) })),
    GitHubTest.answer(OneIssue, ({ params }) => ({ number: Number(params["issue_number"]) })),
    GitHubTest.answer(PostAComment, ({ params }) => ({ id, html_url: linkOf(params, id) }), { status: 201 }),
  ]);

/** The link GitHub writes for a comment: the asked owner, repository and number. */
export const linkOf = (params: Readonly<Record<string, string>>, id: number): string =>
  `https://github.com/${params["owner"]}/${params["repo"]}/issues/${params["issue_number"]}#issuecomment-${id}`;

/** A `GitHub` service whose answers to one route come from `failing`, and to every other from `happy`. */
export const steppedOver = (
  route: GitHub.RouteName,
  failingLayer: Layer.Layer<GitHub.GitHub>,
  happy: Layer.Layer<GitHub.GitHub>,
): Layer.Layer<GitHub.GitHub> =>
  Layer.effect(
    GitHub.GitHub,
    Effect.gen(function* () {
      const bad = yield* GitHub.GitHub.use(Effect.succeed).pipe(Effect.provide(failingLayer));
      const good = yield* GitHub.GitHub.use(Effect.succeed).pipe(Effect.provide(happy));

      return GitHub.GitHub.of({
        send: (request) => (request.route === route ? bad.send(request) : good.send(request)),
        poll: good.poll,
      });
    }),
  );

/** What a comment gives on GitHub: a comment, or the tag of a core error. */
type CommentOutcome = "a comment" | "HostUnavailable" | "HostRefused" | "HostUnreadable" | "WriteMayHaveApplied";

/** One failure of the client, how a fake makes it on a route answered with a 2xx of `ok`, and what a comment gives when it is at the check and at the post. */
interface StepFailure {
  readonly label: string;
  readonly answers: (route: GitHub.RouteName, ok: number) => Layer.Layer<GitHub.GitHub>;
  readonly check: CommentOutcome;
  readonly post: CommentOutcome;
}

/** (e1) to (e7) and (e9), with GitHub's text drawn around its words. */
export const stepFailures = (word: string, until: DateTime.Utc): ReadonlyArray<StepFailure> => {
  const always =
    (
      label: string,
      answers: (route: GitHub.RouteName, ok: number) => Layer.Layer<GitHub.GitHub>,
      check: CommentOutcome,
      post: CommentOutcome,
    ) =>
    (): StepFailure => ({ label, answers, check, post });
  const replying =
    (status: number, body: Record<string, string>, headers: Readonly<Record<string, string>> = {}) =>
    (route: GitHub.RouteName) =>
      GitHubTest.layer([raw(route, status, JSON.stringify(body), headers)], NEVER_WAIT);
  const throwing = (reason: GitHub.GitHubError["reason"]) => (route: GitHub.RouteName) =>
    failingWithError(new GitHub.GitHubError({ operation: route, reason }));

  return [
    ...(["primary", "secondary"] as const).map((limit) =>
      always(
        `(e1) RateLimited ${limit}`,
        (route) => failingWithError(new GitHub.RateLimited({ operation: route, until, limit })),
        "HostUnavailable",
        "HostUnavailable",
      )(),
    ),
    always("(e2) 429", replying(429, { message: `Too many ${word}` }), "HostUnavailable", "HostUnavailable")(),
    always(
      "(e2) 403, a primary rate limit",
      replying(
        403,
        { message: `API rate limit exceeded for installation ID ${word}.` },
        { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(DateTime.toEpochMillis(until) / 1000) },
      ),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    // The client reads a limit from GitHub's headers, never its text: the primary limit's words alone are a 403 like any other.
    always(
      "(e3) ClientError 403, the primary limit's text and no header",
      replying(403, { message: `API rate limit exceeded for installation ID ${word}.` }),
      "HostRefused",
      "HostRefused",
    )(),
    always(
      "(e2) 403, a secondary rate limit",
      replying(403, { message: `You have exceeded a secondary rate limit. ${word}` }),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    ...[
      [403, `Resource not accessible by integration ${word}`],
      [404, "Not Found"],
      [410, `Gone ${word}`],
      [422, `Validation Failed ${word}`],
    ].map(([status, message]) =>
      always(
        `(e3) ClientError ${status}`,
        replying(Number(status), { message: String(message) }),
        "HostRefused",
        "HostRefused",
      )(),
    ),
    ...[500, 502, 503].map((status) =>
      always(`(e4) ServerError ${status}`, replying(status, {}), "HostUnavailable", "WriteMayHaveApplied")(),
    ),
    always(
      "(e5) Unavailable, may have applied",
      throwing(new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error(word) })),
      "HostUnavailable",
      "WriteMayHaveApplied",
    )(),
    always(
      "(e5) Unavailable, never left",
      throwing(new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error(word) })),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    always(
      "(e6) Undecodable input",
      throwing(new GitHub.Undecodable({ side: "input", message: word })),
      "HostRefused",
      "HostRefused",
    )(),
    // (e9) A login that failed when its token was asked again, before the request went out: nothing was posted, so the
    // check and the post give the read's error, an outage under it unavailable and any other cause refused.
    ...(
      [
        ["KeyRefused", new GitHub.KeyRefused({ message: word }), "HostRefused"],
        ["ClientError 401", new GitHub.ClientError({ status: 401, message: `Bad credentials ${word}` }), "HostRefused"],
        ["Undecodable", new GitHub.Undecodable({ side: "answer", message: word }), "HostRefused"],
        ["ServerError 502", new GitHub.ServerError({ status: 502, mayHaveApplied: true }), "HostUnavailable"],
        ["Unavailable", new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error(word) }), "HostUnavailable"],
      ] as const
    ).map(([name, cause, expected]) =>
      always(
        `(e9) LoginFailed, ${name}`,
        throwing(new GitHub.LoginFailed({ login: "installation", cause })),
        expected,
        expected,
      )(),
    ),
    always(
      "(e7) Undecodable answer, a body that is no JSON",
      (route, ok) => GitHubTest.layer([raw(route, ok, `{ ${word}`)]),
      "HostUnreadable",
      "WriteMayHaveApplied",
    )(),
    always(
      "(e7) Undecodable answer, a status the client does not read",
      (route) => GitHubTest.layer([raw(route, 302, "")]),
      "HostUnreadable",
      "WriteMayHaveApplied",
    )(),
    always(
      "(e7) Undecodable answer, from the service",
      throwing(new GitHub.Undecodable({ side: "answer", message: word })),
      "HostUnreadable",
      "WriteMayHaveApplied",
    )(),
  ];
};

export const STEP_FAILURE_CLASSES = 24;

/** (e8): a 201 the post cannot make a `Comment` of. Each may have posted. */
export const badPosts = (id: number): ReadonlyArray<readonly [label: string, body: Record<string, Schema.Json>]> => [
  ["(e8) a 201 with no id", { html_url: `https://github.com/o/r/issues/1#issuecomment-${id}` }],
  ["(e8) a 201 with the id 0", { id: 0, html_url: `https://github.com/o/r/issues/1#issuecomment-${id}` }],
  ["(e8) a 201 with an http link", { id, html_url: `http://github.com/o/r/issues/1#issuecomment-${id}` }],
];

/** (g) and its kin: a 2xx at the check that is not about the target asked. Each is refused, and nothing is posted. */
export const wrongChecks = (
  number: number,
): ReadonlyArray<{
  readonly label: string;
  readonly kind: "issue" | "change request";
  readonly answer: GitHubTest.Answer;
}> => [
  {
    label: "(g) an issue answer of another number, a transfer",
    kind: "issue",
    answer: GitHubTest.answer(OneIssue, () => ({ number: number + 1 })),
  },
  {
    label: "(g) a pull answer of another number",
    kind: "change request",
    answer: GitHubTest.answer(OnePull, () => ({ number: number + 1 })),
  },
  {
    label: "(w) an issue answer that is a pull request",
    kind: "issue",
    answer: GitHubTest.answer(OneIssue, () => pullAsIssue("o/r", number)),
  },
];
