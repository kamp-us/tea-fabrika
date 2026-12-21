import { Context, type Effect, Schema } from "effect";

import { DeliveryId } from "../Step.ts";
import { Id, Name } from "./schemas.ts";
import { Event } from "./step.ts";

const Step = Schema.Struct({
  id: Id,
  owner: Schema.optionalKey(Id),
  name: Schema.NonEmptyString,
  program: Schema.NonEmptyString,
  version: Schema.NonEmptyString,
  worked: Schema.Boolean,
  activity: Schema.Literals(["starting", "idle", "working", "ended"]),
  outputs: Schema.Json,
  latest: Schema.optionalKey(Event),
  ending: Schema.optionalKey(Event),
});
const occurrence = { source: Id, occurrence: Schema.NonEmptyString };
const Change = Schema.TaggedUnion({
  event: { ...occurrence, event: Event },
  work: occurrence,
  route: {
    ...occurrence,
    cause: Schema.NonEmptyString,
    route: Schema.NonEmptyString,
    destination: Schema.optionalKey(Id),
    branch: Schema.Literals(["take", "otherwise", "refill", "input"]),
    reason: Schema.Literals(["matched", "remaining", "exhausted", "refill", "input"]),
    stage: Schema.Literals(["chosen", "accepted", "taken", "skipped"]),
  },
});
const follow = { id: DeliveryId, target: Id };
/** A stable follow id and target, with the last accepted position on subsequent reads. */
export const FollowRequest = Schema.TaggedUnion({
  open: { ...follow, name: Name },
  next: { ...follow, after: DeliveryId },
  leave: follow,
});
const picture = {
  ...follow,
  through: DeliveryId,
  steps: Schema.Array(Step),
  changes: Schema.Array(Change),
};
/** Replace the whole picture. Only changes after the opening can start reactions. */
export const FollowReply = Schema.TaggedUnion({
  opened: picture,
  updated: picture,
  finished: picture,
  ended: { ...follow, reason: Schema.Literals(["left", "access", "history"]) },
});
const contract = {
  role: "observer",
  path: ["bin", "runner"],
  operation: "follow",
  version: "1",
  input: FollowRequest,
  answer: FollowReply,
  events: {},
};
/** The host binds the observing process and the sender of its work input. */
export class Follow extends Context.Service<
  Follow,
  {
    readonly contract: typeof contract;
    readonly call: (input: typeof FollowRequest.Type) => Effect.Effect<typeof FollowReply.Type>;
  }
>()("@kalfa/program/Follow") {
  static readonly contract = contract;
}
