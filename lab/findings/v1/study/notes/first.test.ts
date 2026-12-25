/**
 * The director's integration: the tester's checks and the client's script, run against both authors' FIRST BUILDS.
 * No author saw these checks. A red check here is a result of the study, not a fault of this file: the counts are in
 * `../RESULTS.md`.
 */
import { describe, expect, it } from "vitest";

import { open as c2 } from "./c2/open.ts";
import { play } from "./client/run.ts";
import { open as rival } from "./rival/open.ts";
import { startChecks } from "./tester/checks.ts";

startChecks("first build, candidate 2", c2);
startChecks("first build, the rival", rival);

describe("the client's script on the first builds", () => {
  for (const [name, open] of [
    ["candidate 2", c2],
    ["the rival", rival],
  ] as const)
    it(`${name}: every move of the client's script`, async () => {
      const outcome = await play(open);
      const first = outcome.first;
      const step =
        typeof first === "number"
          ? outcome.steps.find((one: any) => (one.n ?? one.at) === first)
          : first;
      expect(step ?? null).toBe(null);
    });
});
