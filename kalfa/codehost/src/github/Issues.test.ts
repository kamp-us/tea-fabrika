// Issue reads on GitHub: GI1 to GI6, the GitHub-only laws over the fake of `Issues.test-support.ts`. The shared laws I1 to I8 run once
// for each way GitHub may read `since` (k), in `Issues.after.test.ts` and `Issues.atOrAfter.test.ts`.
import { expect, it } from "@effect/vitest";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Layer, Option, Result } from "effect";
import { TestClock } from "effect/testing";

import { between, failureWord, path, SEED, withMost } from "../CodeHost.test-support.ts";
import { CodeHost, Issue, Read, type RepositoryPath } from "../index.ts";
import {
  edited,
  fromSince,
  hereOf,
  issueIdOf,
  issueOf,
  issueWorlds,
  modelIssues,
  plainIssue,
  plainSet,
  secondsOf,
  startsOf,
} from "../Issue.test-support.ts";
import { asked, NEVER_WAIT, raw, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { grantOf } from "./Grants.test-support.ts";
import {
  cell,
  fromCell,
  Hosted,
  issueRow,
  LIST,
  ONE,
  type Pull,
  pullRow,
  PULLS_FROM,
  repositoryUrl,
  RUNS,
  type SinceMode,
} from "./Issues.test-support.ts";

const property = { arbitrary: { runs: RUNS, seed: SEED }, timeout: 120_000 };
const MODES: ReadonlyArray<SinceMode> = ["after", "atOrAfter"];

const ask = <A>(read: Read.Read<A>) => CodeHost.CodeHost.use((host) => host.get(read));

/** The caller's loop, from the start of the list: every page until none, the last of each number kept. At most 100 reads. */
const readAll = (repository: RepositoryPath.RepositoryPath, filter: Issue.Filter) =>
  Effect.gen(function* () {
    const last = new Map<number, Issue.Issue>();
    let page = yield* ask(Read.Read.issues(repository, filter));
    let reads = 1;
    for (const each of page.issues) last.set(each.id.number, each);
    while (Option.isSome(page.next) && reads < 100) {
      page = yield* ask(Read.Read.issues(repository, fromSince(filter, page.next.value)));
      reads += 1;
      for (const each of page.issues) last.set(each.id.number, each);
    }
    return { last, reads, ended: Option.isNone(page.next) };
  });

/** The layer under test over a fake holding these issues and pull requests. */
const over = (
  issues: ReadonlyArray<Issue.Issue>,
  pulls: ReadonlyArray<Pull>,
  mode: SinceMode,
  most: number,
) =>
  CodeHostGitHub.layer(withMost(most)).pipe(
    Layer.provide(fromCell),
    Layer.provideMerge(cell(issues, pulls, mode)),
  );

const word = <A>(result: Result.Result<A, { readonly _tag: string }>) =>
  Result.isFailure(result) ? failureWord(result.failure) : "answered";

// Plant: the `pull_request` drop removed; a GitHub page of pull requests alone read as the end of the list.
it.effect.prop(
  "GI1 no pull request comes back from either read: not beside an issue in its second, not from a GitHub page made only of pull requests",
  { world: issueWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const here = hereOf(world);
      const first = Math.min(...here.map((each) => secondsOf(each.updatedAt)));
      // 150 pull requests a second before every issue, so the first GitHub page holds nothing else, and one beside each issue.
      const pulls: ReadonlyArray<Pull> = [
        ...Array.from({ length: 150 }, (_, index) => ({
          repository: world.repository,
          number: PULLS_FROM + index,
          at: first - 1,
        })),
        ...here.map((each, index) => ({
          repository: world.repository,
          number: PULLS_FROM + 500 + index,
          at: secondsOf(each.updatedAt),
        })),
      ];

      for (const mode of MODES) {
        yield* Effect.gen(function* () {
          const read = yield* readAll(world.repository, new Issue.Filter({}));
          expect(read.ended, `${mode}: the read ends`).toBe(true);
          expect(plainSet(read.last.values()), `${mode}: the issues, and no pull request`).toEqual(
            plainSet(here),
          );
          for (const pull of [pulls[0], pulls[150]]) {
            if (pull === undefined) continue;
            const found = yield* ask(Read.Read.issue(issueIdOf(world.repository, pull.number)));
            expect(Option.isNone(found), `${mode}: pull request #${pull.number} is no issue`).toBe(
              true,
            );
          }
        }).pipe(Effect.provide(over(world.held, pulls, mode, world.most)));
      }
    }),
  property,
);

