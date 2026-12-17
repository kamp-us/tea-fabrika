// A fake GitHub of comments, the subject the shared issue comment laws run on: it answers the repository's comment list and one issue's
// comment list from a cell of held comments, in GitHub's own JSON. It holds the GitHub-only classes of the plan's Generators section: a
// run of more than 100 pull request comments in one second before every other comment, so a GitHub page holds no issue comment (i);
// `since` as strict "after" or as "at or after" (j); the comments of one second in a new order on each request, reversed each time (k);
// and an edit applied between two requests of one read (l).
//
// The route texts are GitHub's own, written here and not imported from the adapter, so an adapter that sends another route dies with
// "no fake answer covers".
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, DateTime, Effect, Layer, Match, Option } from "effect";

import * as Author from "../Author.ts";
import type * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { commentText, onChangeRequest } from "../Comment.test-support.ts";
import type * as Comment from "../Comment.ts";
import type * as Errors from "../Errors.ts";
import { commentOf, type IssueCommentHeld, secondsOf } from "../IssueComment.test-support.ts";
import { asked, POLL, raw } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

export const REPO_LIST = "GET /repos/{owner}/{repo}/issues/comments";
export const ISSUE_LIST = "GET /repos/{owner}/{repo}/issues/{issue_number}/comments";

/** How the fake reads `since`: GitHub's description says "after"; it may be "at or after". */
export type SinceMode = "after" | "atOrAfter";

/** What the fake holds now. */
interface Held {
  comments: ReadonlyArray<Comment.Comment>;
  /** The numbers each repository holds as an issue and as a pull request: one issue's list of any other number is a 404. */
  readonly numbers: ReadonlyMap<string, ReadonlySet<number>>;
  failing: Option.Option<Errors.ReadError>;
  readonly since: SinceMode;
  /** How many list requests it has answered. */
  requests: number;
  /** Edits it applies right after answering the request of that count (l). */
  readonly edits: Array<{ readonly after: number; readonly comment: Comment.Comment }>;
}

/** The fake's cell. */
export class Hosted extends Context.Service<Hosted, Held>()(
  "@kalfa/codehost/github/test/IssueComments",
) {}

const iso = (at: DateTime.Utc): string => DateTime.formatIso(at).replace(".000Z", "Z");

/** GitHub's ghost account, as some rows name a deleted account. */
const GHOST = { id: 10137, login: "ghost", type: "User" };

/** GitHub's JSON of a comment. The ghost takes turns by the id: `user: null`, or GitHub's `ghost` account. */
export const commentRow = (comment: Comment.Comment): Record<string, unknown> => ({
  id: comment.id,
  node_id: `IC_${comment.id}`,
  url: `https://api.github.com/repos/${comment.on.id.repository}/issues/comments/${comment.id}`,
  html_url: comment.link,
  issue_url: `https://api.github.com/repos/${comment.on.id.repository}/issues/${comment.on.id.number}`,
  body: comment.text,
  user: Author.Author.match(comment.author, {
    Account: ({ account }) => ({ id: account.id, login: account.name, type: "User" }),
    Ghost: () => (comment.id % 2 === 0 ? null : GHOST),
  }),
  created_at: iso(comment.createdAt),
  updated_at: iso(comment.updatedAt),
  author_association: "NONE",
});

/** `count` pull request comments on this change request, all in one second (i). */
export const pullComments = (
  repository: Comment.OnChangeRequest["id"]["repository"],
  number: number,
  firstId: number,
  count: number,
  at: number,
): ReadonlyArray<Comment.Comment> =>
  Array.from({ length: count }, (_, index) =>
    commentOf({
      id: firstId + index,
      on: onChangeRequest(repository, number),
      author: Author.ghost,
      text: commentText("a pull request comment"),
      created: at,
      at,
    }),
  );

const text = (value: GitHub.QueryValue | undefined): string | undefined =>
  value === undefined ? undefined : String(value);

