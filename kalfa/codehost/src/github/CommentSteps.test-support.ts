// The comment laws' pieces on GitHub over a plain fake: a fake that holds every number asked, a service that fails one route, and the client
// failures (e1) to (e10), the posts (e8), the wrong checks (g) and the issues route's answers after the pulls route's 404 (v1) to (v5), each with
// what a comment gives; and a comment run through the layer, with what it gave and sent. `GitDataWorld.test-support.ts` reads the step
// failures too, for a host commit's steps.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Layer, Result, type Schema } from "effect";

import { failureWord, withMost } from "../CodeHost.test-support.ts";
import * as CodeHost from "../CodeHost.ts";
import type * as Comment from "../Comment.ts";
import type * as Errors from "../Errors.ts";
import * as Write from "../Write.ts";
import {
  failingWithError,
  NEVER_WAIT,
  OneIssue,
  OnePull,
  PostAComment,
  pullAsIssue,
  raw,
  recorded,
  sent,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

// ---------------------------------------------------------------------------------------------------------
// A comment through the layer, and what it gave
// ---------------------------------------------------------------------------------------------------------

/** A comment through the host's comment writer, as a result. */
export const commentOn = (on: Comment.Target, text: Comment.Text) =>
  Effect.result(
    CodeHost.CommentWriter.use((writer) => writer.write(Write.Write.comment(on, text))),
  );

/** What a comment gave, as a law compares it: the word for a comment, or its failure's tag and a refusal's reason. */
export const said = (answer: Result.Result<unknown, { readonly _tag: string }>) =>
  Result.isSuccess(answer) ? "a comment" : failureWord(answer.failure);

/** A comment over this `GitHub` service, with the requests it sent. */
export const commentOver = (
  github: Layer.Layer<GitHub.GitHub>,
  on: Comment.Target,
  text: Comment.Text,
) =>
  Effect.gen(function* () {
    const answer = yield* commentOn(on, text);

    return { answer, requests: yield* sent };
  }).pipe(
    Effect.provide(CodeHostGitHub.layer(withMost(1000)).pipe(Layer.provideMerge(recorded(github)))),
  );

/** The route a comment's check reads: the pulls route for a change request, the issues route for an issue. */
export const checkRoute = (on: Comment.Target): GitHub.RouteName =>
  on._tag === "OnIssue" ? OneIssue.route : OnePull.route;

// ---------------------------------------------------------------------------------------------------------
// Comments over a plain fake, and the failures at each step
// ---------------------------------------------------------------------------------------------------------

/** A fake that holds every number asked, as the kind asked, and answers the post with this id and a link of the asked path. */
export const anyTarget = (id: number): Layer.Layer<GitHub.GitHub> =>
  GitHubTest.layer([
    GitHubTest.answer(OnePull, ({ params }) => ({ number: Number(params["pull_number"]) })),
    GitHubTest.answer(OneIssue, ({ params }) => ({ number: Number(params["issue_number"]) })),
    GitHubTest.answer(PostAComment, ({ params }) => ({ id, html_url: linkOf(params, id) }), {
      status: 201,
    }),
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

/** What a comment gives on GitHub: a comment, or the tag of a core error, and for a refusal its reason. */
type CommentOutcome =
  | "a comment"
  | "HostUnavailable"
  | `HostRefused ${Errors.HostRefused["reason"]}`
  | "HostUnreadable"
  | "WriteMayHaveApplied";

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
    (
      status: number,
      body: Record<string, string>,
      headers: Readonly<Record<string, string>> = {},
    ) =>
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
    always(
      "(e2) 429",
      replying(429, { message: `Too many ${word}` }),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    always(
      "(e2) 403, a primary rate limit",
      replying(
        403,
        { message: `API rate limit exceeded for installation ID ${word}.` },
        {
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": String(DateTime.toEpochMillis(until) / 1000),
        },
      ),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    // The client reads a limit from GitHub's headers, never its text: the primary limit's words alone are a 403 like any other.
    always(
      "(e3) ClientError 403, the primary limit's text and no header",
      replying(403, { message: `API rate limit exceeded for installation ID ${word}.` }),
      "HostRefused denied",
      "HostRefused denied",
    )(),
    always(
      "(e2) 403, a secondary rate limit",
      replying(403, { message: `You have exceeded a secondary rate limit. ${word}` }),
      "HostUnavailable",
      "HostUnavailable",
    )(),
    // A read's 404 and 410 are "not there, as far as this login can see"; a write's are the host's own no. (The check of a change request
    // reads the issues route after a 404: J2 holds that case.)
    ...(
      [
        [403, `Resource not accessible by integration ${word}`, "HostRefused denied"],
        [404, "Not Found", "HostRefused missing"],
        [410, `Gone ${word}`, "HostRefused missing"],
        [422, `Validation Failed ${word}`, "HostRefused denied"],
      ] as const
    ).map(([status, message, check]) =>
      always(
        `(e3) ClientError ${status}`,
        replying(status, { message }),
        check,
        "HostRefused denied",
      )(),
    ),
    // (e10) The login was not taken: GitHub's 401 at the check and at the post.
    always(
      "(e10) ClientError 401",
      replying(401, { message: `Bad credentials ${word}` }),
      "HostRefused login",
      "HostRefused login",
    )(),
    ...[500, 502, 503].map((status) =>
      always(
        `(e4) ServerError ${status}`,
        replying(status, {}),
        "HostUnavailable",
        "WriteMayHaveApplied",
      )(),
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
      "HostRefused login",
      "HostRefused login",
    )(),
    // (e9) A login that failed when its token was asked again, before the request went out: nothing was posted, so the
    // check and the post give the read's error, an outage under it unavailable and any other cause refused.
    ...(
      [
        ["KeyRefused", new GitHub.KeyRefused({ message: word }), "HostRefused login"],
        [
          "ClientError 401",
          new GitHub.ClientError({ status: 401, message: `Bad credentials ${word}` }),
          "HostRefused login",
        ],
        [
          "Undecodable",
          new GitHub.Undecodable({ side: "answer", message: word }),
          "HostRefused login",
        ],
        [
          "ServerError 502",
          new GitHub.ServerError({ status: 502, mayHaveApplied: true }),
          "HostUnavailable",
        ],
        [
          "Unavailable",
          new GitHub.Unavailable({ mayHaveApplied: true, cause: new Error(word) }),
          "HostUnavailable",
        ],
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

export const STEP_FAILURE_CLASSES = 25;

/** (e8): a 201 the post cannot make a `Comment` of. Each may have posted. */
export const badPosts = (
  id: number,
): ReadonlyArray<readonly [label: string, body: Record<string, Schema.Json>]> => [
  ["(e8) a 201 with no id", { html_url: `https://github.com/o/r/issues/1#issuecomment-${id}` }],
  [
    "(e8) a 201 with the id 0",
    { id: 0, html_url: `https://github.com/o/r/issues/1#issuecomment-${id}` },
  ],
  [
    "(e8) a 201 with an http link",
    { id, html_url: `http://github.com/o/r/issues/1#issuecomment-${id}` },
  ],
];

/** (g) and its kin: a 2xx at the check that is not about the target asked. Each is refused with its reason, and nothing is posted. */
export const wrongChecks = (
  number: number,
): ReadonlyArray<{
  readonly label: string;
  readonly kind: "issue" | "change request";
  readonly answer: GitHubTest.Answer;
  readonly refused: CommentOutcome;
}> => [
  {
    label: "(g) an issue answer of another number, a transfer",
    kind: "issue",
    answer: GitHubTest.answer(OneIssue, () => ({ number: number + 1 })),
    refused: "HostRefused moved",
  },
  {
    label: "(g) a pull answer of another number",
    kind: "change request",
    answer: GitHubTest.answer(OnePull, () => ({ number: number + 1 })),
    refused: "HostRefused moved",
  },
  {
    label: "(w) an issue answer that is a pull request",
    kind: "issue",
    answer: GitHubTest.answer(OneIssue, () => pullAsIssue("o/r", number)),
    refused: "HostRefused kind",
  },
];

/**
 * (v1) to (v5): what the issues route answers when the check of a change request read it after the pulls route's 404, and what the comment
 * gives. Nothing is posted after any of them.
 */
export const fallbacks = (
  number: number,
): ReadonlyArray<{
  readonly label: string;
  readonly answer: GitHubTest.Answer;
  readonly gives: CommentOutcome;
}> => [
  {
    label: "(v1) an issue of the same number",
    answer: GitHubTest.answer(OneIssue, () => ({ number, title: "an issue" })),
    gives: "HostRefused kind",
  },
  {
    label: "(v2) a 404",
    answer: raw(OneIssue.route, 404, '{"message":"Not Found"}'),
    gives: "HostRefused missing",
  },
  {
    label: "(v3) a pull request of the same number",
    answer: GitHubTest.answer(OneIssue, () => pullAsIssue("o/r", number)),
    gives: "HostRefused missing",
  },
  { label: "(v4) a 503", answer: raw(OneIssue.route, 503, ""), gives: "HostUnavailable" },
  {
    label: "(v5) an issue of another number",
    answer: GitHubTest.answer(OneIssue, () => ({ number: number + 1 })),
    gives: "HostRefused missing",
  },
];
