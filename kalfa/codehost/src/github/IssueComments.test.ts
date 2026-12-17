// Issue comment reads on GitHub: the shared laws IC1 to IC7, once for each way GitHub may read `since` (j), each with a run of more than
// 100 pull request comments before every other comment (i) and the ties of one second in a new order on each request (k); then GC1 to
// GC6, the GitHub-only laws over the fake of `IssueComments.test-support.ts`.
import { expect, it } from "@effect/vitest";
import * as GitHubTest from "@kalfa/github/test";
import { DateTime, Effect, Layer, Option, Result } from "effect";
import { TestClock } from "effect/testing";

import * as Author from "../Author.ts";
import { accountId, between, failureWord, path, SEED, withMost } from "../CodeHost.test-support.ts";
import * as CodeHostTest from "../CodeHostTest.test-support.ts";
import { commentText, onIssue } from "../Comment.test-support.ts";
import { HostAccount } from "../HostAccount.ts";
import { CodeHost, Comment, type Issue, Read, type RepositoryPath } from "../index.ts";
import { issueIdOf, openIssue } from "../Issue.test-support.ts";
import {
  before,
  commentOf,
  editedComment,
  filterOf,
  hereOf,
  type IssueCommentHeld,
  issueCommentWorlds,
  issueNumber,
  modelComments,
  plainComments,
  plainRead,
  second,
  secondsOf,
  startsOf,
} from "../IssueComment.test-support.ts";
import { asked, NEVER_WAIT, raw, recorded, sent } from "./CodeHostGitHub.test-support.ts";
import * as CodeHostGitHub from "./CodeHostGitHub.ts";
import { grantOf } from "./Grants.test-support.ts";
import {
  cell,
  commentRow,
  fromCell,
  Hosted,
  ISSUE_LIST,
  issueCommentSubject,
  over,
  pullComments,
  REPO_LIST,
  type SinceMode,
} from "./IssueComments.test-support.ts";

const runs = 100;
const property = { arbitrary: { runs, seed: SEED }, timeout: 120_000 };
const MODES: ReadonlyArray<SinceMode> = ["after", "atOrAfter"];

for (const mode of MODES) {
  const name = `GitHub issue comment reads, since read as ${mode}`;
  CodeHostTest.issueComments(name, issueCommentSubject(mode), { runs, timeout: 120_000 });
  it(`scenario: GitHub ran every shared issue comment law, since read as ${mode}`, () => {
    expect(CodeHostTest.lawsRun(name)).toEqual(CodeHostTest.ISSUE_COMMENT_LAWS);
  });
}

const ask = <A>(read: Read.Read<A>) => CodeHost.CodeHost.use((host) => host.get(read));

/** The caller's loop, from `from`: every page until none, the last of each id kept. At most 100 reads. */
const readAll = (
  repository: RepositoryPath.RepositoryPath,
  issue: Issue.IssueNumber | undefined,
  from: Comment.Since,
) =>
  Effect.gen(function* () {
    const last = new Map<number, Comment.Comment>();
    const pages: Array<ReadonlyArray<number>> = [];
    let page = yield* ask(Read.Read.issueComments(repository, filterOf(issue, from)));
    let reads = 1;
    pages.push(page.comments.map((each) => each.id));
    for (const each of page.comments) last.set(each.id, each);
    while (Option.isSome(page.next) && reads < 100) {
      page = yield* ask(Read.Read.issueComments(repository, filterOf(issue, page.next.value)));
      reads += 1;
      pages.push(page.comments.map((each) => each.id));
      for (const each of page.comments) last.set(each.id, each);
    }
    return { last, pages, reads, ended: Option.isNone(page.next) };
  });

const word = <A>(result: Result.Result<A, { readonly _tag: string }>) =>
  Result.isFailure(result) ? failureWord(result.failure) : "answered";

