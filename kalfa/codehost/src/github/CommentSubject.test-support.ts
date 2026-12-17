// The comment suite's subject on GitHub: a fake GitHub over a cell of change requests, issues and comments, and the layer under test over
// it. A trouble set on it makes GitHub fail as that trouble says, so the shared suite's W laws reach every failure a host gives.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, Effect, Layer, Match, Option, Ref, Schema } from "effect";

import { withMost } from "../CodeHost.test-support.ts";
import type * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { onChangeRequest, onIssue } from "../Comment.test-support.ts";
import * as Comment from "../Comment.ts";
import {
  asked,
  NEVER_WAIT,
  OneIssue,
  OnePull,
  onePull,
  POLL,
  PostAComment,
  pullAsIssue,
  raw,
  toPull,
} from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

const Posted = Schema.Struct({ body: Schema.String });

/** GitHub's own ids of comments start far past 2^32, as they do today. */
const FIRST_COMMENT = 7_300_000_000;

// ---------------------------------------------------------------------------------------------------------
// The comment subject
// ---------------------------------------------------------------------------------------------------------

interface Commented {
  readonly seed: CodeHostTest.CommentSeed;
  readonly comments: ReadonlyArray<CodeHostTest.HeldComment>;
  readonly trouble: Option.Option<CodeHostTest.Trouble>;
}

/** The cell the comment subject's fake GitHub answers from and posts into. */
class Commenting extends Context.Service<Commenting, Ref.Ref<Commented>>()(
  "@kalfa/codehost/github/test/Commenting",
) {}

/** The answer GitHub gives one request, from what the cell holds now, and the cell after it: only a post that lands changes it. */
type Response = readonly [ReadonlyArray<GitHubTest.Answer>, Commented];

const respond = (now: Commented, request: GitHub.Request): Response => {
  const repository = asked(request);
  const number = Number(request.params["pull_number"] ?? request.params["issue_number"]);
  const pull = now.seed.changeRequests.find(
    (each) => each.id.repository === repository && each.id.number === number,
  );
  const issue = now.seed.issues.find(
    (each) => each.repository === repository && each.number === number,
  );
  const notFound = (op: GitHub.AnyRoute) => [
    GitHubTest.refuse(op, { status: 404, message: "Not Found" }),
  ];
  // The target check under a `HostUnreadable` trouble: a 200 whose body is no JSON, so the post is never sent.
  const unreadable = Option.isSome(now.trouble) && now.trouble.value._tag === "HostUnreadable";

  switch (request.route) {
    case OnePull.route:
      return [
        unreadable
          ? [raw(OnePull.route, 200, "{ not json")]
          : pull === undefined
            ? notFound(OnePull)
            : [onePull(toPull(pull))],
        now,
      ];
    case OneIssue.route:
      return [
        unreadable
          ? [raw(OneIssue.route, 200, "{ not json")]
          : pull !== undefined
            ? [GitHubTest.answer(OneIssue, () => pullAsIssue(repository, number))]
            : issue !== undefined
              ? [GitHubTest.answer(OneIssue, () => ({ number, title: "an issue" }))]
              : notFound(OneIssue),
        now,
      ];
    case PostAComment.route: {
      // GitHub's one number list: the number is a pull request's or an issue's, and the comment lands on that one.
      const on: Option.Option<Comment.Target> =
        pull !== undefined
          ? Option.some(onChangeRequest(pull.id.repository, number))
          : issue !== undefined
            ? Option.some(onIssue(issue.repository, number))
            : Option.none();

      if (Option.isNone(on)) {
        return [notFound(PostAComment), now];
      }

      const serial = FIRST_COMMENT + now.comments.length + 1;
      const id = Schema.decodeUnknownSync(Comment.CommentId)(serial);
      const text = Schema.decodeUnknownSync(Posted)(request.body).body;
      const held: Commented = { ...now, comments: [...now.comments, { id, on: on.value, text }] };
      const kind = pull === undefined ? "issues" : "pull";
      const posted = () => ({
        id: serial,
        html_url: `https://github.com/${repository}/${kind}/${number}#issuecomment-${id}`,
        body: text,
      });

      return Option.match(now.trouble, {
        onNone: (): Response => [[GitHubTest.answer(PostAComment, posted, { status: 201 })], held],
        onSome: (trouble) =>
          Match.valueTags(trouble, {
            HostUnavailable: (): Response => [
              [raw(PostAComment.route, 429, JSON.stringify({ message: "Too many requests" }))],
              now,
            ],
            HostRefused: (): Response => [
              [
                GitHubTest.refuse(PostAComment, {
                  status: 403,
                  message: "Resource not accessible by integration",
                }),
              ],
              now,
            ],
            // The target check answered what cannot be read, so the post is never sent; an arm only so every trouble has one.
            HostUnreadable: (): Response => [
              [GitHubTest.answer(PostAComment, posted, { status: 201 })],
              held,
            ],
            // GitHub answers 502 though the comment may be up: it is, exactly when the trouble says it applies.
            Unclear: ({ applies }): Response => [
              [raw(PostAComment.route, 502, "")],
              applies ? held : now,
            ],
          }),
      });
    }
    default:
      return [[], now];
  }
};

/** A `GitHub` service that answers each request from the comment cell, through `GitHubTest.layer`. */
const fromComments: Layer.Layer<GitHub.GitHub, never, Commenting> = Layer.effect(
  GitHub.GitHub,
  Commenting.use((cell) =>
    Effect.succeed(
      GitHub.GitHub.of({
        send: (request) =>
          Effect.flatMap(
            Ref.modify(cell, (now) => respond(now, request)),
            (answers) =>
              GitHub.GitHub.use((fake) => fake.send(request)).pipe(
                Effect.provide(GitHubTest.layer(answers, NEVER_WAIT)),
              ),
          ),
        poll: POLL,
      }),
    ),
  ),
);

/** The comment suite's subject: the layer under test over a fake GitHub that holds these change requests and issues. */
export const commentSubject: CodeHostTest.CommentSubject<Commenting> = {
  host: (seed) =>
    CodeHostGitHub.layer(withMost(1000)).pipe(
      Layer.provide(fromComments),
      Layer.provideMerge(
        Layer.effect(
          Commenting,
          Ref.make<Commented>({ seed, comments: [], trouble: Option.none() }),
        ),
      ),
    ),
  comments: Commenting.use((cell) => Effect.map(Ref.get(cell), (now) => now.comments)),
  trouble: (trouble) => Commenting.use((cell) => Ref.update(cell, (now) => ({ ...now, trouble }))),
};
