/**
 * The only file that knows GitHub's words: the four requests, and how each answer becomes what `Snapshot.ts` saves.
 * Comment texts are read here, in memory, for their first words and the commit they name, and go no further.
 */
import * as GitHub from "@kalfa/github";
import { DateTime, Effect, Option, Schema } from "effect";

import { type JobGraph, waitedOn } from "./Jobs.ts";
import {
  type Answered,
  type Check,
  type Checked,
  type Ending,
  type Event,
  type Known,
  known,
  type Merged,
  type Open,
  Time,
  unknown,
} from "./Snapshot.ts";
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

/** One commit, and when each of its checks had its build begin and itself end. */
const CommitNode = Schema.Struct({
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
});

const COMMIT = `commit {
              statusCheckRollup {
                contexts(first: 60) {
                  totalCount
                  nodes { __typename ... on CheckRun { name completedAt checkSuite { createdAt } } }
                }
              }
            }`;

/** The commits of one pull request, the newest first page by page. */
export const CommitsOfOne = GitHub.GraphQL.query("CommitsOfOne", {
  document: `query CommitsOfOne($owner: String!, $name: String!, $number: Int!, $before: String) {
  rateLimit { cost remaining }
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      commits(last: 100, before: $before) {
        totalCount
        pageInfo { hasPreviousPage startCursor }
        nodes { ${COMMIT} }
      }
    }
  }
}`,
  variables: {
    owner: Schema.String,
    name: Schema.String,
    number: Schema.Int,
    before: Schema.NullOr(Schema.String),
  },
  result: Schema.Struct({
    rateLimit: Cost,
    repository: Schema.Struct({
      pullRequest: Schema.Struct({
        commits: Schema.Struct({
          ...Cut(CommitNode).fields,
          pageInfo: Schema.Struct({
            hasPreviousPage: Schema.Boolean,
            startCursor: Schema.NullOr(Schema.String),
          }),
        }),
      }),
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
  commits: Cut(CommitNode),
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
          nodes { ${COMMIT} }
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

/** GitHub's own words for a kind of error, such as RESOURCE_LIMITS_EXCEEDED. Nothing else it says is repeated. */
const KIND = /^[A-Z]+(?:_[A-Z]+)*$/u;

const reached = (until?: DateTime.Utc) =>
  `GitHub's rate limit is reached${until === undefined ? "" : ` until ${DateTime.formatIso(until)}`}.`;

const said = (reason: GitHub.GitHubError["reason"]): Refused => {
  const refuse = (why: string, tooLarge = false) => new Refused({ why, tooLarge });
  switch (reason._tag) {
    case "ClientError":
      return refuse(
        reason.status === 401
          ? "GitHub refused the login (401). Run `gh auth login`."
          : `GitHub refused the request (${reason.status}).`,
      );
    case "ServerError":
      return refuse(`GitHub had an error of its own (${reason.status}).`);
    case "Unavailable":
      return refuse("GitHub could not be reached.");
    case "GraphQLErrors": {
      const kinds = reason.errors.flatMap(({ type }) =>
        type !== undefined && KIND.test(type) ? [type] : [],
      );
      return kinds.includes("RATE_LIMITED")
        ? refuse(reached())
        : refuse(
            `GitHub answered with an error${kinds.length === 0 ? "" : ` (${[...new Set(kinds)].join(", ")})`}.`,
            kinds.includes("RESOURCE_LIMITS_EXCEEDED"),
          );
    }
    case "Undecodable":
      return refuse("GitHub's answer does not have the form this command knows.");
    case "LoginFailed":
      return refuse("GitHub refused the login. Run `gh auth login`.");
  }
};

/** GitHub's failure in our words. What it wrote itself is dropped here. */
const inOurWords = <A, R>(
  call: Effect.Effect<A, GitHub.GitHubError | GitHub.RateLimited, R>,
): Effect.Effect<A, Refused, R> =>
  Effect.mapError(call, (error) =>
    error._tag === "RateLimited"
      ? new Refused({ why: reached(error.until), tooLarge: false })
      : said(error.reason),
  );

/** The GraphQL points the account has left. */
export const pointsLeft: Effect.Effect<number, Refused, GitHub.GitHub> = inOurWords(
  GitHub.call(RateLimit, {}),
).pipe(Effect.map(({ resources }) => resources.graphql.remaining));

const split = (repository: string) => {
  const [owner = "", repo = ""] = repository.split("/");
  return { owner, repo };
};

/** The names of the checks that main requires. None at all fails: every open pull request would look checked. */
export const requiredChecks = Effect.fnUntraced(function* (
  repository: string,
): Effect.fn.Return<ReadonlyArray<string>, Refused, GitHub.GitHub> {
  const rules = yield* inOurWords(
    GitHub.call(BranchRules, {
      params: { ...split(repository), branch: "main" },
      query: { per_page: 100 },
    }),
  );
  const names = rules.flatMap((rule) =>
    "type" in rule ? rule.parameters.required_status_checks.map(({ context }) => context) : [],
  );
  return names.length === 0
    ? yield* new Refused({ why: "GitHub names no check that main requires.", tooLarge: false })
    : [...new Set(names)];
});

const whole = <A>({
  totalCount,
  nodes,
}: {
  readonly totalCount: number;
  readonly nodes: ReadonlyArray<A>;
}) => nodes.length >= totalCount;

const ANSWER = /^[`*]*(merge-ready|changes:\s*\d+)/u;
const AT_HEAD = /\bhead\W{1,20}([0-9a-f]{7,40})\b/iu;
const FIRST_COMMIT = /\b(?=\d*[a-f])[0-9a-f]{7,40}\b/u;

/**
 * The commit a review answer says it read: the one right after the word "head", else the first text that looks like a
 * commit. Digits alone count only after "head", since a comment's own number looks the same.
 */
const commitOf = (body: string): Option.Option<string> =>
  Option.fromNullishOr(AT_HEAD.exec(body)?.[1] ?? FIRST_COMMIT.exec(body)?.[0]);

/** The review answers among the comments. This is the only place that sees a comment's text. */
const answersOf = (comments: {
  readonly totalCount: number;
  readonly nodes: ReadonlyArray<typeof Comment.Type>;
}): Known<ReadonlyArray<Answered>> =>
  whole(comments)
    ? known(
        comments.nodes.flatMap(({ authorAssociation, body, createdAt, url }) => {
          const words = ANSWER.exec(body)?.[1];
          const member = authorAssociation === "MEMBER" || authorAssociation === "OWNER";
          return member && words !== undefined
            ? [
                {
                  _tag: "Answered" as const,
                  at: createdAt,
                  says: words === "merge-ready" ? ("merge-ready" as const) : ("changes" as const),
                  commit: commitOf(body),
                  url,
                },
              ]
            : [];
        }),
      )
    : unknown("GitHub cut the list of comments short");

const RESULTS: Readonly<Record<string, "passed" | "skipped" | "cancelled">> = {
  SUCCESS: "passed",
  NEUTRAL: "passed",
  SKIPPED: "skipped",
  CANCELLED: "cancelled",
};

type OpenNode = typeof OpenNode.Type;
type MergedNode = typeof MergedNode.Type;

const checksOf = ({ statusCheckRollup }: OpenNode): Open["checks"] => {
  if (statusCheckRollup === null) {
    return known([]);
  }
  return whole(statusCheckRollup.contexts)
    ? known(
        statusCheckRollup.contexts.nodes.map((node): Check => {
          if (node.__typename === "StatusContext") {
            const pending = node.state === "PENDING" || node.state === "EXPECTED";
            return {
              name: node.context,
              startedAt: Option.some(node.createdAt),
              ended: pending
                ? Option.none()
                : Option.some({
                    at: node.createdAt,
                    result: node.state === "SUCCESS" ? "passed" : "failed",
                  }),
            };
          }
          return {
            name: node.name,
            startedAt: Option.fromNullOr(node.startedAt),
            ended: Option.map(Option.fromNullOr(node.completedAt), (at) => ({
              at,
              result: RESULTS[node.conclusion ?? ""] ?? "failed",
            })),
          };
        }),
      )
    : unknown("GitHub cut the list of checks short");
};

const pageOf = <N, A>(
  { cost, remaining }: typeof Cost.Type,
  total: number,
  { hasNextPage, endCursor }: typeof PageInfo.Type,
  nodes: ReadonlyArray<N>,
  row: (node: N) => A,
): Page<A> => ({
  points: cost,
  left: remaining,
  total,
  next: hasNextPage ? Option.fromNullOr(endCursor) : Option.none(),
  items: nodes.map(row),
});

/** One page of the open pull requests, oldest first. */
export const openPage = Effect.fnUntraced(function* (
  repository: string,
  { first, after }: From,
): Effect.fn.Return<Page<Open>, Refused, GitHub.GitHub> {
  const { owner, repo } = split(repository);
  const answer = yield* inOurWords(
    GitHub.call(OpenPullRequests, {
      owner,
      name: repo,
      first,
      after: Option.getOrNull(after),
    }),
  );
  const { totalCount, pageInfo, nodes } = answer.repository.pullRequests;
  return pageOf(answer.rateLimit, totalCount, pageInfo, nodes, (node): Open => ({
    number: node.number,
    title: node.title,
    url: node.url,
    openedAt: node.createdAt,
    draft: node.isDraft,
    newest: node.headRefOid,
    conflict:
      node.mergeable === "UNKNOWN"
        ? unknown("GitHub has not worked it out")
        : known(node.mergeable === "CONFLICTING"),
    queuedAt: Option.map(Option.fromNullOr(node.mergeQueueEntry), ({ enqueuedAt }) => enqueuedAt),
    autoMerge: node.autoMergeRequest !== null,
    checks: checksOf(node),
    answers: answersOf(node.comments),
  }));
});

const ENDINGS: Readonly<Record<string, Ending>> = {
  merged: "merged",
  failed_checks: "failed-checks",
  merge_conflict: "conflict",
  manual: "by-hand",
};

const eventsOf = ({ comments, timelineItems }: MergedNode): Merged["events"] => {
  const answers = answersOf(comments);
  if (answers._tag === "Unknown") {
    return answers;
  }
  if (timelineItems.nodes.length < timelineItems.filteredCount) {
    return unknown("GitHub cut the list of queue events short");
  }
  return known([
    ...answers.value,
    ...timelineItems.nodes.map((node): Event =>
      node.__typename === "AddedToMergeQueueEvent"
        ? { _tag: "Queued", at: node.createdAt }
        : { _tag: "Left", at: node.createdAt, reason: ENDINGS[node.reason ?? ""] ?? "other" },
    ),
  ]);
};

type Ran = Checked["ran"];

/** When a required check of any of these commits had not finished. One that never finished ran until the merge. */
const ranOf = (
  commits: ReadonlyArray<typeof CommitNode.Type>,
  required: ReadonlyArray<string>,
  mergedAt: Time,
): Known<Ran> => {
  const lists = commits.flatMap(({ commit: { statusCheckRollup } }) =>
    statusCheckRollup === null ? [] : [statusCheckRollup.contexts],
  );
  return lists.every(whole)
    ? known(
        lists
          .flatMap(({ nodes }) => nodes)
          .flatMap((node) =>
            node.__typename === "CheckRun" && required.includes(node.name)
              ? [{ from: node.checkSuite.createdAt, to: node.completedAt ?? mergedAt }]
              : [],
          ),
      )
    : unknown("GitHub cut the list of checks short");
};

const checkedOf = (
  { commits, mergedAt }: MergedNode,
  required: ReadonlyArray<string>,
): Merged["checked"] => {
  const ran = ranOf(commits.nodes, required, mergedAt);
  return ran._tag === "Unknown"
    ? ran
    : known({
        seenFrom: whole(commits)
          ? Option.none()
          : Option.some(ran.value.reduce((least, { from }) => DateTime.min(least, from), mergedAt)),
        ran: ran.value,
      });
};

/**
 * One page of a merged pull request's commits, the newest page first: for each, when its required checks had not
 * finished.
 */
export const commitsPage = Effect.fnUntraced(function* (
  repository: string,
  { number, mergedAt }: Merged,
  required: ReadonlyArray<string>,
  before: Option.Option<string>,
): Effect.fn.Return<Page<Known<Ran>>, Refused, GitHub.GitHub> {
  const { owner, repo } = split(repository);
  const answer = yield* inOurWords(
    GitHub.call(CommitsOfOne, {
      owner,
      name: repo,
      number,
      before: Option.getOrNull(before),
    }),
  );
  const { totalCount, pageInfo, nodes } = answer.repository.pullRequest.commits;
  return {
    points: answer.rateLimit.cost,
    left: answer.rateLimit.remaining,
    total: totalCount,
    next: pageInfo.hasPreviousPage ? Option.fromNullOr(pageInfo.startCursor) : Option.none(),
    items: nodes.map((node) => ranOf([node], required, mergedAt)),
  };
});

/** The queue build of the commit that landed. */
const buildOf = ({ mergeCommit }: MergedNode, graph: Known<JobGraph>): Merged["build"] => {
  if (graph._tag === "Unknown") {
    return graph;
  }
  const suites = (mergeCommit?.checkSuites?.nodes ?? []).flatMap(({ workflowRun, checkRuns }) =>
    workflowRun !== null &&
    checkRuns !== null &&
    workflowRun.event === "merge_group" &&
    workflowRun.workflow.name === graph.value.workflow
      ? [{ workflowRun, checkRuns }]
      : [],
  );
  const suite = suites
    .toSorted((a, b) => DateTime.Order(a.workflowRun.createdAt, b.workflowRun.createdAt))
    .at(-1);
  if (suite === undefined) {
    return unknown("no queue build was found");
  }
  if (!whole(suite.checkRuns)) {
    return unknown("GitHub cut the list of jobs short");
  }
  const runs = suite.checkRuns.nodes.flatMap(({ name, startedAt, completedAt }) =>
    startedAt === null || completedAt === null ? [] : [{ name, startedAt, endedAt: completedAt }],
  );
  const after = waitedOn(
    graph.value,
    runs.map(({ name }) => name),
  );
  return after._tag === "Unknown"
    ? after
    : known({
        url: suite.workflowRun.url,
        createdAt: suite.workflowRun.createdAt,
        jobs: runs.map((run) => ({ ...run, after: after.value.get(run.name) ?? [] })),
      });
};

/** What a merged page needs besides its place: the names main requires, and the jobs of the queue build. */
interface Names {
  readonly required: ReadonlyArray<string>;
  readonly graph: Known<JobGraph>;
}

/** GitHub writes and reads whole seconds. */
const toTheSecond = (time: DateTime.Utc) => `${DateTime.formatIso(time).slice(0, 19)}Z`;

/** One page of the pull requests merged in a stretch, by when they opened. */
export const mergedPage = Effect.fnUntraced(function* (
  repository: string,
  { from, to }: Stretch,
  { required, graph }: Names,
  { first, after }: From,
): Effect.fn.Return<Page<Merged>, Refused, GitHub.GitHub> {
  // GitHub's search holds both ends, and a stretch does not hold its last.
  const until = toTheSecond(DateTime.subtract(to, { seconds: 1 }));
  const { rateLimit, search } = yield* inOurWords(
    GitHub.call(MergedPullRequests, {
      search: `repo:${repository} is:pr is:merged base:main merged:${toTheSecond(from)}..${until} sort:created-asc`,
      first,
      after: Option.getOrNull(after),
    }),
  );
  return pageOf(rateLimit, search.issueCount, search.pageInfo, search.nodes, (node): Merged => ({
    number: node.number,
    title: node.title,
    url: node.url,
    openedAt: node.createdAt,
    mergedAt: node.mergedAt,
    events: eventsOf(node),
    checked: checkedOf(node, required),
    closes: whole(node.closingIssuesReferences)
      ? known(
          node.closingIssuesReferences.nodes.map(
            ({ number, title, url, createdAt, closedAt, stateReason }) => ({
              number,
              title,
              url,
              openedAt: createdAt,
              closedAt: Option.fromNullOr(closedAt),
              completed: stateReason === "COMPLETED",
            }),
          ),
        )
      : unknown("GitHub cut the list of tickets short"),
    build: buildOf(node, graph),
  }));
});
