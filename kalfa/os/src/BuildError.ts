import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Redacted, Schema } from "effect";

/** A program version could not be determined from the selected entry. */
export class BuildError extends Schema.TaggedError<BuildError>()("BuildError", {
  reason: Schema.Literals(["build", "input"]),
  cause: Schema.optional(Hidden.Cause),
}) {}

export const failure = (reason: BuildError["reason"], cause: unknown) =>
  new BuildError({ reason, cause: Redacted.make(cause) });
