/**
 * Issue comment reads on GitHub: a comment row as the core's comment, and the two reads, the repository's and one issue's. Not exported
 * by the package.
 *
 * **Details**
 *
 * Both of GitHub's lists hold pull request conversation comments too. A row says which by its `html_url`: `/pull/{n}` is dropped here,
 * `/issues/{n}` is a comment on that issue. The repository's list is sorted by update time, so it is read by `Keyset.ts`'s loop. One
 * issue's list takes no sort and is in id order, filtered by `since`: an edit moves no comment past another, but one edited past
 * `since` mid-read joins the list and shifts every later comment down a place, so a page edge can give one twice. Its pages are read
 * whole, kept one per id, and sorted here.
 */
import * as GitHub from "@kalfa/github";
import { DateTime, Effect, Option, Redacted, Schema, Stream } from "effect";

import * as Comment from "../Comment.ts";
import { HostUnreadable, type ReadError } from "../Errors.ts";
import type * as Issue from "../Issue.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { readError, split } from "./Client.ts";
import * as Keyset from "./Keyset.ts";
import { authorOf } from "./Pull.ts";
import { type CommentRow, ListIssueComments, ListRepoComments } from "./Routes.ts";

const unreadable = (cause: unknown) => new HostUnreadable({ cause: Redacted.make(cause) });

// The kind and number a comment's page names: `/issues/{n}` or `/pull/{n}` at the end of its path.
const PAGE = /\/(issues|pull)\/(\d+)$/u;

// The number at the end of `issue_url`, the API's address of the issue or pull request.
const NUMBER = /\/issues\/(\d+)$/u;

const pathOf = (url: string): Option.Option<string> =>
  URL.canParse(url) ? Option.some(new URL(url).pathname) : Option.none();

/**
 * A row of the repository asked, as a comment on an issue, or none for a pull request's: written in the core's encoded form and decoded
 * by the core's Schema, so every check of the core's words runs. The id is the asked path, never GitHub's spelling. A row whose two
 * addresses name no kind or two numbers, with no text, or with a blank one, is `HostUnreadable`.
 */
export const comment = (
  asked: RepositoryPath,
  row: CommentRow,
): Effect.Effect<Option.Option<Comment.Comment>, HostUnreadable> => {
  const page = Option.flatMap(pathOf(row.html_url), (path) =>
    Option.fromNullishOr(PAGE.exec(path)),
  );
  const issue = Option.flatMap(pathOf(row.issue_url), (path) =>
    Option.fromNullishOr(NUMBER.exec(path)),
  );

  if (Option.isNone(page) || Option.isNone(issue) || page.value[2] !== issue.value[1]) {
    return Effect.fail(unreadable(row));
  }

  if (page.value[1] === "pull") {
    return Effect.succeedNone;
  }

  if (row.body === undefined) {
    return Effect.fail(unreadable(row));
  }

  return Schema.decodeUnknownEffect(Comment.Comment)({
    id: row.id,
    on: { _tag: "OnIssue", id: { repository: asked, number: Number(page.value[2]) } },
    link: row.html_url,
    author: authorOf(row.user),
    text: row.body,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }).pipe(Effect.asSome, Effect.mapError(unreadable));
};

// One second early: GitHub's description says "after", and the rest of that second is still to be read.
const sinceOf = (since: Comment.Since): string =>
  DateTime.formatIso(DateTime.subtract(since.at, { seconds: 1 }));

/**
 * The comments on a repository's issues the filter passes, oldest update first, at most `most` and one, by the keyset loop. Every row
 * moves the loop on, a pull request's too, so a GitHub page of only pull request comments is never read as the end.
 */
export const repository = (
  asked: RepositoryPath,
  filter: Comment.Filter,
  most: number,
): Effect.Effect<ReadonlyArray<Comment.Comment>, ReadError, GitHub.GitHub> =>
  Keyset.scan(
    {
      request: (ask) =>
        GitHub.call(ListRepoComments, {
          params: split(asked),
          query: { sort: "updated", direction: "asc", per_page: Keyset.PAGE, ...ask },
        }).pipe(Effect.mapError(readError)),
      row: (row) => ({ at: row.updated_at, key: row.id }),
      isKey: Schema.is(Comment.CommentId),
      read: (row) => comment(asked, row),
      stamp: (each) => ({ at: each.updatedAt, key: each.id }),
      keeps: (each) => filter.matches(each),
    },
    Option.some(filter.updatedSince),
    most,
  );

/** One comment per id, the newest form when a comment came twice, the later one seen when two forms share a time. */
const onePerId = (comments: ReadonlyArray<Comment.Comment>): Iterable<Comment.Comment> => {
  const kept = new Map<number, Comment.Comment>();
  for (const each of comments) {
    const held = kept.get(each.id);
    if (held === undefined || !DateTime.isGreaterThan(held.updatedAt, each.updatedAt))
      kept.set(each.id, each);
  }
  return kept.values();
};

/**
 * One issue's comments the filter passes, oldest update first, at most `most` and one. Every page since a second before the start is
 * read, in GitHub's id order. A comment edited past `since` while the read runs joins that order and shifts the rest down a place, so
 * the comment at a page edge can come twice: one per id is kept, the newest form. GitHub's 404 or 410 is no such issue: no comments. A
 * pull request's number gives only pull request comments, all dropped.
 */
export const issue = (
  asked: RepositoryPath,
  number: Issue.IssueNumber,
  filter: Comment.Filter,
  most: number,
): Effect.Effect<ReadonlyArray<Comment.Comment>, ReadError, GitHub.GitHub> =>
  GitHub.pages(ListIssueComments, {
    params: { ...split(asked), issue_number: number },
    query: { per_page: Keyset.PAGE, since: sinceOf(filter.updatedSince) },
  }).pipe(
    Stream.flatMap(Stream.fromIterable),
    Stream.runCollect,
    Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
      reason.status === 404 || reason.status === 410 ? Effect.succeed([]) : Effect.fail(error),
    ),
    Effect.mapError(readError),
    Effect.flatMap((rows) => Effect.forEach(rows, (row) => comment(asked, row))),
    Effect.map((read) =>
      [
        ...onePerId(
          read.flatMap((each) =>
            Option.isSome(each) && filter.matches(each.value) ? [each.value] : [],
          ),
        ),
      ]
        .toSorted((a, b) => DateTime.Order(a.updatedAt, b.updatedAt) || a.id - b.id)
        .slice(0, most + 1),
    ),
  );
