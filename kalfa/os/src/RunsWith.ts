import { Context, Effect } from "effect";

/**
 * Runs this with these services and no others, or with none. The effects of a program's own code, such as those that read an argument, then
 * run without the services of the person, the room or the script that calls it. What they leave to clean up runs right after, with the same
 * services. The plain checks of a schema can still see the caller's.
 */
export const runsWith =
  (services: Context.Context<never> = Context.empty()) =>
  <A, E>(use: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.updateContext(Effect.scoped(use), (): Context.Context<never> => services);
