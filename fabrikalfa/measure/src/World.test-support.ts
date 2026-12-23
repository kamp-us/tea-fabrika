// A made-up repository that answers as GitHub does: raw JSON for the four requests, and beside it the rows a whole read
// should save. Every text a stranger could write holds `MARK`, and so does everything GitHub sends that is not asked for.
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Array as Arr, DateTime, Effect, Layer, Predicate, Schema } from "effect";

import {
  BranchRules,
  CommitsOfOne,
  MergedPullRequests,
  OpenPullRequests,
  RateLimit,
} from "./GitHub.ts";
import type { JobGraph } from "./Jobs.ts";
import { known, type Known, Merged, Open } from "./Snapshot.ts";

export const MARK = "MARKED-TEXT-OF-A-STRANGER";
const REPOSITORY = "o/r";
const HEAD = "7e09be50737d0fe59fdb901b97d02594fc46af0c";

const seconds = (minimum: number, maximum: number) =>
  Schema.Int.check(Schema.isBetween({ minimum, maximum }));

/** One drawn merge: how long after the one before it, and what happened on the way. */
export const Merge = Schema.Struct({
  gap: Schema.Union([seconds(0, 900), seconds(0, 20_000)]),
  open: seconds(1000, 50_000),
  /** Seconds until GitHub's search knows of it. Under the hour a read looks back. */
  lag: Schema.Union([Schema.Literal(0), seconds(0, 3500)]),
  answer: Schema.Literals(["merge-ready", "changes", "none"]),
  reason: Schema.Literals(["failed_checks", "merge_conflict", "manual", "roll_back"]),
  ticket: Schema.Boolean,
  /** A list of merged pull requests gives each one's newest 20 commits, a page of one pull request 100. */
  commits: Schema.Literals([2, 30, 130]),
});
type Merge = typeof Merge.Type;

export const graph: Known<JobGraph> = known({
  workflow: "check",
  jobs: [
    { id: "plan", needs: [], shownAs: (name) => name === "plan" },
    { id: "tests", needs: ["plan"], shownAs: (name) => name.startsWith("tests ") },
  ],
});

const iso = (time: number) => `${new Date(time).toISOString().slice(0, 19)}Z`;

const comment = (time: number, body: string, number: number) => ({
  createdAt: iso(time),
  url: `https://github.com/o/r/pull/${number}#issuecomment-${time}`,
  authorAssociation: "MEMBER",
  author: { login: MARK },
  body,
});

const said = {
  "merge-ready": "`merge-ready; findings: 0`",
  changes: "**changes: 2; findings: 4**",
};

interface Row {
  readonly number: number;
  readonly mergedAt: number;
  readonly seenAt: number;
  readonly commits: ReadonlyArray<Schema.JsonObject>;
  /** As GitHub sends it. */
  readonly raw: Schema.JsonObject;
  /** As the file holds it. */
  readonly saved: Schema.Json;
}

