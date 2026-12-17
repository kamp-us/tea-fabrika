// The memory host runs the shared issue comment laws, IC1 to IC7, and its own: MC1, a comment write comes back from the read as the
// host's account posted it at the clock's time, and MC2, `addComment` and `changeComment` refuse what they cannot do and leave the host
// they were given as it was.
import { expect, it } from "@effect/vitest";
import { DateTime, Effect, Option, Result } from "effect";

import * as Author from "./Author.ts";
import { SEED, withMost } from "./CodeHost.test-support.ts";
import * as CodeHost from "./CodeHost.ts";
import {
  ISSUE_COMMENT_LAWS,
  type IssueCommentSubject,
  issueComments,
  lawsRun,
} from "./CodeHostTest.test-support.ts";
import { commentText, onChangeRequest, onIssue } from "./Comment.test-support.ts";
import * as Comment from "./Comment.ts";
import {
  commentOf,
  editedComment,
  filterOf,
  hereOf,
  type IssueCommentHeld,
  issueCommentWorlds,
  type IssueCommentWorld,
  latest,
  plainComments,
  plainRead,
} from "./IssueComment.test-support.ts";
import * as MemoryHost from "./MemoryHost.ts";
import * as Read from "./Read.ts";
import * as Write from "./Write.ts";

const holding = (held: IssueCommentHeld): MemoryHost.Host => {
  const filed = held.issues.reduce(
    (host, each) => Result.getOrThrow(MemoryHost.file(host, each)),
    MemoryHost.empty,
  );
  const opened = held.changeRequests.reduce(
    (host, each) => Result.getOrThrow(MemoryHost.add(host, each)),
    filed,
  );

  return held.comments.reduce(
    (host, each) => Result.getOrThrow(MemoryHost.addComment(host, each)),
    opened,
  );
};

const subject: IssueCommentSubject<MemoryHost.MemoryHost> = {
  host: (held, settings) => MemoryHost.layer(holding(held), settings),
  change: (comment) =>
    Effect.orDie(
      MemoryHost.update((host) =>
        host.comments.some((each) => each.id === comment.id)
          ? MemoryHost.changeComment(host, comment)
          : MemoryHost.addComment(host, comment),
      ),
    ),
  fail: (error) =>
    Effect.orDie(
      MemoryHost.update((host) =>
        Result.succeed(
          Option.match(error, {
            onNone: () => MemoryHost.answer(host, "issueComments"),
            onSome: (failure) => MemoryHost.fail(host, "issueComments", failure),
          }),
        ),
      ),
    ),
};

const suiteName = "memory issue comment reads";
issueComments(suiteName, subject, { runs: 100, timeout: 30_000 });

it("scenario: the memory issue comment suite ran every shared law", () => {
  expect(lawsRun(suiteName)).toEqual(ISSUE_COMMENT_LAWS);
});

const reason = <A>(result: Result.Result<A, MemoryHost.BadHost>) =>
  Result.isFailure(result) ? result.failure.reason : "a host";

/**
 * The world's host and one more comment, seeded with a low id: the one a host that counts its comments would give next, so a write
 * must look past the ids held, not count them.
 */
const withLowId = (world: IssueCommentWorld): MemoryHost.Host => {
  const host = holding(world.held);
  const [first] = hereOf(world);
  if (first === undefined) throw new Error("the world holds comments");
  const low = commentOf({
    id: host.comments.length + 2,
    on: first.on,
    author: Author.ghost,
    text: first.text,
    created: 1,
    at: 1,
  });

  return Result.getOrThrow(MemoryHost.addComment(host, low));
};

