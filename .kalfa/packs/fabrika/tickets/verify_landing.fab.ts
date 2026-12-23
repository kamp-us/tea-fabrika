import { Program, State, Tool } from "@kalfa/program";

const { Schema } = Program;
const Positive = Program.PositiveInt;
const Words = Program.NonBlankString;
/** Any text: a script may hand on a commit whatever its own program checks. One that is no commit id is no verified merge. */
const Commit = Schema.String;
const target = { ticket: Positive, criterion: Positive, opening: Positive };
const Evidence = Schema.Struct({
  ...target,
  project: Words,
  version: Positive,
  kind: Words,
  source: Words,
  reference: Words,
});

/** The reasons the host gives, as a room shows them. Any other could hold private text, so it is not shown. */
const reasons = new Map([
  ["No local ticket", "no such ticket, or this person cannot read it"],
  ["Ticket or criterion changed", "the ticket or its criterion changed"],
  ["This commit is not a verified merge", "this commit is not a verified merge"],
  ["This merge is not from work on this ticket", "this merge is not from work on this ticket"],
  [
    "The criterion changed after this work was pushed. Open a new change for it.",
    "the criterion changed after this work was pushed. Open a new change for it",
  ],
]);
const failure = ({ why }: { readonly why: string }) =>
  ({
    _tag: "step",
    result: "failed",
    text:
      "failed to accept the merge as evidence: " +
      (reasons.get(why) ?? "the reason is not shown here"),
  }) as const;
const events = {
  /** The commit is the verified merge of this ticket's own work, for this opening. */
  checked: Program.say(
    Schema.Struct({ evidence: Evidence }).annotate({ final: true }),
    ({ evidence: { ticket } }) => ({
      _tag: "notice",
      text: "checked the merge: it is from work on ticket " + ticket,
    }),
  ),
  rejected: Program.say(Schema.Struct({ why: Words }).annotate({ final: true }), failure),
};
const results = { checked: events.checked.fields, rejected: events.rejected.fields };
const Result = Schema.TaggedUnion(results);
export const verify = {
  role: "tracker",
  path: [],
  operation: "verify_landing",
  version: "1",
  events,
  input: Schema.Struct({
    args: Schema.Struct(target),
    id: Program.DeliveryId,
    metadata: Program.Metadata,
    commit: Commit,
  }),
  /** `unavailable`: nobody can say now. It is asked again, and never ends as a no. */
  answer: Schema.TaggedUnion({ ...results, unavailable: {} }),
} as const;
export class VerifyLanding extends Program.Service<
  VerifyLanding,
  Program.Provider<typeof verify>
>()("@kalfa/fabrika/tickets/VerifyLanding") {}
const call = Tool.make(verify.operation, {
  parameters: verify.input,
  success: Result,
  execute: (input) =>
    Program.gen(function* () {
      const provider = yield* VerifyLanding;
      return yield* Program.retryWhile(
        () => provider.call(input),
        verify.answer.guards.unavailable,
      );
    }),
});
const answer = Schema.NullOr(Result);
const latest = State.make("latest", { schema: answer, defaultValue: () => null });
export const declaration = Program.make("verify_landing", {
  args: target,
  events,
  outputs: { answer },
  startup: { actions: [] },
  inputs: {
    verify: Schema.Struct({ commit: Commit }).annotate({
      actions: ["verify_landing"],
      description: "Check that the merge is from work on the ticket.",
    }),
  },
  needs: [{ service: VerifyLanding, contract: verify }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    verify: ({ commit }, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const result = yield* call({ args, id, metadata, commit });
        yield* latest.set(result);
        yield* Result.match(result, {
          checked: ({ evidence }) => Program.emit(declaration, "checked", { evidence }),
          rejected: ({ why }) => Program.emit(declaration, "rejected", { why }),
        });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
