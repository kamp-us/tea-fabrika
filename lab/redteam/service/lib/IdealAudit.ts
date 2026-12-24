/** The same library on the "ideal" prototype, where the write set is a value in the history: nothing to wrap or store. */
import { Effect } from "effect";

import { Step } from "../../../contenders/ideal/kalfa/index.ts";

export const lines = Effect.map(Step.history, (steps) =>
  steps.map((step) => ({ input: step.input, id: step.id, payload: step.payload, states: step.writes.map((write) => write.state), events: step.events, failed: step.failed })),
);
