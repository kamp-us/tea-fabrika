import { StartRefused } from "@kalfa/kernel";
import { Redacted, Schema } from "effect";

export class OpenFailed extends Schema.TaggedError<OpenFailed>()("OpenFailed", {
  reason: Schema.Literals(["access", "busy", "computer", "history", "program", "storage"]),
  cause: StartRefused.fields.cause,
}) {}

export const failed = (reason: OpenFailed["reason"]) => (cause: unknown) =>
  new OpenFailed({ reason, cause: Redacted.make(cause) });
