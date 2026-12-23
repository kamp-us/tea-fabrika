import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Redacted, Schema } from "effect";

/** Kalfa's own files changed after this process loaded them. It quotes no value, so its words may be shown. */
export class SourceChanged extends Error {
  override readonly message =
    "Kalfa's own files changed after this process loaded them. Start it again.";
}

/** A program version could not be determined from the selected entry. */
export class BuildError extends Schema.TaggedError<BuildError>()("BuildError", {
  reason: Schema.Literals(["build", "input"]),
  cause: Schema.optional(Hidden.Cause),
}) {
  /** The one cause that is safe to show. Every other one may quote a file, so it stays hidden. */
  override get message(): string {
    const cause = this.cause && Redacted.value(this.cause);
    return cause instanceof SourceChanged ? cause.message : "";
  }
}

export const failure = (reason: BuildError["reason"], cause: unknown) =>
  new BuildError({ reason, cause: Redacted.make(cause) });
