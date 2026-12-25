/** What every undo library here says, so that the tests can ask all of them the same questions. */
import { Schema } from "effect";

import { Step } from "../../../../../../candidates/joined/kalfa/index.ts";

const Cannot = { of: Schema.String, state: Schema.String, reason: Schema.String };
export const events = {
  undone: { of: Schema.String },
  redone: { of: Schema.String },
  nothingToUndo: {},
  nothingToRedo: {},
  cannotUndo: Cannot,
  cannotRedo: Cannot,
};
export const say = (tag: keyof typeof events, event: Schema.Json = {}) =>
  Step.CurrentStep.use((step) => step.emit(tag, event));
