// The worker's side of the run root (`run-root.test-support.ts`): a fixture reads this run's root from
// what main Vitest provided, and a value that is not one fails loudly. A fixture that fell back to a
// bare `/tmp` home would make a folder no sweep removes.
import { existsSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Effect, Schema } from "effect";
import { RunRoot, RunRootMissing } from "./run-root.test-support.ts";

const SEED = 119120;

/** Anything main Vitest could hand a worker that is not an absolute path: nothing, a number, a flag,
 *  an empty or relative path. */
const NotRoot = Schema.Union([
  Schema.Undefined,
  Schema.Null,
  Schema.Finite,
  Schema.Boolean,
  Schema.Literal(""),
  Schema.String.check(Schema.isPattern(/^[^/]/)),
]);

it.effect.prop(
  "R3: a provided value that is not an absolute path fails with RunRootMissing, so no folder can be made",
  { provided: NotRoot },
  ({ provided }) =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(RunRoot.from(provided));
      expect(failed).toBeInstanceOf(RunRootMissing);
    }),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 50, full: 200 }) } },
);

it.effect("scenario: under the package's config, main Vitest provides this run a root that exists", () =>
  Effect.gen(function* () {
    const root = yield* RunRoot.provided;
    expect(existsSync(root.path), `${root.path} exists`).toBe(true);
  }),
);
