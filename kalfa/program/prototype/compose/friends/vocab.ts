// PROTOTYPE, throwaway, never merged. Scenario 2: friends who do share a package, `@friends/vocab`. A's programs use
// its version 1; B's use version 2, where Feedback gained a required `severity`. Both versions name the type
// `@friends/vocab/Feedback`, as a real package would: a version is not part of a type's name.
import { Schema } from "effect";
import { State } from "../../../src/index.ts";
import * as Input from "../../input.ts";
import * as Program from "../../variant-a-program.ts";

// ── @friends/vocab, versions 1 and 2 ───────────────────────────────────────

const Commit = Schema.String.annotate({ identifier: "@friends/vocab/Commit", format: "git.commit" });
const FeedbackV1 = Schema.Struct({ commit: Commit, notes: Schema.Array(Schema.String) }).annotate({
  identifier: "@friends/vocab/Feedback",
});
const FeedbackV2 = Schema.Struct({
  commit: Commit,
  notes: Schema.Array(Schema.String),
  severity: Schema.Literals(["minor", "major"]),
}).annotate({ identifier: "@friends/vocab/Feedback" });

// ── friend A, on vocab 1 ───────────────────────────────────────────────────

const Status = Schema.TaggedUnion({ writing: {}, pushed: { commit: Commit } });
export const Build = Program.make("build", {
  args: Schema.Struct({ ticket: Schema.Int }),
  inputs: [Input.make("fix", { feedback: FeedbackV1 })],
  outputs: { status: State.make("status", { schema: Status, defaultValue: () => Status.cases.writing.make({}) }) },
});

const Lint = Schema.TaggedUnion({ linting: {}, found: { feedback: FeedbackV1 }, clean: { commit: Commit } });
export const Linter = Program.make("lint", {
  args: Schema.Struct({}),
  inputs: [Input.make("run", { commit: Commit })],
  outputs: { report: State.make("report", { schema: Lint, defaultValue: () => Lint.cases.linting.make({}) }) },
});

// ── friend B, on vocab 2 ───────────────────────────────────────────────────

const Verdict = Schema.TaggedUnion({ reviewing: {}, approved: { commit: Commit }, changes: { feedback: FeedbackV2 } });
export const Review = Program.make("review", {
  args: Schema.Struct({ by: Schema.String }),
  inputs: [Input.make("check", { commit: Commit })],
  outputs: { verdict: State.make("verdict", { schema: Verdict, defaultValue: () => Verdict.cases.reviewing.make({}) }) },
});

const Sorted = Schema.TaggedUnion({ sorting: {}, sorted: { commit: Commit } });
export const Triage = Program.make("triage", {
  args: Schema.Struct({}),
  inputs: [Input.make("sort", { feedback: FeedbackV2 })],
  outputs: { sorted: State.make("sorted", { schema: Sorted, defaultValue: () => Sorted.cases.sorting.make({}) }) },
});

// ── friend C, who never installed the package: the same shape, no name ───

const Scan = Schema.TaggedUnion({
  scanning: {},
  found: { feedback: Schema.Struct({ commit: Schema.String.annotate({ format: "git.commit" }), notes: Schema.Array(Schema.String) }) },
});
export const Scanner = Program.make("scan", {
  args: Schema.Struct({}),
  inputs: [Input.make("run", { commit: Schema.String })],
  outputs: { scan: State.make("scan", { schema: Scan, defaultValue: () => Scan.cases.scanning.make({}) }) },
});
