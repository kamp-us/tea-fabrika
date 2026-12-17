import { expect, it } from "@effect/vitest";
import * as GitHub from "@kalfa/github";
import { Cause, Redacted, Schema } from "effect";

import { objectError, readError, writeError } from "./Client.ts";

for (const [label, convert, tag] of [
  ["read", readError, "HostUnreadable"],
  ["unreachable object creation", objectError, "HostUnreadable"],
  ["caller-visible write", writeError, "WriteMayHaveApplied"],
] as const) {
  it.prop(
    `a GraphQL reason at the REST ${label} boundary maps to ${tag} and keeps the original hidden`,
    { text: Schema.String },
    ({ text }) => {
      const marker = `mock-reply-text-${text}`;
      const original = GitHub.GitHubError.make({
        operation: "Unexpected",
        reason: GitHub.GraphQLErrors.make({ errors: [{ message: marker }] }),
      });
      const converted = convert(original);

      expect(converted._tag).toBe(tag);
      expect(Redacted.isRedacted(converted.cause)).toBe(true);
      expect(converted.cause === undefined ? undefined : Redacted.value(converted.cause)).toBe(
        original,
      );
      const [rendered] = Cause.prettyErrors(Cause.fail(converted), { includeCauseInStack: true });
      expect(rendered?.stack ?? rendered?.message).not.toContain("mock-reply-text-");
    },
  );
}
