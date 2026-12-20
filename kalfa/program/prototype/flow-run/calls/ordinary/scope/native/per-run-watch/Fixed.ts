// The public declaration entry. This example models only the watch on a saved PR.
import { Duration } from "effect";

import * as Program from "./program.ts";
import { ReviewWatch } from "./ReviewWatch.ts";

export const CurrentPullRequest = ReviewWatch.forRole("changes", {
  maxAge: Duration.minutes(5),
});

export const ChangeRequest = Program.make("changerequest", {
  args: {},
  inputs: {},
  events: ReviewWatch.events,
  outputs: {},
});
