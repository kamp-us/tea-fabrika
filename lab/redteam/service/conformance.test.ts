import { expect, it } from "vitest";

import { conformance, sweep } from "../../conformance/suite.ts";
import { counted, driver } from "./driver.ts";

conformance(driver);

// C4 in the suite stops at the 4th storage call. One operation here makes more, so the later windows need their own run.
it("C4, longer: a kill at storage call 5 to 16 of every operation, then the same input again, is the same run", { timeout: 120_000 }, async () => {
  const failures: Array<string> = [];
  for (let call = 5; call <= 16; call++)
    failures.push(
      ...(await sweep(driver, 6, 40, (_, ops) => ({
        name: `a kill at storage call ${call} of every operation`,
        plan: { killInside: new Map(ops.map((_op, at) => [at, call] as const)) },
      }))),
    );
  expect(failures).toEqual([]);
  expect(counted.calls).toBeGreaterThan(0);
});
