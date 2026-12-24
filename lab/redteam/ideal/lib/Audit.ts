/**
 * A stranger's library: who changed a state, when it was which step, and the value it had. Reads `Step.history` only.
 * The public surface gives patches and no way to apply one, so this file imports upstream `JsonPatch` and must know the
 * kernel's private `{ v: value }` wrapping, and folds the whole journal to say one value.
 */
import { Effect, JsonPatch, Schema } from "effect";
import { type State, Step } from "../../../contenders/ideal/kalfa/index.ts";

export interface Entry {
  readonly step: number;
  readonly input: string;
  readonly value: Schema.Json | undefined;
}

/** Every value one state ever had, oldest first. Encoded: the state's old schemas are gone, so nothing can decode them. */
export const trail = (state: State.Any): Effect.Effect<ReadonlyArray<Entry>, never, Step.Reads> =>
  Effect.map(Step.history, (steps) => {
    const entries: Array<Entry> = [];
    let value: Schema.Json = {};
    for (const step of steps)
      for (const write of step.writes)
        if (write.state === state.name) {
          value = JsonPatch.apply(write.forward as JsonPatch.JsonPatch, value);
          entries.push({ step: step.seq, input: step.input, value: (value as { readonly v?: Schema.Json }).v });
        }
    return entries;
  });
