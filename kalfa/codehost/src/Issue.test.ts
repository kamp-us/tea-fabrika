// The issue words' own laws, IV1 to IV3: the rule a read from a point keeps (`Since.admits`), how a page is cut and where the next
// starts (`Page.cut`), and what a filter passes (`Filter.matches`), each checked against the model `Issue.test-support.ts` writes by
// the rule, over drawn worlds.
import { expect, it } from "@effect/vitest";
import { Arbitrary, DateTime, Effect, Option } from "effect";

import { between, SEED } from "./CodeHost.test-support.ts";
import {
  admitted,
  fromSince,
  hereOf,
  ISSUE_REACHED,
  issueWorlds,
  type IssueWorld,
  passes,
  plainIssue,
  reachedIssues,
  second,
  secondsOf,
  startsOf,
} from "./Issue.test-support.ts";
import * as Issue from "./Issue.ts";

const run = { arbitrary: { runs: 100, seed: SEED } };

/** A drawn point: a second around the world's window, and which of the world's issues it says were given. */
const draws = {
  world: issueWorlds,
  offset: between(-1, 12),
  picks: Arbitrary.array(between(0, 1), { minLength: 24, maxLength: 24 }),
  keys: Arbitrary.array(between(0, 999), { minLength: 24, maxLength: 24 }),
};

/** The start points of a world, and one drawn: the drawn one's given numbers are of any second, as a caller may hand anything. */
const pointsOf = (world: IssueWorld, offset: number, picks: ReadonlyArray<number>) => {
  const here = hereOf(world);
  const given = here.filter((_, index) => picks[index] === 1).map((each) => each.id.number);
  const drawn = new Issue.Since({
    at: second(world.start + offset),
    given: given.toSorted((a, b) => a - b),
  });

  return [...startsOf(world), ["a drawn point", drawn] as const];
};

// Plant: `admits` as `updatedAt >= at` (ignores `given`); `admits` as `updatedAt > at` (drops the rest of a second).
it.effect.prop(
  "IV1 Since.admits gives an issue exactly when it was updated after the point, or at it and its number was not given",
  draws,
  ({ world, offset, picks }) =>
    Effect.sync(() => {
      expect(reachedIssues(world), "the generator reaches every class").toBe(ISSUE_REACHED);

      for (const [label, since] of pointsOf(world, offset, picks)) {
        for (const each of world.held) {
          expect(
            since.admits(each),
            `${label}: #${each.id.number} at ${secondsOf(each.updatedAt)}`,
          ).toBe(admitted(since, each));
        }
      }
    }),
  run,
);

// Plant: `given` not joined when the time did not move (c); `given` leaves out the page's own issues of its last second (c); `next`
// some on a list of exactly `most` (i). The plan's other plant, `next` taken from the issue past the page, is no fault: on a list
// whose times only move forward, no issue can land between the page's last second and that one, so it reads the same.
it.effect.prop(
  "IV2 Page.cut: the page is the first `most`; next is none exactly when no more were given; and reading on from next, page after page, gives each remaining issue once, in order",
  draws,
  ({ world, offset, picks, keys }) =>
    Effect.sync(() => {
      const here = hereOf(world);
      // Any order inside one second, as a host may list them.
      const keyOf = (issue: Issue.Issue) => keys[here.indexOf(issue)] ?? 0;
      const sorted = (list: ReadonlyArray<Issue.Issue>) =>
        list.toSorted((a, b) => DateTime.Order(a.updatedAt, b.updatedAt) || keyOf(a) - keyOf(b));

      for (const [label, start] of pointsOf(world, offset, picks)) {
        const whole = sorted(here.filter((each) => admitted(start, each)));
        let from: Issue.Since = start;
        let given: Array<Issue.Issue> = [];

        for (let step = 0; step <= whole.length + 1; step += 1) {
          const left = sorted(here.filter((each) => admitted(from, each)));
          const page = Issue.Page.cut(from, left.slice(0, world.most + 1), world.most);

          expect(page.issues.map(plainIssue), `${label}, page ${step}: the first most`).toEqual(
            left.slice(0, world.most).map(plainIssue),
          );
          expect(
            Option.isNone(page.next),
            `${label}, page ${step}: next is none only at the end`,
          ).toBe(left.length <= world.most);
          given = [...given, ...page.issues];
          if (Option.isNone(page.next)) break;

          const next = page.next.value;
          expect(
            left.filter((each) => next.admits(each)).map(plainIssue),
            `${label}, page ${step}: next admits exactly those after the page`,
          ).toEqual(left.slice(world.most).map(plainIssue));
          from = next;
        }

        expect(given.map(plainIssue), `${label}: each issue once, in order`).toEqual(
          whole.map(plainIssue),
        );
      }
    }),
  run,
);

// Plant: labels "any of" (d); labels compared without case (d); a milestone compared by title, which with two of one title is any
// milestone at all (e); `matches` skips `updatedSince` (h).
it.effect.prop(
  "IV3 Filter.matches: a state listed, every label by exact text, the milestone by number, and updatedSince admits",
  draws,
  ({ world, offset, picks }) =>
    Effect.sync(() => {
      const filters = world.filters.flatMap(([label, filter]) => [
        [label, filter] as const,
        ...pointsOf(world, offset, picks).map(
          ([point, since]) => [`${label}, from ${point}`, fromSince(filter, since)] as const,
        ),
      ]);
      // A milestone of another number with the same title passes no filter by number (e).
      const namesake = world.milestones[1];
      expect(namesake.title).toBe(world.milestones[0].title);

      for (const [label, filter] of filters) {
        for (const each of world.held) {
          expect(filter.matches(each), `${label}: #${each.id.number}`).toBe(passes(filter, each));
        }
      }
    }),
  run,
);
