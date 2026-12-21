import { AgentId } from "@kalfa/identity";
import { type Process, Program, State, Tool } from "@kalfa/program";
import { Context, Effect, Schema } from "effect";

import { TurnId } from "../values.ts";

const Reference = Schema.Struct({ reference: Schema.String.check(Schema.isUUID(4)) });
const Origin = { ...Reference.fields, agent: AgentId, delivery: Program.DeliveryId };
const Parameters = Schema.Struct({ ...Origin, action: Schema.Literals(["prompt", "config"]) });
const Success = Schema.Struct({ ...Reference.fields, outcome: Schema.Literals(["ended", "set"]) });
const Refused = Schema.TaggedStruct("refused", Reference.fields);

// Config waits in the prompt queue. Its acknowledgement must not hold up a cancel.
export const Prompt: Tool.Deferred<
  "agents.prompt",
  typeof Parameters,
  typeof Success,
  typeof Refused,
  Turns
> = Tool.deferred("agents.prompt", {
  parameters: Parameters,
  success: Success,
  error: Refused,
  execute: (input, key, token) =>
    Turns.use((host) =>
      host.call({
        agent: input.agent,
        delivery: input.delivery,
        reference: input.reference,
        _tag: input.action,
        turn: TurnId.make(key),
        token,
      }),
    ).pipe(Effect.asVoid),
});

export const HandOff = Schema.Struct({
  ...Origin,
  _tag: Parameters.fields.action,
  turn: TurnId,
  token: Prompt.token,
});
const Control = Schema.Struct({ ...Origin, _tag: Schema.Literals(["answer", "cancel"]) });
const Consume = Schema.Struct({
  ...Origin,
  _tag: Schema.Literal("consume"),
  answer: Prompt.answer,
});
export const operation = {
  role: "agents",
  path: [],
  operation: "turn",
  version: "1",
  input: Schema.Union([HandOff, Control, Consume]),
  answer: Schema.Boolean,
  events: {},
} as const satisfies Program.Operation;
export type TurnOperation = typeof operation.input.Type;

export class Turns extends Context.Service<
  Turns,
  Program.Provider<typeof operation> & {
    readonly retire: (start: typeof Process.Id.Type) => Effect.Effect<void>;
  }
>()("@kalfa/agents/program/Turns") {}

const control = Tool.make("agents.control", {
  parameters: Schema.Union([Control, Consume]),
  success: Schema.Boolean,
  // While the provider is away no call was made, so the step waits for it with the same delivery.
  execute: (input) =>
    Turns.use((host) =>
      Program.retryWhile(
        () => host.call(input),
        (_answer): _answer is never => false,
      ),
    ),
});

const pending = State.make("pending", { schema: Schema.Array(Parameters), defaultValue: () => [] });
const Outcome = Schema.Struct({
  ...Reference.fields,
  outcome: Schema.Literals(["ended", "set", "refused"]),
});
export const last = State.make("last", {
  schema: Schema.NullOr(Outcome),
  defaultValue: () => null,
});

const input = (description: string) => Reference.annotate({ description, actions: [] });
export const inputs = {
  prompt: input("Start a private turn."),
  config: input("Change the model or effort."),
  answer: input("Answer a permission request."),
  cancel: input("Cancel one turn."),
  ended: Prompt.answer.annotate({ description: "Receive the checked result.", actions: [] }),
};

type Given = { readonly args: { readonly agent: AgentId } };
const request = (action: "prompt" | "config") =>
  Effect.fnUntraced(function* ({ reference }: typeof Reference.Type, { args }: Given) {
    const { id: delivery } = yield* Program.Step;
    const input = { action, reference, agent: args.agent, delivery };
    yield* Prompt(input);
    yield* pending.update((list) => [...list, input]);
  });
const send = (_tag: "answer" | "cancel") =>
  Effect.fnUntraced(function* ({ reference }: typeof Reference.Type, { args }: Given) {
    const { id: delivery } = yield* Program.Step;
    yield* control({ _tag, agent: args.agent, delivery, reference });
  });
export const handlers = {
  prompt: request("prompt"),
  config: request("config"),
  answer: send("answer"),
  cancel: send("cancel"),
  ended: Effect.fnUntraced(function* (answer: typeof Prompt.answer.Type, { args }: Given) {
    const { result } = answer;
    const receipt =
      result._tag === "success"
        ? result.value
        : { reference: result.error.reference, outcome: "refused" as const };
    const { reference } = receipt;
    const expected = (yield* pending).find((p) => p.reference === reference);
    if (!expected || expected.agent !== args.agent) return;
    if (
      receipt.outcome !== "refused" &&
      (expected.action === "config") !== (receipt.outcome === "set")
    )
      return;
    if (
      !(yield* control({
        _tag: "consume",
        agent: args.agent,
        delivery: expected.delivery,
        reference,
        answer,
      }))
    )
      return;
    yield* pending.update((list) => list.filter((p) => p.delivery !== expected.delivery));
    yield* last.set(receipt);
  }),
};
