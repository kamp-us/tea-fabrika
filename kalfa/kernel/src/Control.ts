import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Process, Program } from "@kalfa/program";
import { Context, Effect, Redacted, Schema } from "effect";

import { RoomId } from "./Tree.ts";

export const ControlRequest = Schema.Struct({
  local: Program.DeliveryId,
  to: Schema.Struct({
    name: Process.Name,
    id: Process.Id,
    pid: Process.Pid,
    room: RoomId,
    computer: Process.Place,
  }),
  action: Schema.Literals(["stop", "kill"]),
  confirmation: Schema.NonEmptyString,
});
export type ControlRequest = typeof ControlRequest.Type;

export const ControlOutcome = Schema.TaggedUnion({
  accepted: { entry: Schema.NonEmptyString, revision: Schema.Int, position: Schema.Int },
  refused: { reason: Schema.Literals(["NoProcess", "denied"]) },
  confirmationRequired: {},
});
export type ControlOutcome = typeof ControlOutcome.Type;

export class ControlFailed extends Schema.TaggedError<ControlFailed>()("ControlFailed", {
  reason: Schema.Literals(["invalid", "unauthenticated", "conflict", "unavailable"]),
  cause: Schema.optional(Hidden.Cause),
}) {}

export class ControlDoor extends Context.Service<
  ControlDoor,
  {
    readonly submit: (request: ControlRequest) => Effect.Effect<ControlOutcome, ControlFailed>;
  }
>()("@kalfa/kernel/ControlDoor") {}

const read = Schema.decodeUnknownEffect(ControlRequest, { onExcessProperty: "error" });
export const control = Effect.fn("kernel.control")(function* (input: ControlRequest) {
  const request = yield* read(input).pipe(
    Effect.mapError(
      (cause) => new ControlFailed({ reason: "invalid", cause: Redacted.make(cause) }),
    ),
  );
  Object.freeze(request.to);
  return yield* (yield* ControlDoor).submit(Object.freeze(request));
});
