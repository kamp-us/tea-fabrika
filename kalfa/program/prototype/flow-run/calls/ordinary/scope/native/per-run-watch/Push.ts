// Throwaway #3764. Only the part of native push that asks for this run's
// review watch. The enduring changerequest has its own start and mailbox.
import { Schema } from "effect";

import * as Program from "./program.ts";
import { ReviewWatch } from "./ReviewWatch.ts";

export const Push = Program.make("push", {
  args: { reviewMaxAge: Schema.Duration },
  inputs: {},
  events: {},
  outputs: {},
});

export const ThroughWriter = ReviewWatch.forRole("changes", {
  maxAge: Push.args.reviewMaxAge,
});
