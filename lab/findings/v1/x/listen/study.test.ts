/** The study's hidden checks and the client's script, run against the build that listens. */
import { describe, expect, it } from "vitest";

import { play } from "../../study/notes/client/run.ts";
import { startChecks } from "../../study/notes/tester/checks.ts";
import { open } from "./open.ts";

startChecks("the build that listens, candidate 2", open);

describe("the client's script", () => {
  it("every move of the client's script", async () => {
    const outcome = await play(open);
    const first = outcome.first;
    const step =
      typeof first === "number"
        ? outcome.steps.find((one: any) => (one.n ?? one.at) === first)
        : first;
    expect(step ?? null).toBe(null);
  });
});