/** The forms GitHub writes an issue row in (n), each with what it must read as: its class and reason, or `HostUnreadable`. */
const formsOf = (open: Issue.Issue, closed: Issue.Closed, marker: string) => {
  const openRow = issueRow(open);
  const closedRow = { ...issueRow(closed) };
  const { state_reason: _reason, ...noReason } = closedRow;
  const { state_reason: _openReason, ...openNoReason } = openRow;
  const { assignees: _assignees, ...noAssignees } = openRow;

  return [
    ["open, no reason", openNoReason, "Open"],
    ["open, reopened", { ...openRow, state_reason: "reopened" }, "Open"],
    ["closed, no reason", noReason, "Closed Completed"],
    ["closed, a null reason", { ...closedRow, state_reason: null }, "Closed Completed"],
    ["closed as completed", { ...closedRow, state_reason: "completed" }, "Closed Completed"],
    ["closed as not planned", { ...closedRow, state_reason: "not_planned" }, "Closed NotPlanned"],
    ["closed as a duplicate", { ...closedRow, state_reason: "duplicate" }, "Closed Duplicate"],
    ["closed, reopened", { ...closedRow, state_reason: "reopened" }, "HostUnreadable"],
    [
      "closed, a word GitHub may add",
      { ...closedRow, state_reason: `${marker}later` },
      "HostUnreadable",
    ],
    [
      "closed, no close time",
      { ...closedRow, state_reason: "completed", closed_at: null },
      "HostUnreadable",
    ],
    ["labels as text", { ...openRow, labels: [...open.labels] }, "Open"],
    [
      "labels as objects",
      { ...openRow, labels: open.labels.map((name) => ({ id: 1, name })) },
      "Open",
    ],
    [
      "a label with no name",
      { ...openRow, labels: [{ id: 1, color: "ededed" }] },
      "HostUnreadable",
    ],
    ["no assignees", noAssignees, "Open"],
    ["assignees null", { ...openRow, assignees: null }, "Open"],
    ["no milestone", { ...openRow, milestone: null }, "Open"],
  ] as const;
};

const outcome = (
  result: Result.Result<Option.Option<Issue.Issue>, { readonly _tag: string }>,
): string =>
  Result.isFailure(result)
    ? failureWord(result.failure)
    : Option.match(result.success, {
        onNone: () => "none",
        onSome: (each) => (each._tag === "Open" ? "Open" : `Closed ${each.closedAs}`),
      });

// Plant: a `null` reason read as unreadable; `reopened` on a closed row read as completed; labels as text refused.
it.effect.prop(
  "GI2 each wire form of an issue row reads as its class, or fails HostUnreadable, on the one read and the list alike",
  { world: issueWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const here = hereOf(world);
      const open = here.find((each) => each._tag === "Open" && each.labels.length > 0);
      const closed = here.find((each): each is Issue.Closed => each._tag === "Closed");
      if (open === undefined || closed === undefined)
        return yield* Effect.die("a world holds both");
      const id = open.id;

      for (const [label, row, expected] of formsOf(open, closed, world.marker)) {
        const body = { ...row, number: id.number };
        const layer = CodeHostGitHub.layer(withMost(10)).pipe(
          Layer.provide(
            GitHubTest.layer(
              [raw(ONE, 200, JSON.stringify(body)), raw(LIST, 200, JSON.stringify([body]))],
              NEVER_WAIT,
            ),
          ),
        );
        const [one, page] = yield* Effect.all([
          Effect.result(ask(Read.Read.issue(id))),
          Effect.result(ask(Read.Read.issues(id.repository, new Issue.Filter({})))),
        ]).pipe(Effect.provide(layer));

        expect(outcome(one), `${label}: the one read`).toBe(expected);
        expect(
          outcome(Result.map(page, (each) => Option.fromNullishOr(each.issues[0]))),
          `${label}: the list read`,
        ).toBe(expected);
        if (expected === "HostUnreadable" || Result.isFailure(one) || Option.isNone(one.success))
          continue;
        const read = one.success.value;
        if (label === "labels as text" || label === "labels as objects")
          expect(read.labels).toEqual(open.labels);
        if (label === "no assignees" || label === "assignees null")
          expect(read.assignees).toEqual([]);
        if (label === "no milestone") expect(Option.isNone(read.milestone)).toBe(true);
        if (label === "open, no reason") expect(plainIssue(read)).toEqual(plainIssue(open));
      }
    }),
  property,
);

