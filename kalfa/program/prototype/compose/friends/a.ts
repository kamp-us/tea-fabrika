// PROTOTYPE, throwaway, never merged. Friend A's programs, in A's own package (TypeScript, Effect). A names a commit
// `head` and money in dollars. A never imports anything from B or C.
import { Schema } from "effect";
import { State } from "../../../src/index.ts";
import * as Input from "../../input.ts";
import * as Program from "../../variant-a-program.ts";

const Commit = Schema.String.annotate({ format: "git.commit" });
const Usd = Schema.Finite.annotate({ format: "money.usd" });

const Status = Schema.TaggedUnion({
  writing: {},
  pushed: { head: Commit, spent: Usd },
  stuck: { reason: Schema.String },
});

export const Build = Program.make("build", {
  args: Schema.Struct({ ticket: Schema.Int }),
  inputs: [
    Input.make("fix", {
      head: Commit,
      notes: Schema.Array(Schema.String),
      urgency: Schema.optionalKey(Schema.Literals(["low", "high"])),
    }),
  ],
  outputs: { status: State.make("status", { schema: Status, defaultValue: () => Status.cases.writing.make({}) }) },
});

const Merged = Schema.TaggedUnion({ waiting: {}, merged: { head: Commit } });

export const Merge = Program.make("merge", {
  args: Schema.Struct({}),
  inputs: [Input.make("go", { head: Commit })],
  outputs: { merged: State.make("merged", { schema: Merged, defaultValue: () => Merged.cases.waiting.make({}) }) },
});

// A person: asked a question, answers yes or no.
const Answer = Schema.TaggedUnion({ waiting: {}, yes: {}, no: {} });

export const Ask = Program.make("ask", {
  args: Schema.Struct({ who: Schema.String }),
  inputs: [Input.make("question", { text: Schema.String })],
  outputs: { answer: State.make("answer", { schema: Answer, defaultValue: () => Answer.cases.waiting.make({}) }) },
});

// Scenario 1, one author: A's own test runner. A made `head` optional on `failed`, since tests can fail before checkout.
const Result = Schema.TaggedUnion({
  running: {},
  passed: { head: Commit },
  failed: { head: Schema.optionalKey(Commit), notes: Schema.Array(Schema.String) },
});

export const Test = Program.make("test", {
  args: Schema.Struct({}),
  inputs: [Input.make("run", { head: Commit })],
  outputs: { result: State.make("result", { schema: Result, defaultValue: () => Result.cases.running.make({}) }) },
});

// ── version 2.0.0 of build (scenario 5): fix needs a round now, and takes the files touched ──

export const BuildV2 = Program.make("build", {
  args: Schema.Struct({ ticket: Schema.Int }),
  inputs: [
    Input.make("fix", {
      head: Commit,
      notes: Schema.Array(Schema.String),
      urgency: Schema.optionalKey(Schema.Literals(["low", "high"])),
      round: Schema.Int,
      files: Schema.optionalKey(Schema.Array(Schema.String)),
    }),
  ],
  outputs: { status: State.make("status", { schema: Status, defaultValue: () => Status.cases.writing.make({}) }) },
});
