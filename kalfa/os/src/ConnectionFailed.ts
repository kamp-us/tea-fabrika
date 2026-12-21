import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Schema } from "effect";

export class ConnectionFailed extends Schema.TaggedError<ConnectionFailed>()("ConnectionFailed", {
  reason: Schema.Literals(["file", "trust", "access", "temporary", "storage", "unknown"]),
  cause: Schema.optional(Hidden.Cause),
}) {}
