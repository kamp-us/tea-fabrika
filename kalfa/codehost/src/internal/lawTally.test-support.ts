/**
 * The tally of the shared laws that ran: each suite of the shared laws records a law's id under the suite's name when the law finishes, and a runner's
 * own file checks that every one of them ran. `CodeHostTest.test-support.ts` re-exports `lawsRun`; `recordLaw` stays inside the package.
 */
import { Effect } from "effect";

/** The laws that finished a run, by the name the suite was given. */
const finished = new Map<string, Set<string>>();

/** Records that the law `id` of the suite named `name` ran to its end. */
export const recordLaw = (name: string) => (id: string) =>
  Effect.sync(() => {
    finished.set(name, (finished.get(name) ?? new Set<string>()).add(id));
  });

/** The ids of the laws of the suite named `name` that have run to their end, in order. */
export const lawsRun = (name: string): ReadonlyArray<string> =>
  [...(finished.get(name) ?? [])].toSorted();
