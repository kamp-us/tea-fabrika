// How many textures a drawn law of `@kalfa/ledger` checks, and under which seed: every law in the package takes its options here.
import { type Runs, runsFor } from "@kalfa/quality/vitest";

/** The shared seed: a fixed seed makes a red run repeat. */
const SEED = 119120;

/**
 * The options a drawn law runs under: this run's count of `runs` (`fast` on a pull request and the merge queue, `full` on
 * main's scheduled run), the one seed, and the law's timeout when it gives one.
 */
export const draw = (runs: Runs, timeout?: number) => ({
  arbitrary: { runs: runsFor(runs), seed: SEED },
  ...(timeout === undefined ? {} : { timeout }),
});
