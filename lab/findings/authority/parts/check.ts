/** One test for each model: every durable part put back alone, then emptied alone, against what this study found. */
import { describe, it, vi } from "vitest";

// The reading study's adapter lives in a test file that starts the whole suite when it is loaded. Here it must not.
vi.mock("../../../conformance/suite.ts", async (load) => ({
  ...(await load<object>()),
  conformance: () => undefined,
}));

import { drivers } from "../c7/drivers.ts";
import { experiment, type Shape, type Verdict } from "./parts.ts";

vi.setConfig({ testTimeout: 120_000 });

/** For each part that moved: the verdict when it is put back, and when it is emptied. */
export type Expected = Record<string, readonly [Verdict, Verdict]>;

export const check = (title: string, name: string, expected: Expected, shape: Shape = {}) =>
  describe.skipIf(drivers[name] === undefined)(title, () => {
    it.concurrent("each part alone", async ({ expect: check }) => {
      const { rows } = await experiment(await drivers[name]!(), shape);
      check(
        Object.fromEntries(
          rows
            .filter(({ moved }) => moved)
            .map(({ back, gone, part }) => [part, [back!.verdict, gone!.verdict]]),
        ),
      ).toEqual(expected);
    });
  });
