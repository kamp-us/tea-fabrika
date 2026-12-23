/**
 * Writes a law's first failure to stderr, with what replays it, before the engine looks for a smaller case. That
 * search can outlast the law's time limit, and then Vitest shows only the timeout. `Setup.ts` turns on one half for
 * each property engine. The search itself, its result and the draws stay as they are.
 *
 * `Setup.ts` loads this module while it swaps `effect/Arbitrary`, so it reads that path only as a type.
 */
import type * as Arbitrary from "effect/Arbitrary";
import * as Effect from "effect/Effect";
import fc from "fast-check";
import { TestRunner } from "vitest";

import { SEED } from "./Seed.ts";

/** The running test's full name. Read as a check starts: later, another test may be the current one. */
const lawName = (): string => TestRunner.getCurrentTest()?.fullName ?? "a check outside a test";

/**
 * Straight to stderr, not `console`: Vitest gathers what `console` gets in the worker and sends it later, so a
 * worker that is stuck or killed in the search would lose it.
 */
const tell = (law: string, report: string): void => {
  process.stderr.write(`\nFirst failure of ${law}, before shrinking:\n${report}\n`);
};

/**
 * `effect/Arbitrary` with a `checkEffect` that writes the first failure. Effect gives no hook between that failure and
 * the search, so a failing check is two calls of the real one: the first stops at the failure, and the second, with the
 * caller's own search, gets the answers already known for the draws already run. A passing check is one call.
 */
export const withFirstFailure = (real: typeof Arbitrary): typeof Arbitrary => ({
  ...real,
  checkEffect: (self, property, options) => {
    // Nothing to wait for: these two end at the failure they are given or find.
    if (options?.replay !== undefined || options?.maxShrinks === 0) {
      return real.checkEffect(self, property, options);
    }

    return Effect.gen(function* () {
      const law = lawName();
      const seed = options?.seed ?? SEED;
      const first = yield* real.checkEffect(self, property, { ...options, seed, maxShrinks: 0 });

      if (first._tag !== "Falsified") return first;

      tell(law, real.formatCheckFailure(first) ?? "");

      const { failure, runs } = first;
      let run = 0;

      return yield* real.checkEffect(
        self,
        (value) => {
          run++;

          if (run < runs) return true;

          if (run > runs) return property(value);

          return failure._tag === "ReturnedFalse" ? false : Effect.fail(failure.error);
        },
        // One at a time, so the count above follows the draws. The result is the same at any concurrency.
        { ...options, seed, concurrency: 1 },
      );
    });
  },
});

/** What one run of a fast-check property answers: null when it passed, or a failure, which may be an `fc.pre` skip. */
type Outcome = fc.PreconditionFailure | fc.PropertyFailure | null;

/**
 * The fast-check plugin that writes each check's first failure. A plugin is not told the check's seed or path, so the
 * text says only what it knows: the case's place in the draws, which is fast-check's own path to it.
 */
export const firstFailure: fc.Plugin<unknown> = () => {
  const law = lawName();
  let run = -1;
  let told = false;

  const look = <A extends Outcome>(value: unknown, outcome: A): A => {
    if (told || outcome === null || fc.PreconditionFailure.isFailure(outcome)) return outcome;

    told = true;
    const { error } = outcome;
    tell(
      law,
      [
        `Counterexample: ${fc.stringify(value)}`,
        `Replay: path "${run}" with this law's own seed (${SEED} if it sets none) and the same examples. If the law sets a path, add ${run} to its last number.`,
        error instanceof Error ? (error.stack ?? String(error)) : fc.stringify(error),
      ].join("\n"),
    );

    return outcome;
  };

  return {
    decorateRun: (nested) => (value) => {
      run++;
      const outcome = nested(value);

      return outcome instanceof Promise
        ? outcome.then((settled) => look(value, settled))
        : look(value, outcome);
    },
  };
};
