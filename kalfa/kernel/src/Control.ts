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

export const PauseTarget = Schema.Struct({
  /** What a person typed: the name of a step in its room, or of a process. A step can have a name that no process can. */
  name: Schema.NonEmptyString,
  to: Schema.Struct({ name: Process.Name, id: Process.Id, room: RoomId, computer: Process.Place }),
});
const pauseFields = { ...PauseTarget.fields, local: Program.DeliveryId };
export const PauseRequest = Schema.TaggedUnion({ pause: pauseFields, resume: pauseFields });
export type PauseRequest = typeof PauseRequest.Type;
export const JobChoice = Schema.TaggedUnion({
  ask: {},
  fresh: {},
  answer: { question: Schema.NonEmptyString },
});
export const JobRequest = Schema.TaggedStruct("job", {
  ...pauseFields,
  action: ControlRequest.fields.action,
  choice: JobChoice,
});
export type JobRequest = typeof JobRequest.Type;
/** One typed input. When a question waits at that input, `question` says which one it answers, and what its person had read. */
export const AnswerRequest = Schema.TaggedStruct("answer", {
  ...pauseFields,
  input: Schema.Struct({ _tag: Schema.NonEmptyString, data: Schema.Json }),
  question: Schema.optionalKey(Schema.NonEmptyString),
});
export type AnswerRequest = typeof AnswerRequest.Type;
export const ProcessControl = Schema.Union([ControlRequest, PauseRequest, JobRequest]);
export type ProcessControl = typeof ProcessControl.Type;

const Question = Schema.Struct({
  id: Schema.NonEmptyString,
  line: Schema.NonEmptyString,
  details: Schema.NonEmptyArray(Schema.NonEmptyString),
});
const Receipt = {
  actor: Schema.optionalKey(Schema.NonEmptyString),
  risks: Schema.optionalKey(Schema.Array(Schema.NonEmptyString)),
  entry: Schema.NonEmptyString,
  position: Schema.Int,
  revision: Schema.Int,
  action: Schema.Literals(["stop", "kill"]),
  name: Schema.NonEmptyString,
};
export const ControlOutcome = Schema.TaggedUnion({
  accepted: { entry: Schema.NonEmptyString, revision: Schema.Int, position: Schema.Int },
  refused: { reason: Schema.Literals(["NoProcess", "denied"]) },
  confirmationRequired: { question: Schema.optionalKey(Question) },
  ending: Receipt,
  ended: Receipt,
});
export type ControlOutcome = typeof ControlOutcome.Type;

export class ControlFailed extends Schema.TaggedError<ControlFailed>()("ControlFailed", {
  reason: Schema.Literals(["invalid", "unauthenticated", "conflict", "unavailable"]),
  cause: Schema.optional(Hidden.Cause),
}) {}

export class ControlDoor extends Context.Service<
  ControlDoor,
  {
    readonly submit: (request: ProcessControl) => Effect.Effect<ControlOutcome, ControlFailed>;
  }
>()("@kalfa/kernel/ControlDoor") {}

const read = Schema.decodeUnknownEffect(ProcessControl, { onExcessProperty: "error" });
export const control = Effect.fn("kernel.control")(function* (input: ProcessControl) {
  const request = yield* read(input).pipe(
    Effect.mapError(
      (cause) => new ControlFailed({ reason: "invalid", cause: Redacted.make(cause) }),
    ),
  );
  Object.freeze(request.to);
  if ("choice" in request) Object.freeze(request.choice);
  return yield* (yield* ControlDoor).submit(Object.freeze(request));
});
