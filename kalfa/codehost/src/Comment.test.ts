// The comment read words' own laws, CV1 to CV3: the rule a read from a point keeps (`Since.admits`), how a page is cut and where the
// next starts (`Page.cut`), and what a filter passes (`Filter.matches`), each checked against the model `IssueComment.test-support.ts`
// writes by the rule, over drawn worlds.
import { expect, it } from "@effect/vitest";
import { Arbitrary, DateTime, Effect, Option } from "effect";

import { between, SEED } from "./CodeHost.test-support.ts";
import * as Comment from "./Comment.ts";
import {
  admittedComment,
  filterOf,
  hereOf,
  ISSUE_COMMENT_REACHED,
  issueCommentWorlds,
  type IssueCommentWorld,
  passesComment,
  plainRead,
  reachedIssueComments,
  second,
  secondsOf,
  startsOf,
  where,
} from "./IssueComment.test-support.ts";

const run = { arbitrary: { runs: 100, seed: SEED } };

/** A drawn point: a second around the world's window, and which of the world's comments it says were given. */
const draws = {
  world: issueCommentWorlds,
  offset: between(-1, 12),
  picks: Arbitrary.array(between(0, 1), { minLength: 40, maxLength: 40 }),
  keys: Arbitrary.array(between(0, 999), { minLength: 40, maxLength: 40 }),
};

/** The start points of a world, and one drawn: its given ids are of any second and any target, as a caller may hand anything. */
const pointsOf = (world: IssueCommentWorld, offset: number, picks: ReadonlyArray<number>) => {
  const given = world.held.comments.filter((_, index) => picks[index] === 1).map((each) => each.id);
  const drawn = new Comment.Since({
    at: second(world.start + offset),
    given: given.toSorted((a, b) => a - b),
  });

  return [...startsOf(world), ["a drawn point", drawn] as const];
};

// Plant: `admits` as `updatedAt >= at` (ignores `given`, (g)); `keyset.admits` handed the issue number as the key (c).
it.effect.prop(
  "CV1 Since.admits gives a comment exactly when it was updated after the point, or at it and its id was not given",
  draws,
  ({ world, offset, picks }) =>
    Effect.sync(() => {
      expect(reachedIssueComments(world), "the generator reaches every class").toBe(
        ISSUE_COMMENT_REACHED,
      );

      for (const [label, since] of pointsOf(world, offset, picks)) {
        for (const each of world.held.comments) {
          expect(
            since.admits(each),
            `${label}: ${where(each)} at ${secondsOf(each.updatedAt)}`,
          ).toBe(admittedComment(since, each));
        }
      }
    }),
  run,
);

// Plant: `given` not joined when the time did not move (c); `next` some on a list of exactly `most` (h).
it.effect.prop(
  "CV2 Page.cut: the page is the first `most`; next is none exactly when no more were given; and reading on from next, page after page, gives each remaining comment once, in order",
  draws,
  ({ world, offset, picks, keys }) =>
    Effect.sync(() => {
      const here = hereOf(world);
      // Any order inside one second, as a host may list them.
      const keyOf = (comment: Comment.Comment) => keys[here.indexOf(comment)] ?? 0;
      const sorted = (list: ReadonlyArray<Comment.Comment>) =>
        list.toSorted((a, b) => DateTime.Order(a.updatedAt, b.updatedAt) || keyOf(a) - keyOf(b));

      for (const [label, start] of pointsOf(world, offset, picks)) {
        const whole = sorted(here.filter((each) => admittedComment(start, each)));
        let from: Comment.Since = start;
        let given: Array<Comment.Comment> = [];

        for (let step = 0; step <= whole.length + 1; step += 1) {
          const left = sorted(here.filter((each) => admittedComment(from, each)));
          const page = Comment.Page.cut(from, left.slice(0, world.most + 1), world.most);

          expect(page.comments.map(plainRead), `${label}, page ${step}: the first most`).toEqual(
            left.slice(0, world.most).map(plainRead),
          );
          expect(
            Option.isNone(page.next),
            `${label}, page ${step}: next is none only at the end`,
          ).toBe(left.length <= world.most);
          given = [...given, ...page.comments];
          if (Option.isNone(page.next)) break;

          const next = page.next.value;
          expect(
            left.filter((each) => next.admits(each)).map(plainRead),
            `${label}, page ${step}: next admits exactly those after the page`,
          ).toEqual(left.slice(world.most).map(plainRead));
          from = next;
        }

        expect(given.map(plainRead), `${label}: each comment once, in order`).toEqual(
          whole.map(plainRead),
        );
      }
    }),
  run,
);

// Plant: `matches` lets `OnChangeRequest` through (d); `issue` ignored (e); `matches` skips `updatedSince` (g).
it.effect.prop(
  "CV3 Filter.matches: on an issue only, that issue's number when one is named, and updatedSince admits",
  draws,
  ({ world, offset, picks }) =>
    Effect.sync(() => {
      for (const [label, issue] of world.issues) {
        for (const [point, since] of pointsOf(world, offset, picks)) {
          const filter = filterOf(issue, since);

          for (const each of world.held.comments) {
            // The repository is the core's check, so the model is asked of the comment's own.
            expect(filter.matches(each), `${label}, from ${point}: ${where(each)}`).toBe(
              passesComment(each.on.id.repository, filter, each),
            );
          }
        }
      }
    }),
  run,
);