// Plant: a 410 left as `HostRefused missing`; `repository_url` not read; only a leading `/repos/` stripped from it (every GitHub
// Enterprise address reads as none).
it.effect.prop(
  "GI3 the one read gives none for a 404, a 410, a pull request's number, an issue GitHub followed to another number or another repository; another letter case, and either API address form (github.com or GitHub Enterprise), is the same repository; a 503 is HostUnavailable",
  { world: issueWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const [issue] = hereOf(world);
      if (issue === undefined) return yield* Effect.die("the world holds issues");
      const row = issueRow(issue);
      const answers = [
        ["a 404", raw(ONE, 404, JSON.stringify({ message: "Not Found" })), "none"],
        ["a 410", raw(ONE, 410, JSON.stringify({ message: "This issue was deleted" })), "none"],
        [
          "a pull request",
          raw(
            ONE,
            200,
            JSON.stringify(
              pullRow({ repository: world.repository, number: issue.id.number, at: world.start }),
            ),
          ),
          "none",
        ],
        [
          "another number",
          raw(ONE, 200, JSON.stringify({ ...row, number: issue.id.number + 1 })),
          "none",
        ],
        [
          "another repository",
          raw(ONE, 200, JSON.stringify({ ...row, repository_url: repositoryUrl(world.other) })),
          "none",
        ],
        [
          "another repository, on GitHub Enterprise",
          raw(
            ONE,
            200,
            JSON.stringify({ ...row, repository_url: repositoryUrl(world.other, "enterprise") }),
          ),
          "none",
        ],
        [
          "an owner that only ends in the asked one",
          raw(
            ONE,
            200,
            JSON.stringify({ ...row, repository_url: repositoryUrl(`x${issue.id.repository}`) }),
          ),
          "none",
        ],
        ["the repository in another letter case", raw(ONE, 200, JSON.stringify(row)), "found"],
        ...(["github.com", "enterprise"] as const).map(
          (form) =>
            [
              `the repository's address on ${form}`,
              raw(
                ONE,
                200,
                JSON.stringify({
                  ...row,
                  repository_url: repositoryUrl(issue.id.repository, form),
                }),
              ),
              "found",
            ] as const,
        ),
        ["a 503", raw(ONE, 503, ""), "HostUnavailable"],
      ] as const;

      for (const [label, answer, expected] of answers) {
        const result = yield* Effect.result(ask(Read.Read.issue(issue.id))).pipe(
          Effect.provide(
            CodeHostGitHub.layer(withMost(10)).pipe(
              Layer.provide(GitHubTest.layer([answer], NEVER_WAIT)),
            ),
          ),
        );
        const seen = Result.isFailure(result)
          ? failureWord(result.failure)
          : Option.isSome(result.success)
            ? "found"
            : "none";
        expect(seen, label).toBe(expected);
        if (expected === "found" && Result.isSuccess(result)) {
          expect(Option.map(result.success, plainIssue)).toEqual(Option.some(plainIssue(issue)));
        }
      }
    }),
  property,
);

// Plant: `issues` built on `GitHub.pages`, following page numbers: the issue that shifts back across the page edge is missed.
it.effect.prop(
  "GI4 one read over several GitHub pages, while an issue already served is edited between two requests, still gives every issue, the edited one as it is now",
  {
    start: between(1_600_000_000, 1_900_000_000),
    first: between(1, 4000),
    moved: between(0, 99),
    count: between(101, 199),
  },
  ({ start, first, moved, count }) =>
    Effect.gen(function* () {
      const repository = path(`acme${first}/board`);
      const issues = Array.from({ length: count }, (_, index) =>
        issueOf({
          id: issueIdOf(repository, first + index),
          kind: "Open",
          title: `issue ${index}`,
          labels: [],
          milestone: Option.none(),
          assignees: [],
          at: start + index,
        }),
      );
      const target = issues[moved];
      if (target === undefined) return yield* Effect.die("the issue is held");
      const after = edited(target, start + 10_000);

      for (const mode of MODES) {
        const read = yield* Effect.gen(function* () {
          yield* Hosted.use((held) =>
            Effect.sync(() => held.edits.push({ after: 1, issue: after })),
          );
          return yield* readAll(repository, new Issue.Filter({}));
        }).pipe(Effect.provide(over(issues, [], mode, 1000)));

        const now = issues.map((each) => (each === target ? after : each));
        expect(read.ended, `${mode}: the read ends`).toBe(true);
        expect(
          plainSet(read.last.values()),
          `${mode}: every issue, the edited one as it is now`,
        ).toEqual(plainSet(now));
      }
    }),
  property,
);

