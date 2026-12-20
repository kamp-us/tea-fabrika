// The public declaration is the same for every run.
import { Schema } from "effect";

import * as Program from "./program.ts";
import { ReviewWatch } from "./ReviewWatch.ts";

export const ChangeRequest = Program.make("changerequest", {
  args: { reviewMaxAge: Schema.Duration },
  inputs: {},
  events: ReviewWatch.events,
  outputs: {},
});

export const CurrentPullRequest = ReviewWatch.forRole("changes", {
  maxAge: ChangeRequest.args.reviewMaxAge,
});
