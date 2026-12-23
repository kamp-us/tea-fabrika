import { Context, Effect } from "effect";

/**
 * Runs this with these services and no others, or with none. A program's own code, such as that of an argument, then finds nothing of the
 * person, the room or the script that calls it.
 */
export const runsWith =
  (services: Context.Context<never> = Context.empty()) =>
  <A, E>(use: Effect.Effect<A, E>): Effect.Effect<A, E> =>
    Effect.updateContext(use, (): Context.Context<never> => services);
