// The same work for both implementations. Private to the builder.
import { Context, type Effect, Schema } from "effect";

import { Build } from "./Build.ts";

export const Attempt = Schema.Struct({ ...Build.args, notes: Schema.NullOr(Schema.String) });
export const Outcome = Schema.Union([
  Schema.TaggedStruct("pushed", Build.events.pushed.fields),
  Schema.TaggedStruct("stuck", Build.events.stuck.fields),
]);
export const Work =
  Context.Service<(attempt: typeof Attempt.Type) => Effect.Effect<typeof Outcome.Type>>(
    "prototype/work",
  );
