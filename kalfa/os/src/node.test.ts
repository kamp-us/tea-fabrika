import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit } from "effect";

import { waitFor } from "./node.test-support.ts";

// Both laws run under Effect's test clock, as the laws that use `waitFor` do, while the delivery takes real time.
it.effect("scenario: a delivery held back for a second still arrives", () =>
  Effect.gen(function* () {
    let there = false;
    setTimeout(() => (there = true), 1000);
    yield* waitFor(() => there);
    expect(there).toBe(true);
  }),
);

it.effect("scenario: a delivery that never comes fails, and says so", () =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(waitFor(() => false));
    expect(Exit.isFailure(exit) ? Cause.pretty(exit.cause) : "it came").toContain(
      "missing delivery",
    );
  }),
);
