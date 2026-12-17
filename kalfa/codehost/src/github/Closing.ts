/**
 * Which issues each change request closes, on GitHub: the pull list on REST, then GitHub's own list of closing issues on GraphQL, read by each
 * pull's node id. Not exported by the entry point; `CodeHostGitHub.ts` puts the read behind its grant check.
 *
 * **Details**
 *
 * GitHub keeps the list only on GraphQL, as `PullRequest.closingIssuesReferences`: the issues a description names with a closing word and the
 * ones a person linked. The REST pull list is paged as the change request list is, each row read and filtered by the core's words, and stops one
 * past the limit. Past the limit it sends no GraphQL: the core fails `TooMany`. Else it asks `nodes(ids:)` 100 pull requests at a time, 25
 * references each, and a pull request with more is read on 100 at a time, until done or past the limit. Every `null` GitHub's schema allows and
 * this read does not is a decode failure, and so `HostUnreadable`; so is an answer node that is not the one asked.
 */
import * as GitHub from "@kalfa/github";
import { Effect, Redacted, Schema, Stream } from "effect";

import type * as ChangeRequest from "../ChangeRequest.ts";
import { HostUnreadable, type ReadError } from "../Errors.ts";
import * as Issue from "../Issue.ts";
import type * as Read from "../Read.ts";
import { RepositoryPath } from "../RepositoryPath.ts";
import type * as Settings from "../Settings.ts";
import { readError, split } from "./Client.ts";
import { changeRequest } from "./Pull.ts";
import { Pull } from "./Routes.ts";

// GitHub's largest page, on REST and for `first` on GraphQL. `nodes(ids:)` is sent no more ids than that either.
const PAGE = 100;

// References read with each pull request in the batch: most pull requests close a few.
const FIRST = 25;

/** The pull list again, with the one field this read needs on top of `Pull`. The same route text as `ListPulls`. */
const ListPullNodes = GitHub.route("GET /repos/{owner}/{repo}/pulls", {
  successStatus: 200,
  query: { state: Schema.Literals(["open", "closed", "all"]), per_page: Schema.Int },
  success: Schema.Array(Schema.Struct({ ...Pull.fields, node_id: Schema.String })),
});

/** One page of a pull request's closing issues. No `null` passes: not the list, not an issue. */
const References = Schema.Struct({
  pageInfo: Schema.Struct({ hasNextPage: Schema.Boolean, endCursor: Schema.NullOr(Schema.String) }),
  nodes: Schema.Array(
    Schema.Struct({
      number: Schema.Int,
      repository: Schema.Struct({ id: Schema.String, nameWithOwner: Schema.String }),
    }),
  ),
});

/** Up to 100 pull requests by node id, each with its first page of closing issues. */
export const ClosingIssues = GitHub.GraphQL.query("ClosingIssues", {
  document: `query ClosingIssues($ids: [ID!]!, $first: Int!) {
  nodes(ids: $ids) {
    __typename
    ... on PullRequest {
      id
      number
      repository { id }
      closingIssuesReferences(first: $first) {
        pageInfo { hasNextPage endCursor }
        nodes { number repository { id nameWithOwner } }
      }
    }
  }
}`,
  variables: { ids: Schema.Array(Schema.String), first: Schema.Int },
  result: Schema.Struct({
    nodes: Schema.Array(
      Schema.Struct({
        __typename: Schema.Literal("PullRequest"),
        id: Schema.String,
        number: Schema.Int,
        repository: Schema.Struct({ id: Schema.String }),
        closingIssuesReferences: References,
      }),
    ),
  }),
});

/** The next page of one pull request's closing issues. */
export const ClosingIssuesAfter = GitHub.GraphQL.query("ClosingIssuesAfter", {
  document: `query ClosingIssuesAfter($id: ID!, $after: String!, $first: Int!) {
  node(id: $id) {
    __typename
    ... on PullRequest {
      id
      closingIssuesReferences(first: $first, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes { number repository { id nameWithOwner } }
      }
    }
  }
}`,
  variables: { id: Schema.String, after: Schema.String, first: Schema.Int },
  result: Schema.Struct({
    node: Schema.Struct({
      __typename: Schema.Literal("PullRequest"),
      id: Schema.String,
      closingIssuesReferences: References,
    }),
  }),
});

type Reference = (typeof References.Type)["nodes"][number];

type PullNode = (typeof ClosingIssues.result.Type)["nodes"][number];