const sinceFilter = (held: Held, request: GitHub.Request) => {
  const since = text(request.query["since"]);
  const at = since === undefined ? undefined : secondsOf(DateTime.makeUnsafe(since));

  return (comment: Comment.Comment) =>
    at === undefined ||
    (held.since === "after"
      ? secondsOf(comment.updatedAt) > at
      : secondsOf(comment.updatedAt) >= at);
};

/**
 * Each comment's row as GitHub's JSON text, written once. A comment is a value never changed in place: an edit makes a new comment
 * (`changed`), so the text written for a value is the text every request gives for it.
 */
const written = new WeakMap<Comment.Comment, string>();

const rowText = (comment: Comment.Comment): string => {
  const found = written.get(comment);
  if (found !== undefined) return found;
  const row = JSON.stringify(commentRow(comment));
  written.set(comment, row);
  return row;
};

/** A page of `rows`, with GitHub's `link` header to the next one when there is one. */
const paged = (
  route: GitHub.RouteName,
  request: GitHub.Request,
  rows: ReadonlyArray<Comment.Comment>,
) => {
  const perPage = Number(text(request.query["per_page"]) ?? 30);
  const page = Number(text(request.query["page"]) ?? 1);
  // The page text, byte for byte what `JSON.stringify` of the rows would write.
  const body = `[${rows
    .slice((page - 1) * perPage, page * perPage)
    .map(rowText)
    .join(",")}]`;
  const next = new URLSearchParams({
    ...Object.fromEntries(
      Object.entries(request.query).map(([key, value]) => [key, String(value)]),
    ),
    page: String(page + 1),
  });
  const headers: Record<string, string> =
    page * perPage < rows.length
      ? { link: `<https://api.github.com${request.path}?${next}>; rel="next"` }
      : {};

  return raw(route, 200, body, headers);
};

/** The repository's list: sorted by update, oldest first, the ties of one second in this request's order. */
const repoListed = (held: Held, request: GitHub.Request): GitHubTest.Answer => {
  const reversed = held.requests % 2 === 1;
  const ascending = text(request.query["direction"]) === "asc";
  const byUpdate = text(request.query["sort"]) === "updated";
  const rows = held.comments
    .filter((each) => each.on.id.repository === asked(request))
    .filter(sinceFilter(held, request))
    .toSorted((a, b) => {
      const key = byUpdate
        ? DateTime.toEpochMillis(a.updatedAt) - DateTime.toEpochMillis(b.updatedAt)
        : DateTime.toEpochMillis(a.createdAt) - DateTime.toEpochMillis(b.createdAt);
      return (ascending ? key : -key) || (reversed ? b.id - a.id : a.id - b.id);
    });

  return paged(REPO_LIST, request, rows);
};

/** One issue's list, or one pull request's: in id order; a 404 for a number the repository holds as neither. */
const issueListed = (held: Held, request: GitHub.Request): GitHubTest.Answer => {
  const repository = asked(request);
  const number = Number(request.params["issue_number"]);
  if (!(held.numbers.get(repository)?.has(number) ?? false)) {
    return raw(ISSUE_LIST, 404, JSON.stringify({ message: "Not Found" }));
  }
  const rows = held.comments
    .filter((each) => each.on.id.repository === repository && each.on.id.number === number)
    .filter(sinceFilter(held, request))
    .toSorted((a, b) => a.id - b.id);

  return paged(ISSUE_LIST, request, rows);
};

/** The reply GitHub gives for a read the subject was made to fail with this error. */
const fault = (route: GitHub.RouteName, failure: Errors.ReadError): GitHubTest.Answer =>
  Match.valueTags(failure, {
    HostUnavailable: () => raw(route, 503, ""),
    HostRefused: () =>
      raw(route, 403, JSON.stringify({ message: "Resource not accessible by integration" })),
    HostUnreadable: () => raw(route, 200, "{ not json"),
    TooMany: () => ({
      route,
      reply: () => {
        throw new Error("a comment read is never TooMany, so the shared suite never sets it");
      },
    }),
  });

