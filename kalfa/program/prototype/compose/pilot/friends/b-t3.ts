// PROTOTYPE, throwaway, never merged. Friend B's programs, in B's own package (TypeScript, Effect). B names a commit
// `commit`, keeps review comments as structured items, and calls a branch `head`, the way GitHub's API does.
import { Schema } from "effect";
import { State } from "../../../../src/index.ts";
import * as Input from "../../../input.ts";
import * as Program from "../../../variant-a-program.ts";

const Sha = Schema.String.annotate({ format: "git.commit" });
const Branch = Schema.String.annotate({ format: "git.branch" });
const Path = Schema.String.annotate({ format: "path" });

const Comment = Schema.Struct({ file: Path, line: Schema.Int, text: Schema.String });

const Verdict = Schema.TaggedUnion({
  reviewing: {},
  approved: { commit: Sha },
  changes: { commit: Sha, comments: Schema.Array(Comment), level: Schema.Literals(["minor", "major", "blocking"]) },
});

export const Review = Program.make("review", {
  args: Schema.Struct({ by: Schema.String }),
  inputs: [Input.make("check", { commit: Sha, title: Schema.optionalKey(Schema.String) }), Input.make("drop", { commit: Sha })],
  outputs: { verdict: State.make("verdict", { schema: Verdict, defaultValue: () => Verdict.cases.reviewing.make({}) }) },
});

const Deployed = Schema.TaggedUnion({
  deploying: {},
  live: { url: Schema.String.annotate({ format: "uri" }) },
  failed: { reason: Schema.String },
});

export const Deploy = Program.make("deploy", {
  args: Schema.Struct({}),
  inputs: [Input.make("ship", { head: Branch })],
  outputs: { state: State.make("state", { schema: Deployed, defaultValue: () => Deployed.cases.deploying.make({}) }) },
});

// Scenario 6: the same deploy, with the branch as an Effect brand instead of a `format`. JSON Schema drops brands.
export const DeployBranded = Program.make("deploy", {
  args: Schema.Struct({}),
  inputs: [Input.make("ship", { head: Schema.String.pipe(Schema.brand("Branch")) })],
  outputs: { state: State.make("state", { schema: Deployed, defaultValue: () => Deployed.cases.deploying.make({}) }) },
});

// ── version 2.0.0 of review (scenario 5): `commit` is now `sha`, a new answer `blocked`, and a new level `nit` ──

const VerdictV2 = Schema.TaggedUnion({
  reviewing: {},
  approved: { sha: Sha, note: Schema.optionalKey(Schema.String) },
  changes: {
    sha: Sha,
    comments: Schema.Array(Comment),
    level: Schema.Literals(["nit", "minor", "major", "blocking"]),
  },
  blocked: { sha: Sha, reason: Schema.String },
});

export const ReviewV2 = Program.make("review", {
  args: Schema.Struct({ by: Schema.String }),
  inputs: [Input.make("check", { sha: Sha, title: Schema.optionalKey(Schema.String) })],
  outputs: { verdict: State.make("verdict", { schema: VerdictV2, defaultValue: () => VerdictV2.cases.reviewing.make({}) }) },
});