// Plant: the write stamps no author (or the ghost); the next id is one past the count of comments held (it collides with a seeded id).
it.effect.prop(
  "MC1 a comment write's posted comment comes back from the read: the same id and link, the text, on the issue, by the host's account, posted and updated at the clock's time; ids stay unique over seeded ones",
  { world: issueCommentWorlds },
  ({ world }) =>
    Effect.gen(function* () {
      const [issue] = world.held.issues;
      if (issue === undefined) return yield* Effect.die("the world holds issues");
      const on = new Comment.OnIssue({ id: issue.id });
      const now = yield* DateTime.now;
      const account = (yield* MemoryHost.get).access.account;
      const writer = yield* CodeHost.CommentWriter;
      const texts = [commentText(`${world.marker} first`), commentText(`${world.marker} second`)];
      const posted: Array<Comment.Posted> = [];
      for (const text of texts) posted.push(yield* writer.write(Write.Write.comment(on, text)));

      const page = yield* CodeHost.CodeHost.use((host) =>
        host.get(
          Read.Read.issueComments(
            issue.id.repository,
            filterOf(issue.id.number, Comment.Since.from(now)),
          ),
        ),
      );
      const read = page.comments.filter((each) => posted.some((one) => one.id === each.id));

      expect(plainComments(read), "each posted comment, read back whole").toEqual(
        plainComments(
          posted.map(
            (each, index) =>
              new Comment.Comment({
                id: each.id,
                on,
                link: each.link,
                author: new Author.Account({ account }),
                text: texts[index] ?? texts[0] ?? commentText("x"),
                createdAt: now,
                updatedAt: now,
              }),
          ),
        ),
      );
      const ids = (yield* MemoryHost.get).comments.map((each) => each.id);
      expect(new Set(ids).size, "no posted id is one already held, a low seeded one included").toBe(
        ids.length,
      );
    }).pipe(Effect.provide(MemoryHost.layer(withLowId(world), withMost(10)))),
  { arbitrary: { runs: 100, seed: SEED } },
);

// Plant: `addComment` overwrites a held id; `changeComment` lets a comment move to another target.
it.effect.prop(
  "MC2 addComment refuses a held id (held) and a target not held as its kind (not held); changeComment refuses an id not held or a moved target (not held); neither changes the host it was given",
  { world: issueCommentWorlds },
  ({ world }) =>
    Effect.sync(() => {
      const host = holding(world.held);
      const view = host.comments.map(plainRead);
      const [first] = hereOf(world);
      if (first === undefined) throw new Error("the world holds comments");
      const at = latest(world.held.comments) + 1;
      const fresh = (on: Comment.Target) =>
        commentOf({
          id: world.topId + 1,
          on,
          author: Author.ghost,
          text: first.text,
          created: at,
          at,
        });

      expect(reason(MemoryHost.addComment(host, editedComment(first, at))), "a held id").toBe(
        "held",
      );
      for (const [label, on] of [
        ["an issue held nowhere", onIssue(world.repository, first.on.id.number + 900)],
        [
          "an issue's number, as a change request",
          onChangeRequest(world.repository, first.on.id.number),
        ],
        [
          "a change request's number, as an issue",
          onIssue(world.repository, world.held.changeRequests[0]?.id.number ?? 1),
        ],
        ["an issue of the empty repository", onIssue(world.empty, first.on.id.number)],
      ] as const) {
        expect(reason(MemoryHost.addComment(host, fresh(on))), label).toBe("not held");
      }

      expect(reason(MemoryHost.changeComment(host, fresh(first.on))), "an id not held").toBe(
        "not held",
      );
      const moved = new Comment.Comment({
        ...editedComment(first, at),
        on: onIssue(world.other, first.on.id.number),
      });
      expect(reason(MemoryHost.changeComment(host, moved)), "a moved target").toBe("not held");

      const changed = Result.getOrThrow(MemoryHost.changeComment(host, editedComment(first, at)));
      const added = Result.getOrThrow(MemoryHost.addComment(host, fresh(first.on)));
      expect(host.comments.map(plainRead), "the host given is as it was").toEqual(view);
      expect(changed.comments.find((each) => each.id === first.id)?.text, "the edit landed").toBe(
        editedComment(first, at).text,
      );
      expect(added.comments.length, "the new comment landed").toBe(view.length + 1);
    }),
  { arbitrary: { runs: 100, seed: SEED } },
);
