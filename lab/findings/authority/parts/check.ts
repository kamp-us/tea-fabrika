/** One test for each model: every durable part put back alone, then emptied alone, against what this study found. */
import { describe, expect, it, vi } from "vitest";

// The reading study's adapter lives in a test file that starts the whole suite when it is loaded. Here it must not.
vi.mock("../../../conformance/suite.ts", async (load) => ({ ...(await load<object>()), conformance: () => undefined }));

import { drivers } from "../c7/drivers.ts";
import { experiment, line, type Shape, type Verdict } from "./parts.ts";

vi.setConfig({ testTimeout: 120_000 });

/** For each part that moved: the verdict when it is put back, and when it is emptied. */
export type Expected = Record<string, readonly [Verdict, Verdict]>;

export const check = (title: string, name: string, expected: Expected, shape: Shape = {}): void =>
  describe.skipIf(drivers[name] === undefined)(title, () => {
    it.concurrent("each part alone", async ({ expect: check }) => {
      const { early, late, rows } = await experiment(await drivers[name]!(), shape);
      const out = [`== ${title}`, `   as it ended:       ${line(late)}`, `   all of it put back: ${line(early)}`];
      for (const { back, gone, moved, part } of rows)
        out.push(
          ...(moved
            ? [` - ${part}`, `     put back alone: ${back!.verdict}${back!.verdict === "parted" ? `, ${line(back!.seen)}` : ""}`, `     emptied alone:  ${gone!.verdict}${gone!.verdict === "parted" ? `, ${line(gone!.seen)}` : ""}`]
            : [` - ${part}: the two inputs did not change it`]),
        );
      console.log(out.join("\n"));
      check(Object.fromEntries(rows.filter(({ moved }) => moved).map(({ back, gone, part }) => [part, [back!.verdict, gone!.verdict]]))).toEqual(expected);
    });
  });
void expect;
