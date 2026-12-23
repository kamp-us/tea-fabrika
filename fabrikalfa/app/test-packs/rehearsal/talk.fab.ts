/** Test code only (ticket 4422, I1): one step that has an agent do one paid turn. The program that will do this for people is 4441's. */
import { brief } from "@kalfa/fabrika/tickets/read_ticket";
import { Process, Program, State, Tool } from "@kalfa/program";

const { Schema } = Program;
const args = { agent: Schema.NonEmptyString, prompt: Schema.NonEmptyString };
const delivery = { id: Program.DeliveryId, metadata: Program.Metadata };
const failed = { why: Schema.NonEmptyString };
const events = {
  answered: Program.say(
    Schema.Struct({ outcome: Schema.NonEmptyString }).annotate({ final: true }),
    ({ outcome }) => ({ _tag: "notice", text: "the agent's turn: " + outcome }),
  ),
  failed: Program.say(Schema.Struct(failed).annotate({ final: true }), ({ why }) => ({
    _tag: "step",
    result: "failed",
    text: "failed to ask the agent: " + why,
  })),
};
const Prompt = { process: Process.Name, reference: Schema.NonEmptyString };
const Answer = Schema.TaggedUnion({
  issued: Prompt,
  ended: { outcome: Schema.NonEmptyString },
  failed,
});
export const talk = {
  role: "rehearsal",
  path: [],
  operation: "talk",
  version: "1",
  events,
  input: Schema.TaggedUnion({
    /** Saves the session's row, issues the prompt and asks for its paid turn. */
    issue: { ...delivery, args: Schema.Struct(args), brief },
    /** Sends the agent its prompt as this step, and answers once the agent has its answer. */
    send: Prompt,
  }),
  answer: Answer,
} as const;
export class Talk extends Program.Service<Talk, Program.Provider<typeof talk>>()(
  "@kalfa/rehearsal/Talk",
) {}
const call = Tool.make(talk.operation, {
  parameters: talk.input,
  success: Answer,
  execute: (input) =>
    Program.gen(function* () {
      return yield* (yield* Talk).call(input);
    }),
});
const latest = State.make("latest", { schema: Schema.String, defaultValue: () => "" });
export const declaration = Program.make("talk", {
  args,
  events,
  outputs: { answer: Schema.String },
  startup: { actions: [] },
  inputs: {
    ask: Schema.Struct({ brief }).annotate({
      actions: ["talk"],
      description: "Ask the agent for one paid turn.",
    }),
  },
  needs: [{ service: Talk, contract: talk }],
});
export const implementation = Program.implement(declaration, {
  inputs: {
    ask: ({ brief }, { args }) =>
      Program.gen(function* () {
        const { id, metadata } = yield* Program.Step;
        const issued = yield* call({ _tag: "issue", id, metadata, args, brief });
        if (issued._tag !== "issued")
          return yield* Program.emit(declaration, "failed", {
            why: issued._tag === "failed" ? issued.why : "no prompt",
          });
        const { process, reference } = issued;
        const ended = yield* (yield* Talk).call({ _tag: "send", process, reference });
        yield* latest.set(ended._tag);
        yield* ended._tag === "ended"
          ? Program.emit(declaration, "answered", { outcome: ended.outcome })
          : Program.emit(declaration, "failed", { why: "no answer" });
      }),
  },
  outputs: () =>
    Program.gen(function* () {
      return { answer: yield* latest };
    }),
});
