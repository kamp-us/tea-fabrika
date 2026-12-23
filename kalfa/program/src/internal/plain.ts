import { Effect } from "effect";

/** Runs plain code of a program, such as a schema's checks, with no services around it. What it throws is thrown here. */
export const runsPlain = <A>(use: () => A): A => Effect.runSync(Effect.sync(use));