// Plant: a page of only dropped rows read as the end of the list, the start not moved past dropped rows (i); the `/pull/` drop removed.
it.effect.prop(
  "GC1 no pull request comment comes back from either route: not beside an issue comment in its second, not from a GitHub page made only of pull request comments; an issue named by a pull request's number gives an empty page",
  { world: issueCommentWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const here = hereOf(world);
      const first = Math.min(...here.map((each) => secondsOf(each.updatedAt)));
      const [pull] = world.held.changeRequests;
      if (pull === undefined) return yield* Effect.die("the world holds a change request");
      // 150 pull request comments a second before every comment, so the first GitHub page holds nothing else.
      const held: IssueCommentHeld = {
        ...world.held,
        comments: [
          ...world.held.comments,
          ...pullComments(world.repository, pull.id.number, world.topId + 100, 150, first - 1),
        ],
      };

      for (const mode of MODES) {
        yield* Effect.gen(function* () {
          const whole = yield* readAll(world.repository, undefined, before(world));
          expect(whole.ended, `${mode}: the read ends`).toBe(true);
          expect(
            plainComments(whole.last.values()),
            `${mode}: the issue comments, and no other`,
          ).toEqual(plainComments(here));
          const onPull = yield* readAll(
            world.repository,
            issueNumber(pull.id.number),
            before(world),
          );
          expect(onPull.last.size, `${mode}: a pull request's number gives no comment`).toBe(0);
        }).pipe(Effect.provide(over(held, mode, withMost(world.most))));
      }
    }),
  property,
);

/** The forms GitHub writes a comment row in (m), each with what it must read as. */
const formsOf = (row: Record<string, unknown>, number: number, marker: string) => {
  const { body: _body, ...noBody } = row;
  const html = String(row["html_url"]);
  return [
    ["an account", { ...row, user: { id: 7, login: `${marker}person` } }, "Account"],
    ["user null", { ...row, user: null }, "Ghost"],
    ["the ghost login", { ...row, user: { id: 10137, login: "ghost" } }, "Ghost"],
    ["a login starting with ghost", { ...row, user: { id: 8, login: "ghostly" } }, "Account"],
    ["no body", noBody, "HostUnreadable"],
    ["an empty body", { ...row, body: "" }, "HostUnreadable"],
    ["a body of white space only", { ...row, body: " \n " }, "HostUnreadable"],
    [
      "a pull request's page",
      { ...row, html_url: html.replace(`/issues/${number}`, `/pull/${number}`) },
      "none",
    ],
    [
      "neither page",
      { ...row, html_url: html.replace(`/issues/${number}`, `/discussions/${number}`) },
      "HostUnreadable",
    ],
    [
      "issue_url of another number",
      { ...row, issue_url: String(row["issue_url"]).replace(/\d+$/u, String(number + 1)) },
      "HostUnreadable",
    ],
    ["a time not ISO 8601", { ...row, updated_at: "yesterday" }, "HostUnreadable"],
  ] as const;
};

// Plant: `user: null` read as unreadable; `issue_url` not checked against `html_url`; an absent `body` read as empty text.
it.effect.prop(
  "GC2 each wire form of a comment row reads as its author's kind, is dropped, or fails HostUnreadable, on both routes alike",
  { world: issueCommentWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const comment = hereOf(world).find((each) => each.author._tag === "Account");
      if (comment === undefined) return yield* Effect.die("a world holds a comment by an account");
      const number = comment.on.id.number;
      const since = Comment.Since.from(DateTime.makeUnsafe(0));

      for (const [label, row, expected] of formsOf(commentRow(comment), number, world.marker)) {
        const body = JSON.stringify([row]);
        for (const [route, issue] of [
          [REPO_LIST, undefined],
          [ISSUE_LIST, issueNumber(number)],
        ] as const) {
          const result = yield* Effect.result(
            ask(Read.Read.issueComments(comment.on.id.repository, filterOf(issue, since))),
          ).pipe(
            Effect.provide(
              CodeHostGitHub.layer(withMost(10)).pipe(
                Layer.provide(GitHubTest.layer([raw(route, 200, body)], NEVER_WAIT)),
              ),
            ),
          );
          const seen = Result.isFailure(result)
            ? failureWord(result.failure)
            : Option.match(Option.fromNullishOr(result.success.comments[0]), {
                onNone: () => "none",
                onSome: (each) => each.author._tag,
              });
          expect(seen, `${label}, ${route}`).toBe(expected);
          if (label === "an account" && Result.isSuccess(result)) {
            expect(result.success.comments.map(plainRead), "read whole").toEqual(
              [
                new Comment.Comment({
                  ...comment,
                  author: new Author.Account({
                    account: new HostAccount({ id: accountId(7), name: `${world.marker}person` }),
                  }),
                }),
              ].map(plainRead),
            );
          }
        }
      }
    }),
  property,
);

