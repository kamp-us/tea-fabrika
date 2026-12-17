// A fake GitHub of issues, the subject the shared issue laws run on: it answers the issue list and the one-issue route from a cell of
// held issues and pull requests, in GitHub's own JSON. It holds the GitHub-only classes of the plan's Generators section: a pull request
// beside each issue in the same second, and a run of more than 100 pull requests in one second (j); `since` as strict "after" or as
// "at or after" (k); the issues of one second in a new order on each request, reversed each time (l); and an edit applied between two
// requests of one read (m).
//
// The route texts are GitHub's own, written here and not imported from the adapter, so an adapter that sends another route dies with
// "no fake answer covers".
import * as GitHub from "@kalfa/github";
import * as GitHubTest from "@kalfa/github/test";
import { Context, DateTime, Effect, Layer, Match, Option } from "effect";

import type * as CodeHostTest from "../CodeHostTest.test-support.ts";
import type * as Errors from "../Errors.ts";
import { secondsOf } from "../Issue.test-support.ts";
import type * as Issue from "../Issue.ts";
import { asked, POLL, raw } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";

export const LIST = "GET /repos/{owner}/{repo}/issues";
export const ONE = "GET /repos/{owner}/{repo}/issues/{issue_number}";

/** How the fake reads `since`: GitHub's description says "after"; its GraphQL schema says "at or after". */
export type SinceMode = "after" | "atOrAfter";

/** A pull request as the issue routes list it: only its repository, number and second matter here. */
export interface Pull {
  readonly repository: string;
  readonly number: number;
  readonly at: number;
}

/** The first number of the pull requests the fake adds: past any issue number a world draws. */
export const PULLS_FROM = 50_000;

/** The runs of each generated issue law over the fake, shared by `Issues.test.ts` and the two mode files. */
export const RUNS = 100;

/** What the fake holds now. */
interface Held {
  issues: ReadonlyArray<Issue.Issue>;
  pulls: ReadonlyArray<Pull>;
  readonly failing: Map<"issue" | "issues", Errors.ReadError>;
  readonly since: SinceMode;
  /** How many list requests it has answered. */
  listed: number;
  /** Edits it applies right after answering the list request of that count (m). */
  readonly edits: Array<{ readonly after: number; readonly issue: Issue.Issue }>;
}

/** The fake's cell. */
export class Hosted extends Context.Service<Hosted, Held>()("@kalfa/codehost/github/test/Issues") {}

const iso = (seconds: number): string =>
  DateTime.formatIso(DateTime.makeUnsafe(seconds * 1000)).replace(".000Z", "Z");

/** The text with every letter in the other case: GitHub's spelling of a repository the caller wrote another way. */
const otherCase = (text: string): string =>
  [...text]
    .map((each) => (each === each.toUpperCase() ? each.toLowerCase() : each.toUpperCase()))
    .join("");

/** Where GitHub's API lives: github.com's own, or a GitHub Enterprise server's, under `/api/v3`. */
type ApiForm = "github.com" | "enterprise";

const API: Readonly<Record<ApiForm, string>> = {
  "github.com": "https://api.github.com",
  enterprise: "https://git.example.invalid/api/v3",
};

/** GitHub's API address of a repository, in the other letter case, each part encoded as a URL writes it. */
export const repositoryUrl = (repository: string, form: ApiForm = "github.com"): string =>
  `${API[form]}/repos/${otherCase(repository).split("/").map(encodeURIComponent).join("/")}`;

/** The address form a row takes: both, in turns by the number, so every world holds rows of each. */
const formOf = (number: number): ApiForm => (number % 2 === 0 ? "github.com" : "enterprise");

const REASONS: Readonly<Record<Issue.ClosedAs, ReadonlyArray<string | null | undefined>>> = {
  // An issue closed before GitHub kept a reason has none, or `null`.
  Completed: ["completed", null, undefined],
  NotPlanned: ["not_planned"],
  Duplicate: ["duplicate"],
};

