/**
 * Issue reads on GitHub: an issue row as the core's issue, the list query for a filter, the one read, and the list read as a keyset
 * loop. Not exported by the package.
 *
 * **Details**
 *
 * GitHub's issue list is sorted by update time, and an edit moves an issue to its end, so the list read is `Keyset.ts`'s loop: page 1
 * again from the newest time seen, with the numbers of that second (`Issue.Since`). Each request goes through `GitHub.call`.
 */
import * as GitHub from "@kalfa/github";
import { Effect, Option, Redacted, Schema } from "effect";

import { HostUnreadable, type ReadError } from "../Errors.ts";
import * as Issue from "../Issue.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { readError, split } from "./Client.ts";
import * as Keyset from "./Keyset.ts";
import { type IssueRow, ListIssues, ReadIssue } from "./Routes.ts";

// GitHub's `state_reason` words of a closed issue. An issue closed before GitHub kept a reason has none: completed.
const CLOSED_AS: ReadonlyMap<string, Issue.ClosedAs> = new Map([
  ["completed", "Completed"],
  ["not_planned", "NotPlanned"],
  ["duplicate", "Duplicate"],
]);

const closedAsOf = (reason: unknown): Option.Option<Issue.ClosedAs> =>
  reason === null || reason === undefined
    ? Option.some("Completed")
    : typeof reason === "string"
      ? Option.fromNullishOr(CLOSED_AS.get(reason))
      : Option.none();

const unreadable = (row: IssueRow) => new HostUnreadable({ cause: Redacted.make(row) });

/**
 * A row of the repository asked, as an issue: written in the core's encoded form and decoded by the core's Schema, so every check of
 * the core's words runs. The id is the asked path, never GitHub's spelling. A closed row with a reason this side does not know (such
 * as `reopened`), or with no close time, and a label with no name, are `HostUnreadable`.
 */
export const issue = (
  asked: RepositoryPath,
  row: IssueRow,
): Effect.Effect<Issue.Issue, HostUnreadable> => {
  const labels = row.labels.map((label) => (typeof label === "string" ? label : label.name));
  const closedAs = closedAsOf(row.state_reason);
  const closed = row.state === "closed";

  if (
    labels.includes(undefined) ||
    (closed && (Option.isNone(closedAs) || row.closed_at === null))
  ) {
    return Effect.fail(unreadable(row));
  }

  return Schema.decodeUnknownEffect(Issue.Issue)({
    _tag: closed ? "Closed" : "Open",
    id: { repository: asked, number: row.number },
    title: row.title,
    labels,
    milestone: row.milestone,
    assignees: (row.assignees ?? []).map((each) => ({ id: each.id, name: each.login })),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    ...(closed ? { closedAs: Option.getOrUndefined(closedAs), closedAt: row.closed_at } : {}),
  }).pipe(Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) })));
};

/**
 * The part of the list query a filter decides. `state` is one side when the filter names only that state, else both. Labels go only
 * when no name holds a comma, GitHub's separator, and the milestone by its number. GitHub matches labels without regard to case, so
 * this side checks every answer by exact text all the same.
 */
export const query = ({ states, labels, milestone }: Issue.Filter) => {
  const [only, ...others] = new Set(states ?? []);

  return {
    state:
      only === "Open" && others.length === 0
        ? "open"
        : only === "Closed" && others.length === 0
          ? "closed"
          : "all",
    ...(labels !== undefined && !labels.some((label) => label.includes(","))
      ? { labels: labels.join(",") }
      : {}),
    ...(milestone !== undefined ? { milestone: String(milestone) } : {}),
  } as const;
};

/**
 * Whether a row is the issue asked: no pull request, the same number, and the asked repository, letter case aside. The address ends in
 * `/repos/{owner}/{repo}` under any API root: github.com's, or a GitHub Enterprise server's `/api/v3`.
 */
const isTheIssue = (id: Issue.IssueId, row: IssueRow): Effect.Effect<boolean, HostUnreadable> => {
  if (!URL.canParse(row.repository_url)) return Effect.fail(unreadable(row));

  const path = decodeURIComponent(new URL(row.repository_url).pathname).toLowerCase();

  return Effect.succeed(
    row.pull_request === undefined &&
      row.number === id.number &&
      path.endsWith(`/repos/${id.repository.toLowerCase()}`),
  );
};

/**
 * One issue: none for GitHub's 404 or 410, for a pull request's number, and for an issue GitHub followed to another number or
 * another repository.
 */
export const one = (
  id: Issue.IssueId,
): Effect.Effect<Option.Option<Issue.Issue>, ReadError, GitHub.GitHub> =>
  GitHub.call(ReadIssue, { params: { ...split(id.repository), issue_number: id.number } }).pipe(
    Effect.asSome,
    Effect.catchReason("GitHubError", "ClientError", (reason, error) =>
      reason.status === 404 || reason.status === 410 ? Effect.succeedNone : Effect.fail(error),
    ),
    Effect.mapError(readError),
    Effect.flatMap((found) =>
      Option.match(found, {
        onNone: () => Effect.succeedNone,
        onSome: (row) =>
          Effect.flatMap(isTheIssue(id, row), (same) =>
            same ? Effect.asSome(issue(id.repository, row)) : Effect.succeedNone,
          ),
      }),
    ),
  );

/**
 * The issues of a repository the filter passes, oldest update first, at most `most` and one, by the keyset loop (`Keyset.ts`). Pull
 * requests are dropped here. An issue seen twice in one read, because it was edited while the read ran, is kept once, as last seen.
 */
export const scan = (
  repository: RepositoryPath,
  filter: Issue.Filter,
  most: number,
): Effect.Effect<ReadonlyArray<Issue.Issue>, ReadError, GitHub.GitHub> =>
  Keyset.scan(
    {
      request: (ask) =>
        GitHub.call(ListIssues, {
          params: split(repository),
          query: {
            ...query(filter),
            sort: "updated",
            direction: "asc",
            per_page: Keyset.PAGE,
            ...ask,
          },
        }).pipe(Effect.mapError(readError)),
      row: (row) => ({ at: row.updated_at, key: row.number }),
      isKey: Schema.is(Issue.IssueNumber),
      read: (row) =>
        row.pull_request === undefined ? Effect.asSome(issue(repository, row)) : Effect.succeedNone,
      stamp: (each) => ({ at: each.updatedAt, key: each.id.number }),
      keeps: (each) => filter.matches(each),
    },
    Option.fromNullishOr(filter.updatedSince),
    most,
  );