/** The held comments with one changed: an edit replaces the comment of its id, a new one is added. */
const changed = (held: Held, comment: Comment.Comment): void => {
  held.comments = held.comments.some((each) => each.id === comment.id)
    ? held.comments.map((each) => (each.id === comment.id ? comment : each))
    : [...held.comments, comment];
};

/** The answer to one request, and the edits due after it. */
const answer = (held: Held, request: GitHub.Request): GitHubTest.Answer => {
  if (Option.isSome(held.failing)) return fault(request.route, held.failing.value);

  const reply =
    request.route === REPO_LIST ? repoListed(held, request) : issueListed(held, request);
  held.requests += 1;
  for (const edit of held.edits.filter((each) => each.after === held.requests))
    changed(held, edit.comment);

  return reply;
};

/** A `GitHub` service that answers each request from the cell. */
export const fromCell: Layer.Layer<GitHub.GitHub, never, Hosted> = Layer.effect(
  GitHub.GitHub,
  Hosted.use((held) =>
    Effect.succeed(
      GitHub.GitHub.of({
        send: (request) =>
          Effect.suspend(() => {
            const reply = answer(held, request);
            return GitHub.GitHub.use((fake) => fake.send(request)).pipe(
              Effect.provide(GitHubTest.layer([reply])),
            );
          }),
        poll: POLL,
      }),
    ),
  ),
);

/** The numbers each repository holds, as an issue or a pull request. */
const numbersOf = (held: IssueCommentHeld): ReadonlyMap<string, ReadonlySet<number>> => {
  const numbers = new Map<string, Set<number>>();
  for (const { id } of [...held.issues, ...held.changeRequests]) {
    numbers.set(id.repository, (numbers.get(id.repository) ?? new Set()).add(id.number));
  }
  return numbers;
};

/** A cell holding these issues, change requests and comments, with `since` read this way. */
export const cell = (held: IssueCommentHeld, since: SinceMode): Layer.Layer<Hosted> =>
  Layer.effect(
    Hosted,
    Effect.sync(() => ({
      comments: held.comments,
      numbers: numbersOf(held),
      failing: Option.none(),
      since,
      requests: 0,
      edits: [],
    })),
  );

/** The held world with a run of 101 pull request comments a second before every other comment (i), on its first change request. */
const withPullRun = (held: IssueCommentHeld): IssueCommentHeld => {
  const [pull] = held.changeRequests;
  if (pull === undefined || held.comments.length === 0) return held;
  const first = Math.min(...held.comments.map((each) => secondsOf(each.updatedAt)));
  const top = Math.max(...held.comments.map((each) => each.id));

  return {
    ...held,
    comments: [
      ...held.comments,
      ...pullComments(pull.id.repository, pull.id.number, top + 1000, 101, first - 1),
    ],
  };
};

/** The layer under test over a fake holding `held`. */
export const over = (
  held: IssueCommentHeld,
  since: SinceMode,
  settings: Parameters<typeof CodeHostGitHub.layer>[0],
) =>
  CodeHostGitHub.layer(settings).pipe(
    Layer.provide(fromCell),
    Layer.provideMerge(cell(held, since)),
  );

/** The shared suite's subject: the layer under test over the fake, with a run of 101 pull request comments before every other one. */
export const issueCommentSubject = (
  since: SinceMode,
): CodeHostTest.IssueCommentSubject<Hosted> => ({
  host: (held, settings) => over(withPullRun(held), since, settings),
  change: (comment) => Hosted.use((held) => Effect.sync(() => changed(held, comment))),
  fail: (error) =>
    Hosted.use((held) =>
      Effect.sync(() => {
        held.failing = error;
      }),
    ),
});
