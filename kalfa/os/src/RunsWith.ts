import { Context, Effect } from "effect";

/**
 * Runs this with these services and no others, or with none. The effects of a program's own code, such as those that read an argument, then
 * run without the services of the person, the room or the script that calls it. What they leave to clean up runs right after, with the same
 * services. It takes a function, since a schema runs its plain checks as soon as it is asked to read or write.
 */
export const runsWith =
  (services: Context.Context<never> = Context.empty()) =>
  <A, E>(use: () => Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.updateContext(
      Effect.scoped(Effect.suspend(use)),
      (): Context.Context<never> => services,
    );

/** Runs plain code of a program, such as a schema's checks, with no services around it. What it throws is thrown here. */
export const runsPlain = <A>(use: () => A): A => Effect.runSync(Effect.sync(use));
