// The step after `verify`: it says which commits of a verified edit still have to go to the change request writer, and how. It sends
// nothing itself. The script hands its event on to `changerequest`, and `check_push` hears how that ended.
//
// It is two programs and not one, since the script checker takes no line from the writer back to the step that asked it.
import { Program, Tool } from "@kalfa/program";

import { CommitId, CommitIds } from "../checks.ts";

const { Schema } = Program;
const Words = Program.NonBlankString;
/** The edit as the `edit` program gives it. */
const Edit = Schema.Struct({
  job: Words,
  turn: Words,
  request: Words,
  parent: CommitId,
  commits: Schema.NonEmptyArray(Schema.Struct({ commit: CommitId, tree: Words })),
  tree: Words,
});
/** Each way there is nothing to send, with its sentence for the room. */
const reasons = {
  edit: "this is not a verified edit of this job",
  empty: "there is nothing new to push",
  moved: "someone else moved the branch, so a person has to decide first",
} as const;
export const Why = Schema.Literals(["edit", "empty", "moved"]);
/** Whose push it is, as the writer saves it with the request. */
const from = { job: Words, turn: Words };
const events = {
  /**
   * Opens the change request with the commits that are not on the branch yet. There can be none, after a try that got no further than its last
   * commit. Then it only opens the change.
   */
  propose: Program.say(
    Schema.Struct({ ...from, base: CommitId, commits: Schema.Array(CommitId) }),
    () => "quiet",
  ),
  push: Program.say(
    Schema.Struct({ ...from, parent: CommitId, commits: CommitIds }),
    () => "quiet",
  ),
  stuck: Program.say(Schema.Struct({ why: Why }), ({ why }) => ({
    _tag: "notice",
    text: "stuck: " + reasons[why],
  })),
};
const Outcome = Schema.TaggedUnion({
  propose: events.propose.fields,
  push: events.push.fields,
  stuck: events.stuck.fields,
});
export type Outcome = typeof Outcome.Type;

/** What `verify` gives: the edit, and the request that had it checked. */
const Verified = Schema.Struct({ edit: Edit, check: Words });
const Input = Schema.Struct({ ...Verified.fields, id: Program.DeliveryId });
export const submitted: Tool.Deferred<
  "push.submit",
  typeof Input,
  typeof Outcome,
  typeof Schema.Never,
  Submit
> = Tool.deferred("push.submit", {
  parameters: Input,
  success: Outcome,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Submit).call({ ...input, token });
    }),
});
export const submit = {
  role: "work",
  path: [],
  operation: "push",
  version: "1",
  events,
  input: Schema.Struct({ ...Input.fields, token: submitted.token }),
  answer: Schema.Void,
} as const;
export class Submit extends Program.Service<Submit, Program.Provider<typeof submit>>()(
  "@kalfa/fabrika/work/push/Submit",
) {}

export const declaration = Program.make("push", {
  /** The callers of `build` give it already. Nothing here reads it yet: only `review` does. */
  args: { reviewMaxAge: Schema.Duration },
  inputs: {
    submit: Verified.annotate({
      actions: ["push"],
      description: "Pick the commits of a checked edit that are not pushed yet.",
    }),
    "@submitted": submitted.answer.annotate({ actions: [] }),
  },
  events,
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Submit, contract: submit }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    submit: ({ edit, check }) =>
      Program.gen(function* () {
        yield* submitted({ edit, check, id: (yield* Program.Step).id });
      }),
    "@submitted": ({ result }) =>
      Program.gen(function* () {
        if (result._tag === "success")
          yield* Outcome.match(result.value, {
            propose: ({ _tag, ...ask }) => Program.emit(declaration, "propose", ask),
            push: ({ _tag, ...ask }) => Program.emit(declaration, "push", ask),
            stuck: ({ why }) => Program.emit(declaration, "stuck", { why }),
          });
      }),
  },
});
