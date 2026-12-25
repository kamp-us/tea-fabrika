/**
 * The director's replay of the engineering chief's run: the builder's four ways to replay a taught move, scored by
 * the skeptic's scorer on the skeptic's six variants. Section ids are kept in order, the three reply words mapped.
 */
import { expect, it } from "vitest";

import { demonstration, levels, record, replay, type List as Plain } from "./builder/teach.ts";
import type { List, Result } from "./skeptic/command.ts";
import { controls } from "./skeptic/controls.ts";
import { base, tally } from "./skeptic/score.ts";

const plain = (list: List): Plain => list.map(({ label, items }) => ({ label, items: [...items] }));
const did = { done: "moved", "could not": "refused", "already done": "nothing to do" } as const;

it("the four ways to replay, by the skeptic's scorer", () => {
  const recording = record(plain(base), demonstration);
  const points: Record<string, number> = {};
  for (const level of levels) {
    const run = (list: List): Result => {
      const result = replay(level, recording, plain(list));
      // The same sections in the same order: give each its id back.
      expect(result.list.length).toBe(list.length);
      return {
        did: did[result.said],
        why: result.why,
        list: result.list.map((section, at) => ({ id: list[at]!.id, ...section })),
      };
    };
    points[level] = tally(run).counts.points;
  }
  points.command = tally(controls[0]!.run).counts.points;
  console.log("penalties", JSON.stringify(points));
  expect(points).toEqual({ a: 15, b: 19, c: 6, d: 3, command: 3 });
});
