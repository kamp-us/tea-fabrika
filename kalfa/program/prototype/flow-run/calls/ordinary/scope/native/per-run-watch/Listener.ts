import * as Program from "./program.ts";
import { ReviewWatch } from "./ReviewWatch.ts";

export const Listener = Program.make("listener", {
  args: { minRefreshInterval: ReviewWatch.minRefreshInterval },
  inputs: ReviewWatch.inputs,
  events: ReviewWatch.events,
  outputs: {},
});
