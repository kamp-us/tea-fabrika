/**
 * Sequence: ids that are never reused and survive a restart. It is written as a stranger would, on the public surface
 * alone. The caller names the state, because today a library cannot build a state name out of a parameter in a way the
 * types accept (see `test/types.ts`, "a library cannot name a state for its caller").
 */
import { State } from "@kalfa/program";
import { Effect, Schema } from "effect";

/** The options a caller hands to `State.make` beside its own literal name. */
export const last = { schema: Schema.Int, defaultValue: () => 0 };

export interface Sequence<Name extends string> {
  /** Gives the next id. It is kept with the step, so a step that fails gives no id away. */
  readonly next: Effect.Effect<number, never, State.State<Name, number> | State.Write>;
  readonly state: State.State<Name, number>;
}

export const make = <Name extends string>(state: State.State<Name, number>): Sequence<Name> => ({
  state,
  next: Effect.gen(function* () {
    const id = (yield* state) + 1;
    yield* state.set(id);
    return id;
  }),
});