/** GitHub's JSON of an issue. The forms GitHub writes one thing in take turns by the number: a label as text or an object, a reason left out or `null`. */
export const issueRow = (issue: Issue.Issue): Record<string, unknown> => {
  const turn = issue.id.number % 3;
  const reasons =
    issue._tag === "Closed" ? REASONS[issue.closedAs] : [turn === 0 ? "reopened" : null];
  const reason = reasons[turn % reasons.length];

  return {
    id: issue.id.number * 7,
    node_id: `I_${issue.id.number}`,
    number: issue.id.number,
    title: issue.title,
    state: issue._tag === "Open" ? "open" : "closed",
    ...(reason === undefined ? {} : { state_reason: reason }),
    labels: issue.labels.map((name, index) =>
      (index + turn) % 2 === 0 ? name : { id: index + 1, name, color: "ededed", default: false },
    ),
    milestone: Option.match(issue.milestone, {
      onNone: () => null,
      onSome: (each) => ({
        id: each.number * 11,
        number: each.number,
        title: each.title,
        state: "open",
      }),
    }),
    ...(issue.assignees.length === 0 && turn === 1
      ? {}
      : {
          assignees: issue.assignees.map((each) => ({
            id: each.id,
            login: each.name,
            type: "User",
          })),
        }),
    locked: false,
    comments: 0,
    created_at: iso(secondsOf(issue.createdAt)),
    updated_at: iso(secondsOf(issue.updatedAt)),
    closed_at: issue._tag === "Closed" ? iso(secondsOf(issue.closedAt)) : null,
    repository_url: repositoryUrl(issue.id.repository, formOf(issue.id.number)),
  };
};

/** GitHub's JSON of a pull request on the issue routes: an issue row with the `pull_request` key. */
export const pullRow = (pull: Pull): Record<string, unknown> => ({
  number: pull.number,
  title: "a pull request",
  state: "open",
  labels: [],
  milestone: null,
  assignees: [],
  created_at: iso(pull.at - 10),
  updated_at: iso(pull.at),
  closed_at: null,
  repository_url: repositoryUrl(pull.repository, formOf(pull.number)),
  pull_request: {
    url: `https://api.github.com/repos/${pull.repository}/pulls/${pull.number}`,
    merged_at: null,
  },
});

/** The pull requests the shared suite's fake adds: one beside each issue in its second, and 101 in the second three after the first. */
const pullsFor = (issues: ReadonlyArray<Issue.Issue>): ReadonlyArray<Pull> => {
  const repositories = [...new Set(issues.map((each) => each.id.repository))];

  return repositories.flatMap((repository, place) => {
    const here = issues.filter((each) => each.id.repository === repository);
    const first = Math.min(...here.map((each) => secondsOf(each.updatedAt)));
    const from = PULLS_FROM + place * 1000;

    return [
      ...here.map((each, index) => ({
        repository,
        number: from + index,
        at: secondsOf(each.updatedAt),
      })),
      ...Array.from({ length: 101 }, (_, index) => ({
        repository,
        number: from + 200 + index,
        at: first + 3,
      })),
    ];
  });
};

interface Row {
  readonly number: number;
  readonly at: number;
  readonly created: number;
  readonly state: "open" | "closed";
  readonly labels: ReadonlyArray<string>;
  readonly milestone: number | undefined;
  /** The row as GitHub's JSON text, written once. */
  readonly text: string;
}

const issueRowOf = (each: Issue.Issue): Row => ({
  number: each.id.number,
  at: secondsOf(each.updatedAt),
  created: secondsOf(each.createdAt),
  state: each._tag === "Open" ? "open" : "closed",
  labels: each.labels,
  milestone: Option.getOrUndefined(Option.map(each.milestone, (one) => one.number)),
  text: JSON.stringify(issueRow(each)),
});

const pullRowOf = (each: Pull): Row => ({
  number: each.number,
  at: each.at,
  created: each.at - 10,
  state: "open",
  labels: [],
  milestone: undefined,
  text: JSON.stringify(pullRow(each)),
});

/**
 * Each issue's and pull request's row, made once. Both are values never changed in place: an edit makes a new issue (`change`), so the
 * row made for a value is the row every request gives for it.
 */
const made = new WeakMap<Issue.Issue | Pull, Row>();

const rowOf = <A extends Issue.Issue | Pull>(each: A, make: (each: A) => Row): Row => {
  const found = made.get(each);
  if (found !== undefined) return found;
  const row = make(each);
  made.set(each, row);
  return row;
};

const rowsOf = (held: Held, repository: string): ReadonlyArray<Row> => [
  ...held.issues
    .filter((each) => each.id.repository === repository)
    .map((each) => rowOf(each, issueRowOf)),
  ...held.pulls
    .filter((each) => each.repository === repository)
    .map((each) => rowOf(each, pullRowOf)),
];

const text = (value: GitHub.QueryValue | undefined): string | undefined =>
  value === undefined ? undefined : String(value);