const rowOf = (merge: Merge, number: number, mergedAt: number): Row => {
  const opened = mergedAt - merge.open * 1000;
  const [first, second, third, fourth] = [100, 300, 500, 700].map((each) => opened + each * 1000);
  if (first === undefined || second === undefined || third === undefined || fourth === undefined) {
    throw new Error("four times");
  }
  const url = `https://github.com/o/r/pull/${number}`;
  const run = `https://github.com/o/r/actions/runs/${number}`;
  const reason = {
    failed_checks: "failed-checks",
    merge_conflict: "conflict",
    manual: "by-hand",
    roll_back: "other",
  }[merge.reason];
  const answered = merge.answer === "none" ? undefined : merge.answer;

  const ranFor = (from: number, to: number) => ({
    commit: {
      statusCheckRollup: {
        contexts: {
          totalCount: 3,
          nodes: [
            {
              __typename: "CheckRun",
              name: "ci-required",
              completedAt: iso(to),
              checkSuite: { createdAt: iso(from) },
            },
            {
              __typename: "CheckRun",
              name: "tests 1",
              completedAt: iso(mergedAt),
              checkSuite: { createdAt: iso(from) },
            },
            { __typename: "StatusContext" },
          ],
        },
      },
    },
  });
  // The oldest commit and the newest were built, those between them never.
  const commits = [
    ranFor(opened, second),
    ...Arr.makeBy(merge.commits, () => ({ commit: { statusCheckRollup: null } })).slice(2),
    ranFor(third, fourth),
  ];
  // It is asked for its older commits only when it was reviewed before the first build that is known.
  const reachesBack = merge.commits === 2 || answered === "merge-ready";

  return {
    number,
    mergedAt,
    commits,
    seenAt: mergedAt + merge.lag * 1000,
    raw: {
      number,
      title: `Change ${number}`,
      url,
      createdAt: iso(opened),
      mergedAt: iso(mergedAt),
      body: MARK,
      author: { login: MARK },
      comments: {
        totalCount: answered === undefined ? 1 : 3,
        nodes: [
          comment(opened + 1000, `${MARK} merge-ready is what I hope for`, number),
          ...(answered === undefined
            ? []
            : [
                comment(first, `${said[answered]}\n\nReviewed head \`${HEAD}\`. ${MARK}`, number),
                {
                  ...comment(first + 1000, `merge-ready; findings: 0 ${MARK}`, number),
                  authorAssociation: "NONE",
                },
              ]),
        ],
      },
      timelineItems: {
        filteredCount: 4,
        nodes: [
          { __typename: "AddedToMergeQueueEvent", createdAt: iso(second) },
          {
            __typename: "RemovedFromMergeQueueEvent",
            createdAt: iso(third),
            reason: merge.reason,
            actor: { login: MARK },
          },
          { __typename: "AddedToMergeQueueEvent", createdAt: iso(fourth) },
          { __typename: "RemovedFromMergeQueueEvent", createdAt: iso(mergedAt), reason: "merged" },
        ],
      },
      closingIssuesReferences: {
        totalCount: merge.ticket ? 1 : 0,
        nodes: merge.ticket
          ? [
              {
                number: 100_000 + number,
                title: `Ticket ${number}`,
                url: `https://github.com/o/r/issues/${number}`,
                body: MARK,
                createdAt: iso(opened - 5000),
                closedAt: iso(mergedAt + 2000),
                stateReason: "COMPLETED",
              },
            ]
          : [],
      },
      commits: { totalCount: merge.commits, nodes: commits.slice(-20) },
      mergeCommit: {
        checkSuites: {
          totalCount: 2,
          nodes: [
            { workflowRun: null, checkRuns: { totalCount: 0, nodes: [] } },
            {
              workflowRun: {
                url: run,
                createdAt: iso(fourth),
                event: "merge_group",
                workflow: { name: "check" },
              },
              checkRuns: {
                totalCount: 2,
                nodes: [
                  {
                    name: "plan",
                    conclusion: "SUCCESS",
                    startedAt: iso(fourth + 10_000),
                    completedAt: iso(fourth + 20_000),
                  },
                  {
                    name: "tests 1",
                    conclusion: "SUCCESS",
                    startedAt: iso(fourth + 50_000),
                    completedAt: iso(fourth + 90_000),
                  },
                ],
              },
            },
          ],
        },
      },
    },
    saved: {
      number,
      title: `Change ${number}`,
      url,
      openedAt: iso(opened),
      mergedAt: iso(mergedAt),
      answers: {
        _tag: "Known",
        value:
          answered === undefined
            ? []
            : [
                {
                  _tag: "Answered",
                  at: iso(first),
                  says: answered,
                  commit: HEAD,
                  url: `${url}#issuecomment-${first}`,
                },
              ],
      },
      queue: {
        _tag: "Known",
        value: [
          { _tag: "Queued", at: iso(second) },
          { _tag: "Left", at: iso(third), reason },
          { _tag: "Queued", at: iso(fourth) },
          { _tag: "Left", at: iso(mergedAt), reason: "merged" },
        ],
      },
      checked: {
        _tag: "Known",
        value: reachesBack
          ? {
              seenFrom: null,
              ran: [
                { from: iso(opened), to: iso(second) },
                { from: iso(third), to: iso(fourth) },
              ],
            }
          : { seenFrom: iso(third), ran: [{ from: iso(third), to: iso(fourth) }] },
      },
      closes: {
        _tag: "Known",
        value: merge.ticket
          ? [
              {
                number: 100_000 + number,
                title: `Ticket ${number}`,
                url: `https://github.com/o/r/issues/${number}`,
                openedAt: iso(opened - 5000),
                closedAt: iso(mergedAt + 2000),
                completed: true,
              },
            ]
          : [],
      },
      build: {
        _tag: "Known",
        value: {
          url: run,
          createdAt: iso(fourth),
          jobs: [
            {
              name: "plan",
              after: [],
              startedAt: iso(fourth + 10_000),
              endedAt: iso(fourth + 20_000),
            },
            {
              name: "tests 1",
              after: ["plan"],
              startedAt: iso(fourth + 50_000),
              endedAt: iso(fourth + 90_000),
            },
          ],
        },
      },
    },
  };
};

