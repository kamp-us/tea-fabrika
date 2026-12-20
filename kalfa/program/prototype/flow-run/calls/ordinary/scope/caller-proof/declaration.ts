// Throwaway TypeScript alternative to changerequest.fab. Neither version selects a listener.
import { Schema } from "effect";

import { Ready, watchReviews } from "../native/effect/declaration.ts";
import { actor, native } from "../native/effect/native.ts";

export const watchPushes = actor("changes", {
  operation: "watch",
  id: "pushes.v1",
  input: Ready,
  event: "pushed",
  result: Schema.Struct({ request: Schema.Int, head: Schema.String }),
  continuing: true,
});

export const before = native("changerequest", Ready, watchPushes);
export const after = native("changerequest", Ready, watchPushes, watchReviews);
