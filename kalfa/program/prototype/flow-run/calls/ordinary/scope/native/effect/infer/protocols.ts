import { Context, Effect, Schema } from "effect";

import type { Actor } from "../native.ts";

// Each export is a reusable operation. Its service identifier carries the same literal key
// used to find its data. The runtime service simulates accepting a request.
const operation = <const P extends string, const Op extends string, I extends Schema.Top>(
  protocol: P,
  input: Op,
  payload: I,
  event: string,
  fields: Schema.Top,
) => {
  const role = "changes";
  const id = `${role}.${input}/${protocol}` as const;
  const service = Context.Service<Actor<typeof role, Op, P>, (p: I["Type"]) => Effect.Effect<void>>(
    id,
  );
  const call = (p: I["Type"]) => service.use((send) => send(p));
  const data = {
    role,
    protocol,
    operation: input,
    input: Schema.toJsonSchemaDocument(payload),
    event,
    result: Schema.toJsonSchemaDocument(fields),
    continuing: true,
  };
  return { service, call, data };
};

const Request = Schema.Struct({ request: Schema.Int });
export const Commits = operation(
  "commits",
  "watch",
  Request,
  "pushed",
  Schema.Struct({ commit: Schema.String }),
);
export const Branches = operation(
  "branches",
  "watch",
  Request,
  "pushed",
  Schema.Struct({ branch: Schema.String }),
);
export const Reviews = operation(
  "reviews",
  "watch_reviews",
  Request,
  "reviewed",
  Schema.Struct({ approved: Schema.Boolean }),
);