const openRow = (number: number, opened: number, mergeable: string) => ({
  raw: {
    number,
    title: `Open ${number}`,
    url: `https://github.com/o/r/pull/${number}`,
    createdAt: iso(opened),
    body: MARK,
    author: { login: MARK },
    isDraft: true,
    headRefOid: HEAD,
    mergeable,
    mergeQueueEntry: null,
    autoMergeRequest: null,
    comments: {
      totalCount: 1,
      nodes: [comment(opened + 9000, `changes: 1; findings: 1. Head ${HEAD} ${MARK}`, number)],
    },
    statusCheckRollup: {
      contexts: {
        totalCount: 3,
        nodes: [
          {
            __typename: "CheckRun",
            name: "ci-required",
            conclusion: "FAILURE",
            startedAt: iso(opened + 1000),
            completedAt: iso(opened + 5000),
          },
          {
            __typename: "CheckRun",
            name: "gitleaks",
            conclusion: null,
            startedAt: null,
            completedAt: null,
          },
          { __typename: "StatusContext", context: "old", state: "SUCCESS", createdAt: iso(opened) },
        ],
      },
    },
  },
  saved: {
    number,
    title: `Open ${number}`,
    url: `https://github.com/o/r/pull/${number}`,
    openedAt: iso(opened),
    draft: true,
    newest: HEAD,
    conflict:
      mergeable === "UNKNOWN"
        ? { _tag: "Unknown" }
        : { _tag: "Known", value: mergeable === "CONFLICTING" },
    queuedAt: null,
    autoMerge: false,
    checks: {
      _tag: "Known",
      value: [
        {
          name: "ci-required",
          startedAt: iso(opened + 1000),
          ended: { at: iso(opened + 5000), result: "failed" },
        },
        { name: "gitleaks", startedAt: null, ended: null },
        { name: "old", startedAt: iso(opened), ended: { at: iso(opened), result: "passed" } },
      ],
    },
    answers: {
      _tag: "Known",
      value: [
        {
          _tag: "Answered",
          at: iso(opened + 9000),
          says: "changes",
          commit: HEAD,
          url: `https://github.com/o/r/pull/${number}#issuecomment-${opened + 9000}`,
        },
      ],
    },
  },
});

export interface Shape {
  /** When the first merge may be. */
  readonly start: number;
  readonly merges: ReadonlyArray<Merge>;
  readonly open: number;
  /** Points of one page, and what the account has left at the start. */
  readonly cost: number;
  readonly left: number;
  /** GitHub names some items twice, on one page and again on the next. */
  readonly twice?: boolean;
  /** Pages above this size are refused as too large. */
  readonly largest?: number;
  /** Changes what GitHub sends for each open or merged pull request, or for each commit, before it leaves. */
  readonly change?: {
    readonly open?: (raw: Schema.JsonObject) => Schema.JsonObject;
    readonly merged?: (raw: Schema.JsonObject) => Schema.JsonObject;
    readonly commit?: (raw: Schema.JsonObject) => Schema.JsonObject;
  };
  /** How many times GitHub answers "unknown" about conflicts before it knows. */
  readonly unsure?: number;
}