// Plant: `since` sent as the point's own second (with strict "after", the rest of a second missed).
it.effect.prop(
  "GC3 the query: the repository's list sorted by update, oldest first, 100 a page, since one second before the point; one issue's list 100 a page, since one second early, no sort",
  { world: issueCommentWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      for (const [point, since] of startsOf(world)) {
        for (const [label, issue] of world.issues) {
          const requests = yield* Effect.gen(function* () {
            yield* ask(Read.Read.issueComments(world.repository, filterOf(issue, since)));
            return yield* sent;
          }).pipe(
            Effect.provide(
              CodeHostGitHub.layer(withMost(world.most)).pipe(
                Layer.provideMerge(
                  recorded(fromCell.pipe(Layer.provide(cell(world.held, "after")))),
                ),
              ),
            ),
          );
          const [request] = requests;
          if (request === undefined) return yield* Effect.die("a read sends a request");
          const query = Object.fromEntries(
            Object.entries(request.query).map(([key, value]) => [key, String(value)]),
          );
          const at = `${label}, ${point}`;

          expect(request.route, at).toBe(issue === undefined ? REPO_LIST : ISSUE_LIST);
          expect(asked(request), at).toBe(world.repository);
          expect(query, at).toEqual(
            issue === undefined
              ? { sort: "updated", direction: "asc", per_page: "100", since: query["since"] }
              : { per_page: "100", since: query["since"] },
          );
          expect(
            secondsOf(DateTime.makeUnsafe(query["since"] ?? "")),
            `${at}: one second early`,
          ).toBe(secondsOf(since.at) - 1);
          if (issue !== undefined)
            expect(String(request.params["issue_number"]), at).toBe(String(issue));
        }
      }
    }),
  property,
);

