import { Program, Tool } from "@kalfa/program";

const { Schema } = Program;
const Words = Program.NonBlankString;
const Hash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{40}$/u));
const Commit = Hash.annotate({ identifier: "commit" });
const Tree = Hash.annotate({ identifier: "tree" });
/** The edit as the `edit` program gives it. */
const Edit = Schema.Struct({
  job: Words,
  turn: Words,
  request: Words,
  parent: Commit,
  commits: Schema.NonEmptyArray(Schema.Struct({ commit: Commit, tree: Tree })),
  tree: Tree,
});
/** Each way an edit is not verified, with its sentence for the room. */
const reasons = {
  other: "this is not an edit of this job",
  changed: "the worktree changed after the edit",
  moved: "the work moved to another job",
  worktree: "the worktree could not be read",
} as const;
export const Why = Schema.Literals(["other", "changed", "moved", "worktree"]);
const events = {
  /** `check` is the request that asked, so a later step can look up that the check ran. */
  verified: Program.say(Schema.Struct({ edit: Edit, check: Words }), () => ({
    _tag: "notice",
    text: "verified the edit",
  })),
  failed: Program.say(Schema.Struct({ why: Why }), ({ why }) => ({
    _tag: "step",
    result: "failed",
    text: "failed to verify: " + reasons[why],
  })),
};
const Outcome = Schema.TaggedUnion({
  verified: events.verified.fields,
  failed: events.failed.fields,
});

const Input = Schema.Struct({ edit: Edit, id: Program.DeliveryId });
export const verified: Tool.Deferred<
  "verify.check",
  typeof Input,
  typeof Outcome,
  typeof Schema.Never,
  Check
> = Tool.deferred("verify.check", {
  parameters: Input,
  success: Outcome,
  execute: (input, _key, token) =>
    Program.gen(function* () {
      yield* (yield* Check).call({ ...input, token });
    }),
});
export const check = {
  role: "work",
  path: [],
  operation: "check",
  version: "1",
  events,
  input: Schema.Struct({ ...Input.fields, token: verified.token }),
  answer: Schema.Void,
} as const;
export class Check extends Program.Service<Check, Program.Provider<typeof check>>()(
  "@kalfa/fabrika/work/Check",
) {}

export const declaration = Program.make("verify", {
  args: {},
  inputs: {
    check: Schema.Struct({ edit: Edit }).annotate({ actions: ["check"] }),
    "@verified": verified.answer.annotate({ actions: [] }),
  },
  events,
  outputs: {},
  startup: { actions: [] },
  needs: [{ service: Check, contract: check }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    check: ({ edit }) =>
      Program.gen(function* () {
        yield* verified({ edit, id: (yield* Program.Step).id });
      }),
    "@verified": ({ result }) =>
      Program.gen(function* () {
        if (result._tag === "success")
          yield* Outcome.match(result.value, {
            verified: ({ edit, check }) => Program.emit(declaration, "verified", { edit, check }),
            failed: ({ why }) => Program.emit(declaration, "failed", { why }),
          });
      }),
  },
});
