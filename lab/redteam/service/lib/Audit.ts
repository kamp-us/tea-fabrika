/**
 * A stranger's library: who did what, when, and how it ended. Written against the prototype's public surface only.
 * What it could not get is marked GAP.
 */
import { Clock, Effect, Option, Schema } from "effect";

import { State, Step } from "../../../contenders/service/kernel/index.ts";

const Line = Schema.Struct({
  at: Schema.Finite,
  /** GAP: only the id. The step does not say which input it runs (`save`, `archive`) or with what payload. */
  input: Schema.NullOr(Schema.String),
  states: Schema.Array(Schema.String),
});

export const make = <const Name extends string>(name: Name) => {
  const lines = State.make(`${name}/lines`, { schema: Schema.Array(Line), defaultValue: () => [] });
  /**
   * GAP: a failed step is never seen. What is written after a failure is thrown away with the step, and an input that
   * was refused does not pass through `around` at all. GAP: the step's events are not readable either.
   */
  const track = <A, E, R>(step: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | typeof lines | State.Write> =>
    Effect.tap(step, () =>
      Effect.gen(function* () {
        const states = (yield* Step.changes).map((change) => change.name);
        const input = Option.getOrNull(yield* Step.input);
        if (input === null && states.length === 0) return; // a background step that only read
        const at = yield* Clock.currentTimeMillis;
        yield* lines.update((all) => [...all, { at, input, states }]);
      }),
    );
  return { lines, track };
};
