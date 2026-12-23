/**
 * The only file that knows GitHub's words: the four requests, and how each answer becomes what `Snapshot.ts` saves.
 * Comment texts are read here, in memory, for their first words and the commit they name, and go no further.
 */
import * as GitHub from "@kalfa/github";
import { Effect, type Option, Schema } from "effect";

import type { JobGraph } from "./Jobs.ts";
import { type Known, type Merged, type Open, Time } from "./Snapshot.ts";
import type { Stretch } from "./Window.ts";

/** Why a request gave nothing to save, in our own words: GitHub's texts may quote anything. */
export class Refused extends Schema.TaggedError<Refused>()("Refused", {
  why: Schema.String,
  /** GitHub said the question was too large, so a smaller page may do. */
  tooLarge: Schema.Boolean,
}) {}

/** How far one page reaches: its size, and where the page before it ended. */
export interface From {
  readonly first: number;
  readonly after: Option.Option<string>;
}

/** One page of a list. `total` is how many GitHub says the whole list has. */
export interface Page<A> {
  readonly points: number;
  readonly left: number;
  readonly total: number;
  readonly next: Option.Option<string>;
  readonly items: ReadonlyArray<A>;
}

/** The service every request here goes through, for a file that may not import the client. */
export type GitHubService = GitHub.GitHub;

/** What the account may still spend. GitHub does not count this request. */
export const RateLimit = GitHub.route("GET /rate_limit", {
  success: Schema.Struct({
    resources: Schema.Struct({ graphql: Schema.Struct({ remaining: Schema.Int }) }),
  }),
});

/** The rules that hold on main. Only the rule that names the required checks is read. */
export const BranchRules = GitHub.route("GET /repos/{owner}/{repo}/rules/branches/{branch}", {
  query: { per_page: Schema.Int },
  success: Schema.Array(
    Schema.Union([
      Schema.Struct({
        type: Schema.Literal("required_status_checks"),
        parameters: Schema.Struct({
          required_status_checks: Schema.Array(Schema.Struct({ context: Schema.String })),
        }),
      }),
      Schema.Struct({ ruleset_id: Schema.optionalKey(Schema.Int) }),
    ]),
  ),
});

const Cost = Schema.Struct({ cost: Schema.Int, remaining: Schema.Int });

/** GitHub's list with a count beside it: shorter than `totalCount` when GitHub cut it. */
const Cut = <S extends Schema.Top>(node: S) =>
  Schema.Struct({ totalCount: Schema.Int, nodes: Schema.Array(node) });

const PageInfo = Schema.Struct({
  hasNextPage: Schema.Boolean,
  endCursor: Schema.NullOr(Schema.String),
});

const Comment = Schema.Struct({
  createdAt: Time,
  url: Schema.String,
  authorAssociation: Schema.String,
  body: Schema.String,
});

const CheckRun = Schema.Struct({
  name: Schema.String,
  conclusion: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Time),
  completedAt: Schema.NullOr(Time),
});

const StatusContext = Schema.Struct({
  __typename: Schema.Literal("StatusContext"),
  context: Schema.String,
  state: Schema.String,
  createdAt: Time,
});

const OpenNode = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  createdAt: Time,
  isDraft: Schema.Boolean,
  headRefOid: Schema.String,
  mergeable: Schema.Literals(["MERGEABLE", "CONFLICTING", "UNKNOWN"]),
  mergeQueueEntry: Schema.NullOr(Schema.Struct({ enqueuedAt: Time })),
  autoMergeRequest: Schema.NullOr(Schema.Struct({ enabledAt: Schema.NullOr(Time) })),
  comments: Cut(Comment),
  statusCheckRollup: Schema.NullOr(
    Schema.Struct({
      contexts: Cut(
        Schema.Union([
          Schema.Struct({ __typename: Schema.Literal("CheckRun"), ...CheckRun.fields }),
          StatusContext,
        ]),
      ),
    }),
  ),
});

export const OpenPullRequests = GitHub.GraphQL.query("OpenPullRequests", {
  document: `query OpenPullRequests($owner: String!, $name: String!, $first: Int!, $after: String) {
  rateLimit { cost remaining }
  repository(owner: $owner, name: $name) {
    pullRequests(states: OPEN, first: $first, after: $after, orderBy: { field: CREATED_AT, direction: ASC }) {
      totalCount
      pageInfo { hasNextPage endCursor }
      nodes {
        number title url createdAt isDraft headRefOid mergeable
        mergeQueueEntry { enqueuedAt }
        autoMergeRequest { enabledAt }
        comments(first: 100) { totalCount nodes { createdAt url authorAssociation body } }
        statusCheckRollup {
          contexts(first: 100) {
            totalCount
            nodes {
              __typename
              ... on CheckRun { name conclusion startedAt completedAt }
              ... on StatusContext { context state createdAt }
            }
          }
        }
      }
    }
  }
}`,
  variables: {
    owner: Schema.String,
    name: Schema.String,
    first: Schema.Int,
    after: Schema.NullOr(Schema.String),
  },
  result: Schema.Struct({
    rateLimit: Cost,
    repository: Schema.Struct({
      pullRequests: Schema.Struct({ ...Cut(OpenNode).fields, pageInfo: PageInfo }),
    }),
  }),
});

