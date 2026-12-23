import { StartRefused } from "@kalfa/kernel";
import { Redacted, Schema } from "effect";

import { BuildError } from "./BuildError.ts";

export class OpenFailed extends Schema.TaggedError<OpenFailed>()("OpenFailed", {
  reason: Schema.Literals(["access", "busy", "computer", "history", "program", "storage"]),
  cause: StartRefused.fields.cause,
}) {
  /** The reason, and what a build error may show. The cause itself stays hidden. */
  override get message(): string {
    const cause = this.cause && Redacted.value(this.cause);
    const shown = Schema.is(BuildError)(cause) ? cause.message : "";
    return `The project did not open: ${this.reason}.${shown && " " + shown}`;
  }
}

export const failed = (reason: OpenFailed["reason"]) => (cause: unknown) =>
  new OpenFailed({ reason, cause: Redacted.make(cause) });