/** One repository. `clock` is moved by the law; GitHub answers from what it knows at that time. */
export const world = (shape: Shape) => {
  const state = { clock: 0, left: shape.left, spent: 0, openReads: 0 };
  let time = shape.start;
  const rows = shape.merges.map((merge, index) => {
    time += merge.gap * 1000;
    return rowOf(merge, index + 1, time);
  });

  const charge = () => {
    state.left -= shape.cost;
    state.spent += shape.cost;
    return { cost: shape.cost, remaining: state.left };
  };

  const slice = <A>(items: ReadonlyArray<A>, first: number, after: string | null) => {
    const start = after === null ? 0 : Number(after);
    const page = items.slice(start, start + first);
    const [head] = page;
    const end = start + first;
    return {
      nodes: shape.twice === true && head !== undefined ? [...page, head] : page,
      pageInfo: { hasNextPage: end < items.length, endCursor: page.length === 0 ? null : `${end}` },
    };
  };

  const tooLarge = (first: number) =>
    shape.largest !== undefined && first > shape.largest
      ? { data: null, errors: [{ type: "RESOURCE_LIMITS_EXCEEDED", message: MARK }] }
      : undefined;

  const mergedBetween = (from: number, to: number, known = state.clock) =>
    rows.filter((each) => each.mergedAt >= from && each.mergedAt < to && each.seenAt <= known);

  const same = (raw: Schema.JsonObject) => raw;
  const {
    open: openAs = same,
    merged: mergedAs = same,
    commit: commitAs = same,
  } = shape.change ?? {};

  const openRows = () =>
    Arr.makeBy(shape.open, (index) =>
      openRow(
        5000 + index,
        shape.start - 1000 * (shape.open - index),
        index === 0 && state.openReads <= (shape.unsure ?? 0)
          ? "UNKNOWN"
          : index % 2 === 0
            ? "MERGEABLE"
            : "CONFLICTING",
      ),
    );

  const merged = (variables: Schema.JsonObject): Schema.JsonObject => {
    const { search, first, after } = Schema.decodeUnknownSync(
      Schema.Struct({
        search: Schema.String,
        first: Schema.Int,
        after: Schema.NullOr(Schema.String),
      }),
    )(variables);
    const stretch = /\bmerged:(\S+)\.\.(\S+)/u.exec(search);
    if (!search.includes(`repo:${REPOSITORY}`) || !search.includes("is:pr") || stretch === null) {
      throw new Error(`GitHub would search something else: ${search}`);
    }
    // GitHub's search holds both ends, in whole seconds.
    const found = mergedBetween(
      Date.parse(stretch[1] ?? ""),
      Date.parse(stretch[2] ?? "") + 1000,
    ).toSorted((a, b) => a.number - b.number);
    return (
      tooLarge(first) ?? {
        data: {
          rateLimit: charge(),
          search: {
            issueCount: found.length,
            ...slice(
              found.map(({ raw }) => mergedAs(raw)),
              first,
              after,
            ),
          },
        },
      }
    );
  };

  const open = (variables: Schema.JsonObject): Schema.JsonObject => {
    const { first, after } = Schema.decodeUnknownSync(
      Schema.Struct({ first: Schema.Int, after: Schema.NullOr(Schema.String) }),
    )(variables);
    if (after === null) {
      state.openReads += 1;
    }
    const all = openRows();
    return (
      tooLarge(first) ?? {
        data: {
          rateLimit: charge(),
          repository: {
            pullRequests: {
              totalCount: all.length,
              ...slice(
                all.map(({ raw }) => openAs(raw)),
                first,
                after,
              ),
            },
          },
        },
      }
    );
  };

  const commits = (variables: Schema.JsonObject): Schema.JsonObject => {
    const { number, before } = Schema.decodeUnknownSync(
      Schema.Struct({ number: Schema.Int, before: Schema.NullOr(Schema.String) }),
    )(variables);
    const all = rows.find((each) => each.number === number)?.commits ?? [];
    const end = before === null ? all.length : Number(before);
    const start = Math.max(0, end - 100);
    return {
      data: {
        rateLimit: charge(),
        repository: {
          pullRequest: {
            commits: {
              totalCount: all.length,
              pageInfo: { hasPreviousPage: start > 0, startCursor: `${start}` },
              nodes: all.slice(start, end).map(commitAs),
            },
          },
        },
      },
    };
  };

  const rules = [
    { type: "deletion" as const, ruleset_id: 1 },
    {
      type: "required_status_checks" as const,
      ruleset_id: 1,
      parameters: {
        strict_required_status_checks_policy: false,
        required_status_checks: [{ context: "ci-required" }, { context: "gitleaks" }],
      },
    },
  ];

  const limits = () => ({ resources: { graphql: { remaining: state.left } } });

  const layer = GitHubTest.layer(
    [
      GitHubTest.answer(RateLimit, limits),
      GitHubTest.answer(BranchRules, () => rules),
      GitHubTest.answer(OpenPullRequests, open),
      GitHubTest.answer(MergedPullRequests, merged),
      GitHubTest.answer(CommitsOfOne, commits),
    ],
    { longestWait: "0 seconds" },
  );

  return {
    state,
    layer,
    /** The rows of every merge in a stretch that GitHub knew of at a time, by default now. */
    saved: (from: number, to: number, known?: number): ReadonlyArray<Schema.Json> =>
      mergedBetween(from, to, known)
        .toSorted((a, b) => a.mergedAt - b.mergedAt || a.number - b.number)
        .map((each) => each.saved),
    savedOpen: (): ReadonlyArray<Schema.Json> => openRows().map((each) => each.saved),
    /** The same answers over HTTP, for a law that runs the real client. */
    http: (url: string, body: string | undefined): Schema.Json => {
      const { pathname } = new URL(url);
      if (pathname === "/rate_limit") {
        return limits();
      }
      if (pathname === "/repos/o/r/rules/branches/main") {
        return rules;
      }
      const asked = Schema.decodeUnknownSync(
        Schema.fromJsonString(
          Schema.Struct({ operationName: Schema.String, variables: Schema.JsonObject }),
        ),
      )(body);
      return asked.operationName === "OpenPullRequests"
        ? open(asked.variables)
        : asked.operationName === "CommitsOfOne"
          ? commits(asked.variables)
          : merged(asked.variables);
    },
  };
};

