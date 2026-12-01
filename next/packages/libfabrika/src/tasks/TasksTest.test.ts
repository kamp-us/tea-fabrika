// Ticket 2815, S1: `fcTypeId` keeps one arbitrary per prefix. Building `stringMatching` is the slow
// part, and an arbitrary draws the same values however often it is reused, so the laws that draw
// ids ask for the same prefix again and again. The cache must be keyed by prefix: a second prefix
// never gets the first one's ids. Plants (after build): a new `stringMatching` per call, or a cache
// with one slot.
import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";

import * as fc from "fast-check";
import * as Id from "../Id.ts";
import { fcTypeId } from "./TasksTest.ts";

const RUNS = { seed: 119120, numRuns: 50 };

const fcPrefix = fc.stringMatching(/^[a-z]{1,10}$/);

/** A few ids drawn from `arbitrary`, each a valid id of `prefix`. */
const expectIdsOf = (prefix: string, arbitrary: fc.Arbitrary<string>) => {
  const decode = Schema.decodeUnknownSync(Id.make(prefix));

  for (const id of fc.sample(arbitrary, { seed: 119120, numRuns: 5 })) {
    expect(id.startsWith(`${prefix}_`)).toBe(true);
    expect(decode(id)).toBe(id);
  }
};

describe("S1: fcTypeId keeps one arbitrary per prefix", () => {
  it("the same prefix gives the same arbitrary, and it draws that prefix's ids", () => {
    fc.assert(
      fc.property(fcPrefix, (prefix) => {
        const first = fcTypeId(prefix);

        expect(fcTypeId(prefix)).toBe(first);
        expectIdsOf(prefix, fcTypeId(prefix));
      }),
      RUNS,
    );
  });

  it("a second prefix asked after the first draws its own ids", () => {
    fc.assert(
      fc.property(
        fc.tuple(fcPrefix, fcPrefix).filter(([first, second]) => first !== second),
        ([first, second]) => {
          expectIdsOf(first, fcTypeId(first));
          expectIdsOf(second, fcTypeId(second));
          expectIdsOf(first, fcTypeId(first));
        },
      ),
      RUNS,
    );
  });
});
