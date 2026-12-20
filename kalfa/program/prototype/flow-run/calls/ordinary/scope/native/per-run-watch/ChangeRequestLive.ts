// Loaded after preflight. This watch starts once the host has saved the PR.
import { Effect } from "effect";

import { ChangeRequest, CurrentPullRequest } from "./ChangeRequest.ts";

export const ChangeRequestLive = ChangeRequest.toLayer(
  Effect.gen(function* () {
    const pr = yield* CurrentPullRequest;
    return ChangeRequest.of(() =>
      Effect.gen(function* () {
        yield* pr.watchReviews;
        return {};
      }),
    );
  }),
);