/** The saved rows as JSON, with times as GitHub writes them and the reason of an unknown left out. */
export const plain = (rows: {
  readonly merged?: ReadonlyArray<Merged>;
  readonly open?: ReadonlyArray<Open>;
}): Schema.Json => {
  const encoded = [
    ...(rows.merged ?? []).map((each) => Schema.encodeSync(Merged)(each)),
    ...(rows.open ?? []).map((each) => Schema.encodeSync(Open)(each)),
  ];
  return Schema.decodeUnknownSync(Schema.Json)(
    JSON.parse(JSON.stringify(encoded), (key: string, value: unknown) =>
      Predicate.isString(value) && /^\d{4}-\d\d-\d\dT[\d:]+\.000Z$/u.test(value)
        ? value.replace(".000Z", "Z")
        : key === "reason" && Predicate.isString(value) && value.includes(" ")
          ? undefined
          : value,
    ),
  );
};

/** What may go wrong with one request. */
export const Fault = Schema.Literals(["rate limit", "no network", "errors beside data", "short"]);
type Fault = typeof Fault.Type;

const Envelope = Schema.fromJsonString(Schema.JsonObject);

/** GitHub's reply with one number of it changed, or with errors beside its data. */
const spoiled = (body: string, fault: Fault): string => {
  if (fault === "errors beside data") {
    const envelope = Schema.decodeUnknownSync(Envelope)(body);
    return JSON.stringify({ ...envelope, errors: [{ type: "SOMETHING", message: MARK }] });
  }
  return body.replace(
    /"(issueCount|totalCount)":(\d+)/u,
    (_all, name: string, count: string) => `"${name}":${Number(count) + 1}`,
  );
};

export interface Watch {
  /** Each request that left, by its name. */
  readonly sent: Array<string>;
  /** The most that were out at one time. */
  most: number;
}

/** The service with every request watched, and the one at `at` spoiled. */
export const watched = (
  inner: Layer.Layer<GitHub.GitHub>,
  watch: Watch,
  spoil?: { readonly at: number; readonly fault: Fault },
): Layer.Layer<GitHub.GitHub> =>
  Layer.effect(
    GitHub.GitHub,
    Effect.map(GitHub.GitHub, (service) => {
      let out = 0;
      const around = (
        name: string,
        graphql: boolean,
        send: Effect.Effect<GitHub.Reply, GitHub.GitHubError | GitHub.RateLimited>,
      ) =>
        Effect.suspend((): typeof send => {
          const index = watch.sent.push(name) - 1;
          out += 1;
          watch.most = Math.max(watch.most, out);
          const hit = spoil !== undefined && spoil.at === index;
          const lost = new GitHub.GitHubError({
            operation: name,
            reason: new GitHub.Unavailable({ mayHaveApplied: false, cause: new Error(MARK) }),
          });
          if (hit && spoil.fault === "rate limit") {
            return Effect.fail(
              new GitHub.RateLimited({
                operation: name,
                limit: "primary",
                until: DateTime.makeUnsafe("2027-01-01T00:00:00Z"),
              }),
            );
          }
          if (hit && (spoil.fault === "no network" || !graphql)) {
            return Effect.fail(lost);
          }
          return Effect.yieldNow.pipe(
            Effect.andThen(send),
            Effect.map((reply) =>
              hit ? { ...reply, body: spoiled(reply.body, spoil.fault) } : reply,
            ),
          );
        }).pipe(
          Effect.ensuring(
            Effect.sync(() => {
              out -= 1;
            }),
          ),
        );
      const { sendGraphQL } = service;
      return GitHub.GitHub.of({
        ...service,
        send: (request) => around(request.route, false, service.send(request)),
        ...(sendGraphQL === undefined
          ? {}
          : {
              sendGraphQL: (request: GitHub.GraphQLRequest) =>
                around(request.name, true, sendGraphQL(request)),
            }),
      });
    }),
  ).pipe(Layer.provide(inner));