const MergedNode = Schema.Struct({
  number: Schema.Int,
  title: Schema.String,
  url: Schema.String,
  createdAt: Time,
  mergedAt: Time,
  comments: Cut(Comment),
  timelineItems: Schema.Struct({
    filteredCount: Schema.Int,
    nodes: Schema.Array(
      Schema.Union([
        Schema.Struct({ __typename: Schema.Literal("AddedToMergeQueueEvent"), createdAt: Time }),
        Schema.Struct({
          __typename: Schema.Literal("RemovedFromMergeQueueEvent"),
          createdAt: Time,
          reason: Schema.NullOr(Schema.String),
        }),
      ]),
    ),
  }),
  closingIssuesReferences: Cut(
    Schema.Struct({
      number: Schema.Int,
      title: Schema.String,
      url: Schema.String,
      createdAt: Time,
      closedAt: Schema.NullOr(Time),
      stateReason: Schema.NullOr(Schema.String),
    }),
  ),
  commits: Cut(
    Schema.Struct({
      commit: Schema.Struct({
        statusCheckRollup: Schema.NullOr(
          Schema.Struct({
            contexts: Cut(
              Schema.Union([
                Schema.Struct({
                  __typename: Schema.Literal("CheckRun"),
                  name: Schema.String,
                  completedAt: Schema.NullOr(Time),
                  checkSuite: Schema.Struct({ createdAt: Time }),
                }),
                Schema.Struct({ __typename: Schema.Literal("StatusContext") }),
              ]),
            ),
          }),
        ),
      }),
    }),
  ),
  mergeCommit: Schema.NullOr(
    Schema.Struct({
      checkSuites: Schema.NullOr(
        Cut(
          Schema.Struct({
            workflowRun: Schema.NullOr(
              Schema.Struct({
                url: Schema.String,
                createdAt: Time,
                event: Schema.String,
                workflow: Schema.Struct({ name: Schema.String }),
              }),
            ),
            checkRuns: Schema.NullOr(Cut(CheckRun)),
          }),
        ),
      ),
    }),
  ),
});

export const MergedPullRequests = GitHub.GraphQL.query("MergedPullRequests", {
  document: `query MergedPullRequests($search: String!, $first: Int!, $after: String) {
  rateLimit { cost remaining }
  search(type: ISSUE, query: $search, first: $first, after: $after) {
    issueCount
    pageInfo { hasNextPage endCursor }
    nodes {
      ... on PullRequest {
        number title url createdAt mergedAt
        comments(first: 100) { totalCount nodes { createdAt url authorAssociation body } }
        timelineItems(first: 100, itemTypes: [ADDED_TO_MERGE_QUEUE_EVENT, REMOVED_FROM_MERGE_QUEUE_EVENT]) {
          filteredCount
          nodes {
            __typename
            ... on AddedToMergeQueueEvent { createdAt }
            ... on RemovedFromMergeQueueEvent { createdAt reason }
          }
        }
        closingIssuesReferences(first: 25) {
          totalCount
          nodes { number title url createdAt closedAt stateReason }
        }
        commits(last: 20) {
          totalCount
          nodes {
            commit {
              statusCheckRollup {
                contexts(first: 60) {
                  totalCount
                  nodes { __typename ... on CheckRun { name completedAt checkSuite { createdAt } } }
                }
              }
            }
          }
        }
        mergeCommit {
          checkSuites(first: 30) {
            totalCount
            nodes {
              workflowRun { url createdAt event workflow { name } }
              checkRuns(first: 60) { totalCount nodes { name conclusion startedAt completedAt } }
            }
          }
        }
      }
    }
  }
}`,
  variables: {
    search: Schema.String,
    first: Schema.Int,
    after: Schema.NullOr(Schema.String),
  },
  result: Schema.Struct({
    rateLimit: Cost,
    search: Schema.Struct({
      issueCount: Schema.Int,
      pageInfo: PageInfo,
      nodes: Schema.Array(MergedNode),
    }),
  }),
});

const notBuilt = Effect.die(new Error("not built"));

/** The GraphQL points the account has left. */
export const pointsLeft: Effect.Effect<number, Refused, GitHub.GitHub> = notBuilt;

/** The names of the checks that main requires. */
export const requiredChecks = (
  _repository: string,
): Effect.Effect<ReadonlyArray<string>, Refused, GitHub.GitHub> => notBuilt;

/** One page of the open pull requests, oldest first. */
export const openPage = (
  _repository: string,
  _from: From,
): Effect.Effect<Page<Open>, Refused, GitHub.GitHub> => notBuilt;

/** What a merged page needs besides its place: the names main requires, and the jobs of the queue build. */
export interface Names {
  readonly required: ReadonlyArray<string>;
  readonly graph: Known<JobGraph>;
}

/** One page of the pull requests merged in a stretch, by when they opened. */
export const mergedPage = (
  _repository: string,
  _stretch: Stretch,
  _names: Names,
  _from: From,
): Effect.Effect<Page<Merged>, Refused, GitHub.GitHub> => notBuilt;
