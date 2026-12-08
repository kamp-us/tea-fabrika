// PROTOTYPE, throwaway, never merged. Friend A's build and ask as the learnability tryout's cards show them: build's
// `pushed` also carries `owners`, and ask takes a `question` with `about` and answers yes and no with the commit.
import { Schema } from "effect";
import { State } from "../../../../src/index.ts";
import * as Input from "../../../input.ts";
import * as Program from "../../../variant-a-program.ts";

const Commit = Schema.String.annotate({ format: "git.commit" });
const Usd = Schema.Finite.annotate({ format: "money.usd" });

const Status = Schema.TaggedUnion({
  writing: {},
  pushed: { head: Commit, spent: Usd, owners: Schema.Array(Schema.String) },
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

const Answer = Schema.TaggedUnion({
  waiting: {},
  yes: { about: Commit },
  no: { about: Commit, why: Schema.optionalKey(Schema.String) },
});

export const Ask = Program.make("ask", {
  args: Schema.Struct({ who: Schema.String }),
  inputs: [Input.make("question", { text: Schema.String, about: Commit }), Input.make("drop", { about: Commit })],
  outputs: { answer: State.make("answer", { schema: Answer, defaultValue: () => Answer.cases.waiting.make({}) }) },
});
