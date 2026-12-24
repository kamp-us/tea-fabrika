/**
 * C4 goes to storage call 4 only. Here one operation often makes 30 to 40 calls or more (COMMIT, the host's answer, the delivery
 * to Brief), so the sweep goes on to 40, over two seeds, and counts that the kills really fell.
 */
import { expect, it } from "vitest";

import { sweep } from "../../conformance/suite.ts";
import { Found, Notes } from "../../contenders/sql/programs/notes.ts";
import { fallen, make } from "./adapter.ts";
import { Brief } from "./programs-aligned.ts";

export const killSweep = (from: number, to: number): void => {
  const aligned = make("sql-aligned", { notes: Notes, found: Found, brief: Brief });
  it(`a kill at storage call ${from} to ${to} of every operation, then the same input again, is the same run`, async () => {
    const failures: Array<string> = [];
    const falls: Array<string> = [];
    for (let call = from; call <= to; call++) {
      const before = fallen.count;
      failures.push(
        ...(await sweep(aligned, 2, 40, (_, ops) => ({
          name: `a kill at storage call ${call}`,
          plan: { killInside: new Map(ops.map((_op, at) => [at, call] as const)) },
        }))),
      );
      falls.push(`${call}:${fallen.count - before}`);
    }
    if (process.env["SHOW"] !== undefined) process.stderr.write(`kills that fell, by call, of 80 operations: ${falls.join(" ")}\n`);
    expect(failures).toEqual([]);
    // Each call number really killed something.
    expect(falls.filter((each) => each.endsWith(":0"))).toEqual([]);
  }, 300_000);
};
