// The worker's side of the suite root (`suite-root.test-support.ts`): a fixture reads its suite root from
// what main Vitest provided, and a value that is not one fails loudly. A fixture that fell back to a
// bare `/tmp` home would make a folder no sweep removes.
import { existsSync } from "node:fs";
import { expect, it } from "@effect/vitest";
import { runsFor } from "@kampus/vitest";
import { Effect, Schema } from "effect";
import { SuiteRoot, SuiteRootMissing } from "./suite-root.test-support.ts";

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
  "R3: a provided value that is not an absolute path fails with SuiteRootMissing, so no folder can be made",
  { provided: NotRoot },
  ({ provided }) =>
    Effect.gen(function* () {
      const failed = yield* Effect.flip(SuiteRoot.from(provided));
      expect(failed).toBeInstanceOf(SuiteRootMissing);
    }),
  { arbitrary: { seed: SEED, runs: runsFor({ fast: 50, full: 200 }) } },
);

it.effect("scenario: under the package's config, main Vitest provides a suite root that exists", () =>
  Effect.gen(function* () {
    const root = yield* SuiteRoot.provided;
    expect(existsSync(root.path), `${root.path} exists`).toBe(true);
  }),
);
