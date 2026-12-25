/**
 * Effect's own `KeyValueStore`, kept in one state of the kernel. A library written against `KeyValueStore`, knowing
 * nothing of Kalfa, then writes inside the author's step: its writes are kept with the step or not at all.
 *
 * The cast below is the whole finding in one line. `KeyValueStore` says its operations need nothing (`R = never`). The
 * kernel's writes need the running step. So the type cannot say "only inside a step", and a write from anywhere else
 * dies at run time.
 */
import { Effect, Schema } from "effect";
import { KeyValueStore } from "effect/persistence";

import { State, type Step } from "../../../candidates/joined/kalfa/index.ts";

export const make = (name: string) =>
  State.library(
    name,
    `Kv.make("${name}")`,
    Effect.gen(function* () {
      const entries = yield* State.make(`${name}/entries`, {
        schema: Schema.Record(Schema.String, Schema.String),
        defaultValue: () => ({}),
      });
      const inside = <A>(
        effect: Effect.Effect<A, never, Step.CurrentStep | State.CurrentProcess>,
      ) => effect as Effect.Effect<A>;
      const store = KeyValueStore.makeStringOnly({
        get: (key) => inside(Effect.map(State.get(entries), (all) => all[key])),
        set: (key, value) => inside(State.update(entries, (all) => ({ ...all, [key]: value }))),
        remove: (key) => inside(State.update(entries, ({ [key]: _, ...rest }) => rest)),
        clear: inside(State.set(entries, {})),
        size: inside(Effect.map(State.get(entries), (all) => Object.keys(all).length)),
        keys: inside(Effect.map(State.get(entries), (all) => Object.keys(all))),
      });
      return { store, state: entries };
    }),
  );
