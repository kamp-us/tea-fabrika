import { Schema } from "effect";

// The trial uses c1/m1 for simulated commits. Real commit IDs use the project's Git schema.
export const Commit = Schema.String.check(Schema.isPattern(/^[cm][0-9]+$/u))
  .pipe(Schema.brand("fabrika.commit"))
  .annotate({ identifier: "commit" });
export const Ticket = Schema.Int.check(Schema.isGreaterThan(0)).annotate({ identifier: "ticket" });
export const Agent = Schema.NonEmptyString.check(Schema.isPattern(/^@[^@\s]+$/u)).annotate({
  identifier: "agent",
});
export const Duration = Schema.String.annotate({ identifier: "duration" });
export const Text = Schema.String.annotate({ identifier: "text" });
export const Reason = Schema.Struct({ why: Text });

// Preserve provider fields in the brief and plan. Evidence checks in work.mjs
// compare the saved records, including fields the current trial does not use.
export const Plan = Schema.StructWithRest(
  Schema.Struct({
    version: Schema.String,
    scope: Schema.String,
    source: Schema.String,
    parts: Schema.Array(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).annotate({ identifier: "plan" });
export const Brief = Schema.StructWithRest(
  Schema.Struct({
    id: Ticket,
    opening: Schema.Int,
    revision: Schema.Int,
    requirement: Schema.String,
    assignee: Schema.NullOr(Schema.String),
    plan: Schema.NullOr(Plan),
    base: Schema.optionalKey(Schema.String),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
).annotate({ identifier: "brief" });
export const Worktree = Schema.NonEmptyString.pipe(Schema.brand("fabrika.worktree")).annotate({
  identifier: "worktree",
});
export const VerifiedWorktree = Schema.NonEmptyString.pipe(
  Schema.brand("fabrika.verified-worktree"),
).annotate({ identifier: "verified worktree" });