/** The state query a filter's states ask GitHub for. */
const stateFor = (filter: Issue.Filter): string => {
  const states = new Set(filter.states ?? []);
  return states.size === 1 ? (states.has("Open") ? "open" : "closed") : "all";
};

// Plant: `since` sent as the point's own second (with strict "after", the rest of a second is missed); labels sent with a comma inside a name.
it.effect.prop(
  "GI5 the list query: sorted by update, oldest first, 100 a page, since one second before the point, labels only when no name holds a comma, the milestone by number, the state from the states",
  { world: issueWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const reads = world.filters.flatMap(([label, filter]) => [
        [`${label}, from the start`, filter] as const,
        ...startsOf(world).map(
          ([point, since]) => [`${label}, ${point}`, fromSince(filter, since)] as const,
        ),
      ]);

      for (const [label, filter] of reads) {
        const requests = yield* Effect.gen(function* () {
          yield* ask(Read.Read.issues(world.repository, filter));
          return yield* sent;
        }).pipe(
          Effect.provide(
            CodeHostGitHub.layer(withMost(world.most)).pipe(
              Layer.provideMerge(
                recorded(fromCell.pipe(Layer.provide(cell(world.held, [], "after")))),
              ),
            ),
          ),
        );
        const [request] = requests;
        if (request === undefined) return yield* Effect.die("a read sends a request");
        const query = Object.fromEntries(
          Object.entries(request.query).map(([key, value]) => [key, String(value)]),
        );
        const labels = filter.labels;
        const since = filter.updatedSince;

        expect(request.route, label).toBe(LIST);
        expect(asked(request), label).toBe(world.repository);
        expect(query, label).toEqual({
          state: stateFor(filter),
          sort: "updated",
          direction: "asc",
          per_page: "100",
          ...(labels !== undefined && !labels.some((each) => each.includes(","))
            ? { labels: labels.join(",") }
            : {}),
          ...(filter.milestone === undefined ? {} : { milestone: String(filter.milestone) }),
          ...(since === undefined ? {} : { since: query["since"] }),
        });
        if (since !== undefined) {
          expect(
            secondsOf(DateTime.makeUnsafe(query["since"] ?? "")),
            `${label}: one second early`,
          ).toBe(secondsOf(since.at) - 1);
        }
      }
      expect(
        modelIssues(world.held, world.repository, new Issue.Filter({})).length,
      ).toBeGreaterThan(0);
    }),
  property,
);

// Plant: `issues` not behind the grant's check.
it.effect.prop(
  "GI6 under a grant that does not open read, or one that has expired, both issue reads fail HostRefused and send nothing",
  { world: issueWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const expires = DateTime.add(yield* DateTime.now, { seconds: 1 });
      const commentOnly = yield* grantOf(world.repository, ["comment"], expires);
      const reading = yield* grantOf(world.repository, ["read"], expires);
      const id = issueIdOf(world.repository, world.onlyHere);
      const reads = [
        ["one issue", Effect.asVoid(ask(Read.Read.issue(id)))],
        ["a page", Effect.asVoid(ask(Read.Read.issues(world.repository, new Issue.Filter({}))))],
      ] as const;

      for (const [grant, expected] of [
        [commentOnly, "HostRefused grant"],
        [reading, "HostRefused expired"],
      ] as const) {
        if (expected === "HostRefused expired")
          yield* TestClock.setTime(DateTime.toEpochMillis(expires));
        for (const [label, read] of reads) {
          const seen = yield* Effect.gen(function* () {
            const result = yield* Effect.result(read);
            return { result: word(result), requests: yield* sent };
          }).pipe(
            Effect.provide(
              CodeHostGitHub.granted(grant, withMost(10)).pipe(
                Layer.provideMerge(recorded(GitHubTest.layer([], NEVER_WAIT))),
              ),
            ),
          );
          expect(seen.result, `${label}: ${expected}`).toBe(expected);
          expect(seen.requests, `${label}: nothing sent`).toEqual([]);
        }
      }
    }),
  property,
);