/** GitHub's list: its filters, its sort (by creation, newest first, unless asked otherwise), the ties of one second in this request's order, a page. */
const listed = (held: Held, request: GitHub.Request): GitHubTest.Answer => {
  const query = request.query;
  const state = text(query["state"]) ?? "open";
  const labels = text(query["labels"])
    ?.split(",")
    .map((each) => each.toLowerCase());
  const milestone = text(query["milestone"]);
  const since = text(query["since"]);
  const sinceAt = since === undefined ? undefined : secondsOf(DateTime.makeUnsafe(since));
  const perPage = Number(text(query["per_page"]) ?? 30);
  const page = Number(text(query["page"]) ?? 1);
  const byUpdate = text(query["sort"]) === "updated";
  const ascending = text(query["direction"]) === "asc";
  const reversed = held.listed % 2 === 1;

  const rows = rowsOf(held, asked(request))
    .filter((row) => state === "all" || row.state === state)
    .filter(
      (row) =>
        labels === undefined ||
        labels.every((one) => row.labels.some((each) => each.toLowerCase() === one)),
    )
    .filter((row) => milestone === undefined || String(row.milestone) === milestone)
    .filter(
      (row) =>
        sinceAt === undefined || (held.since === "after" ? row.at > sinceAt : row.at >= sinceAt),
    )
    .toSorted((a, b) => {
      const key = byUpdate ? a.at - b.at : a.created - b.created;
      return (ascending ? key : -key) || (reversed ? b.number - a.number : a.number - b.number);
    });
  // The page text, byte for byte what `JSON.stringify` of the rows would write.
  const body = `[${rows
    .slice((page - 1) * perPage, page * perPage)
    .map((row) => row.text)
    .join(",")}]`;
  const next = new URLSearchParams({
    ...Object.fromEntries(Object.entries(query).map(([key, value]) => [key, String(value)])),
    page: String(page + 1),
  });
  const headers: Record<string, string> =
    page * perPage < rows.length
      ? { link: `<https://api.github.com${request.path}?${next}>; rel="next"` }
      : {};

  return raw(LIST, 200, body, headers);
};

const one = (held: Held, request: GitHub.Request): GitHubTest.Answer => {
  const number = Number(request.params["issue_number"]);
  const row = rowsOf(held, asked(request)).find((each) => each.number === number);

  return row === undefined
    ? raw(ONE, 404, JSON.stringify({ message: "Not Found" }))
    : raw(ONE, 200, row.text);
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
        throw new Error("an issue read is never TooMany, so the shared suite never sets it");
      },
    }),
  });

/** The answer to one request, and the edits due after it. */
const answer = (held: Held, request: GitHub.Request): GitHubTest.Answer => {
  const list = request.route === LIST;
  const failing = held.failing.get(list ? "issues" : "issue");
  if (failing !== undefined) return fault(request.route, failing);
  if (!list) return one(held, request);

  const reply = listed(held, request);
  held.listed += 1;
  for (const edit of held.edits.filter((each) => each.after === held.listed))
    change(held, edit.issue);

  return reply;
};

const change = (held: Held, issue: Issue.Issue): void => {
  held.issues = held.issues.map((each) =>
    each.id.repository === issue.id.repository && each.id.number === issue.id.number ? issue : each,
  );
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

/** A cell holding these issues and pull requests, with `since` read this way. */
export const cell = (
  issues: ReadonlyArray<Issue.Issue>,
  pulls: ReadonlyArray<Pull>,
  since: SinceMode,
): Layer.Layer<Hosted> =>
  Layer.effect(
    Hosted,
    Effect.sync(() => ({ issues, pulls, failing: new Map(), since, listed: 0, edits: [] })),
  );

/** The shared suite's subject: the layer under test over the fake, with a pull request beside each issue and a run of 101 in one second. */
export const issueSubject = (since: SinceMode): CodeHostTest.IssueSubject<Hosted> => ({
  host: (held, settings) =>
    CodeHostGitHub.layer(settings).pipe(
      Layer.provide(fromCell),
      Layer.provideMerge(cell(held, pullsFor(held), since)),
    ),
  change: (issue) => Hosted.use((held) => Effect.sync(() => change(held, issue))),
  fail: (name, error) =>
    Hosted.use((held) =>
      Effect.sync(() => {
        if (Option.isSome(error)) held.failing.set(name, error.value);
        else held.failing.delete(name);
      }),
    ),
});
