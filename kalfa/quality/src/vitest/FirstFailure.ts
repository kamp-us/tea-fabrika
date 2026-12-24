/**
 * Writes a law's first failure to stderr, with what replays it, before the engine looks for a smaller case. That
 * search can outlast the law's time limit, and then Vitest shows only the timeout. `Setup.ts` turns on one half for
 * each property engine. The search itself, its result and the draws stay as they are.
 *
 * `Setup.ts` loads this module while it swaps `effect/Arbitrary`, so it reads that path only as a type.
 */
import { inspect } from "node:util";

import type * as Arbitrary from "effect/Arbitrary";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import fc from "fast-check";
import { TestRunner } from "vitest";

import { SEED } from "./Seed.ts";

/**
 * The running test's full name. Read as a check starts: later, another test may be the current one. Vitest keeps one
 * current test, so property laws that run concurrently can all get the name of the one started last.
 */
const lawName = (): string => TestRunner.getCurrentTest()?.fullName ?? "a check outside a test";

/**
 * Straight to stderr, not `console`: Vitest gathers what `console` gets in the worker and sends it later, so a
 * worker that is stuck or killed in the search would lose it.
 */
const tell = (law: string, report: string): void => {
  process.stderr.write(`\nFirst failure of ${law}, before shrinking:\n${report}\n`);
};

/** What `print` gives, or `instead`: an error can run its own code as it is printed, and that must not end the law. */
const attempt = (print: () => string, instead: string): string => {
  try {
    return print();
  } catch {
    return instead;
  }
};

/**
 * How many levels of an error are printed: enough for a chain of six causes. It is finite because `inspect` prints a
 * shared object again on every path to it, all inside the law's time limit: 25 levels with four keys each to one next
 * object are 134 MB and 1.7 s with no limit, and 85 KB in 8 ms at six.
 */
const DEPTH = 6;

const NOT_PRINTED = "(its own printing throws)";

/**
 * What `fault` holds: causes, fields and gathered errors. An Effect error leaves its stack out of its own printed form,
 * so the stack goes first where that form lacks it.
 */
const whole = (fault: unknown): string => {
  const text = attempt(() => inspect(fault, { depth: DEPTH }), NOT_PRINTED);
  const stack = attempt(
    () => (fault instanceof Error ? String(fault.stack ?? "") : ""),
    NOT_PRINTED,
  );
  const [headline = ""] = stack.split("\n", 1);

  return text.startsWith(headline) ? text : `${stack}\n${text}`;
};

/** The faults in an Effect check's failure: `@effect/vitest` hands over a `Cause`, other callers the bare error. */
const faultsOf = (error: unknown): ReadonlyArray<unknown> =>
  Cause.isCause(error)
    ? error.reasons.flatMap((reason) => {
        if (Cause.isFailReason(reason)) return [reason.error];

        return Cause.isDieReason(reason) ? [reason.defect] : [];
      })
    : [error];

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

      const { failure, runs } = first;
      // Effect's own text leaves out an error's fields and the errors it gathers, so each fault follows it whole.
      const faults = failure._tag === "ReturnedFalse" ? [] : faultsOf(failure.error);
      const report = attempt(
        () => real.formatCheckFailure(first) ?? "",
        `Shrunk input: ${attempt(() => inspect(first.initialInput), NOT_PRINTED)}\nReplay: ${first.replay}`,
      );
      tell(law, [report, ...faults.map(whole)].join("\n"));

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
    tell(
      law,
      [
        `Counterexample: ${attempt(() => fc.stringify(value), NOT_PRINTED)}`,
        `Replay: path "${run}" with this law's own seed (${SEED} if it sets none) and the same examples. If the law sets a path, add ${run} to its last number.`,
        whole(outcome.error),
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