// Plant: `issue` keeps no single comment per id (an older comment edited past the start shifts the id order: one comment twice).
// Plant: the repository's read built on `GitHub.pages`, following page numbers over an `updated` order (l, with (k) reordering ties).
it.effect.prop(
  "GC4 one read over several GitHub pages, while a comment already served is edited between two requests, still gives every comment once: the repository's list the edited one as it is now, one issue's list as it was served; and when an older comment is edited past the start mid-read, each page holds each comment once and none after the start is lost",
  {
    start: between(1_600_000_000, 1_900_000_000),
    first: between(1, 4000),
    moved: between(0, 99),
    count: between(101, 199),
  },
  ({ start, first, moved, count }) =>
    Effect.gen(function* () {
      const repository = path(`acme${first}/board`);
      const on = onIssue(repository, first);
      const comments = Array.from({ length: count }, (_, index) =>
        commentOf({
          id: 1000 + index,
          on,
          author: Author.ghost,
          text: commentText(`comment ${index}`),
          created: start + index,
          at: start + index,
        }),
      );
      const target = comments[moved];
      if (target === undefined) return yield* Effect.die("the comment is held");
      const after = editedComment(target, start + 10_000);
      const held: IssueCommentHeld = {
        issues: [openIssue(issueIdOf(repository, first))],
        changeRequests: [],
        comments,
      };
      const now = comments.map((each) => (each === target ? after : each));

      for (const mode of MODES) {
        for (const issue of [undefined, on.id.number]) {
          const read = yield* Effect.gen(function* () {
            yield* Hosted.use((cellHeld) =>
              Effect.sync(() => cellHeld.edits.push({ after: 1, comment: after })),
            );
            return yield* readAll(
              repository,
              issue,
              Comment.Since.from(DateTime.makeUnsafe((start - 1) * 1000)),
            );
          }).pipe(Effect.provide(over(held, mode, withMost(1000))));

          const label = `${mode}, ${issue ?? "the repository"}`;
          expect(read.ended, `${label}: the read ends`).toBe(true);
          // The repository's list moves an edited comment to its end, so the loop reads it again as it is now. One issue's list is in id
          // order: an edit moves nothing, and the comment already served stays as it was when served.
          const expected = issue === undefined ? now : comments;
          expect(plainComments(read.last.values()), `${label}: every comment once`).toEqual(
            plainComments(expected),
          );
        }
      }

      // An older comment, before the start, is edited past it after the first request: on one issue's list it joins the id order
      // ahead of the rest and shifts every later one down a place. Each page still holds each comment once, and every comment that
      // was after the start comes back.
      const older = comments.map((each, index) =>
        index === 0 ? each : new Comment.Comment({ ...each, updatedAt: second(start + 10) }),
      );
      const [head] = older;
      if (head === undefined) return yield* Effect.die("the comment is held");
      const joined = editedComment(head, start + 500);
      for (const mode of MODES) {
        for (const issue of [undefined, on.id.number]) {
          const read = yield* Effect.gen(function* () {
            yield* Hosted.use((cellHeld) =>
              Effect.sync(() => cellHeld.edits.push({ after: 1, comment: joined })),
            );
            return yield* readAll(repository, issue, Comment.Since.from(second(start + 5)));
          }).pipe(Effect.provide(over({ ...held, comments: older }, mode, withMost(1000))));

          const label = `${mode}, ${issue ?? "the repository"}, an older comment edited past the start`;
          expect(read.ended, `${label}: the read ends`).toBe(true);
          for (const ids of read.pages)
            expect(ids.length, `${label}: each comment once on a page`).toBe(new Set(ids).size);
          expect(
            older
              .slice(1)
              .filter((each) => !read.last.has(each.id))
              .map((each) => each.id),
            `${label}: every comment after the start comes back`,
          ).toEqual([]);
        }
      }
    }),
  property,
);

// Plant: a 410 left as `HostRefused`.
it.effect.prop(
  "GC5 one issue's route: a 404 and a 410 give an empty page; a 503 is HostUnavailable",
  { world: issueCommentWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const [, issue] = world.issues[1] ?? [];
      if (issue === undefined) return yield* Effect.die("the world names an issue");
      for (const [label, answer, expected] of [
        ["a 404", raw(ISSUE_LIST, 404, JSON.stringify({ message: "Not Found" })), "empty"],
        [
          "a 410",
          raw(ISSUE_LIST, 410, JSON.stringify({ message: "This issue was deleted" })),
          "empty",
        ],
        ["a 503", raw(ISSUE_LIST, 503, ""), "HostUnavailable"],
      ] as const) {
        const result = yield* Effect.result(
          ask(Read.Read.issueComments(world.repository, filterOf(issue, before(world)))),
        ).pipe(
          Effect.provide(
            CodeHostGitHub.layer(withMost(10)).pipe(
              Layer.provide(GitHubTest.layer([answer], NEVER_WAIT)),
            ),
          ),
        );
        const seen = Result.isFailure(result)
          ? failureWord(result.failure)
          : result.success.comments.length === 0 && Option.isNone(result.success.next)
            ? "empty"
            : "comments";
        expect(seen, label).toBe(expected);
      }
      expect(
        modelComments(world.held.comments, world.repository, filterOf(issue, before(world))).length,
      ).toBeGreaterThan(0);
    }),
  property,
);

// Plant: `issueComments` not behind the grant's check.
it.effect.prop(
  "GC6 under a grant that does not open read, or one that has expired, the comment read fails HostRefused on both routes and sends nothing",
  { world: issueCommentWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const expires = DateTime.add(yield* DateTime.now, { seconds: 1 });
      const commentOnly = yield* grantOf(world.repository, ["comment"], expires);
      const reading = yield* grantOf(world.repository, ["read"], expires);
      const reads = world.issues.map(
        ([label, issue]) =>
          [
            label,
            Effect.asVoid(
              ask(Read.Read.issueComments(world.repository, filterOf(issue, before(world)))),
            ),
          ] as const,
      );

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
