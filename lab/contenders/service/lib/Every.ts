/**
 * "Every so often", across restarts. Written against the public surface only: one state that holds when it last
 * fired, and a fiber that sleeps on the Clock and then makes one step through `Process.Self`.
 */
import { Clock, Duration, Effect, Schema } from "effect";

import { Process, State } from "../kernel/index.ts";

export const make = <const Name extends string, R>(
  name: Name,
  interval: Duration.Input,
  step: Effect.Effect<void, never, R>,
) => {
  const last = State.make(`${name}/last`, { schema: Schema.Finite, defaultValue: () => 0 });
  const every = Duration.toMillis(Duration.fromInputUnsafe(interval));
  /** Goes in the program's `background`. A tick missed while the process was down fires once, not once per miss. */
  const fiber = Effect.gen(function* () {
    const self = yield* Process.Self;
    while (true) {
      const due = (yield* self.run(last)) + every;
      const now = yield* Clock.currentTimeMillis;
      if (now < due) yield* Effect.sleep(due - now);
      else yield* self.run(Effect.andThen(last.set(now), step)); // the tick and its time are one save
    }
  });
  return { last, fiber };
};