/** A matched pull request: the change request the filter saw, and GitHub's node id of it. */
interface Row {
  readonly changeRequest: ChangeRequest.ChangeRequest;
  readonly node: string;
}

const unreadable = (cause?: unknown) =>
  Effect.fail(new HostUnreadable(cause === undefined ? {} : { cause: Redacted.make(cause) }));

/** The matched pull requests of the repository, at most `most + 1`. */
const rows = (
  repository: RepositoryPath,
  filter: ChangeRequest.Filter,
  most: Settings.Most,
  state: "open" | "closed" | "all",
) =>
  GitHub.pages(ListPullNodes, { params: split(repository), query: { state, per_page: PAGE } }).pipe(
    Stream.mapError(readError),
    Stream.flatMap(Stream.fromIterable),
    Stream.mapEffect((pull) =>
      Effect.map(changeRequest(repository, pull), (each): Row => ({
        changeRequest: each,
        node: pull.node_id,
      })),
    ),
    Stream.filter((row) => filter.matches(row.changeRequest)),
    // One past the limit is enough: the core fails it TooMany.
    Stream.take(most + 1),
    Stream.runCollect,
  );

/** Every closing issue of one pull request: its first page, then the next ones, until done or past the limit. */
const allReferences = Effect.fnUntraced(function* (node: PullNode, most: Settings.Most) {
  const read: Array<Reference> = [...node.closingIssuesReferences.nodes];
  let { pageInfo } = node.closingIssuesReferences;

  while (pageInfo.hasNextPage && read.length <= most) {
    if (pageInfo.endCursor === null) return yield* unreadable();

    const next = yield* GitHub.call(ClosingIssuesAfter, {
      id: node.id,
      after: pageInfo.endCursor,
      first: PAGE,
    }).pipe(Effect.mapError(readError));
    if (next.node.id !== node.id) return yield* unreadable();

    read.push(...next.node.closingIssuesReferences.nodes);
    pageInfo = next.node.closingIssuesReferences.pageInfo;
  }

  return read.slice(0, most + 1);
});

/**
 * One reference as an issue id: an issue of the pull request's own repository, told by GitHub's repository id, carries the asked path, as a
 * pull's own source does; any other carries GitHub's `nameWithOwner`.
 */
const issueOf = (asked: RepositoryPath, own: string, reference: Reference) =>
  Schema.decodeUnknownEffect(Issue.IssueId)({
    repository: reference.repository.id === own ? asked : reference.repository.nameWithOwner,
    number: reference.number,
  }).pipe(Effect.mapError((cause) => new HostUnreadable({ cause: Redacted.make(cause) })));

/** One batch of at most 100 rows: each answer node is matched to its row by id, never by position. */
const batch = Effect.fnUntraced(function* (
  repository: RepositoryPath,
  rows: ReadonlyArray<Row>,
  most: Settings.Most,
) {
  const answer = yield* GitHub.call(ClosingIssues, {
    ids: rows.map((row) => row.node),
    first: FIRST,
  }).pipe(Effect.mapError(readError));
  const byId = new Map(answer.nodes.map((node) => [node.id, node]));
  if (byId.size !== answer.nodes.length || answer.nodes.length !== rows.length)
    return yield* unreadable();

  return yield* Effect.forEach(rows, (row) =>
    Effect.gen(function* () {
      const node = byId.get(row.node);
      if (node === undefined || node.number !== row.changeRequest.id.number)
        return yield* unreadable();

      const references = yield* allReferences(node, most);
      const issues = yield* Effect.forEach(references, (reference) =>
        issueOf(repository, node.repository.id, reference),
      );

      return { changeRequest: row.changeRequest, issues } satisfies Read.Closing;
    }),
  );
});

/** The read, as `Reads.closingIssues` wants it. `state` is the list's `state` query for the filter, passed in by the adapter. */
export const closingIssues = (
  repository: RepositoryPath,
  filter: ChangeRequest.Filter,
  most: Settings.Most,
  state: "open" | "closed" | "all",
): Effect.Effect<ReadonlyArray<Read.Closing>, ReadError, GitHub.GitHub> =>
  Effect.gen(function* () {
    const matched = yield* rows(repository, filter, most, state);
    if (matched.length > most)
      return matched.map((row): Read.Closing => ({ changeRequest: row.changeRequest, issues: [] }));

    const batches = Array.from({ length: Math.ceil(matched.length / PAGE) }, (_, index) =>
      matched.slice(index * PAGE, (index + 1) * PAGE),
    );

    return (yield* Effect.forEach(batches, (each) => batch(repository, each, most))).flat();
  });
