/**
 * Audit, a library that knows the kernel and nothing else: it keeps one line for every step that changed a state or
 * said an event. With `limit`, it refuses a step when its trail is full, as a library with a quota would.
 */
import { Effect, Schema } from "effect";

import { State, Step } from "../../../candidates/joined/kalfa/index.ts";

export const Entry = Schema.Struct({
  at: Schema.Number,
  name: Schema.String,
  states: Schema.Array(Schema.String),
});
export const Trail = Schema.Array(Entry);
/** A test sets this to make the library's watcher die, as a bug in it would. */
export const fault = { die: false };

export const make = (name = "audit", { limit }: { readonly limit?: number } = {}) =>
  State.library(
    name,
    `Audit.make("${name}")`,
    Effect.gen(function* () {
      const trail = yield* State.make(`${name}/trail`, {
        schema: Trail,
        defaultValue: () => [],
        reversible: false,
      });
      yield* Step.after(
        `${name}/write`,
        Effect.fnUntraced(function* (step) {
          if (fault.die) return yield* Effect.die(new Error(`${name}: a bug in the library`));
          if (step.changes.length === 0 && step.events.length === 0) return;
          const all = yield* State.get(trail);
          if (limit !== undefined && all.length >= limit)
            return yield* new Step.StepRefused({ reason: `${name}: the trail is full` });
          yield* State.set(trail, [
            ...all,
            {
              at: step.at,
              name: step.name,
              states: step.changes.map(({ state }) => state).toSorted(),
            },
          ]);
        }),
      );
      return { trail: State.get(trail) };
    }),
  );
