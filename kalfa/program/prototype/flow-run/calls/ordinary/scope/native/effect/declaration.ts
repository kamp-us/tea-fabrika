// This file can be read without loading the handler or choosing a provider.
import { Schema } from "effect";

import { actor, native } from "./native.ts";

export const Ready = Schema.Struct({ request: Schema.Int });
export const ReviewUpdates = {
  id: "review-updates.v1",
  operation: "watch_reviews",
  input: Schema.Struct({ request: Schema.Int }),
  event: "reviewed",
  result: Schema.Struct({ request: Schema.Int, approved: Schema.Boolean }),
  continuing: true,
} as const;

export const watchReviews = actor("changes", ReviewUpdates);
export const watchRequest = native("watch_request", Ready, watchReviews);
