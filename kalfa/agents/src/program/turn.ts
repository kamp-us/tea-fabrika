import { AgentId, ProjectId } from "@kalfa/identity";
import { Process, Program, State, Tool } from "@kalfa/program";
import { Context, Effect, Schema } from "effect";

import { StopReason, TurnId } from "../values.ts";

const Reference = Schema.Struct({ reference: Schema.String.check(Schema.isUUID(4)) });
const Origin = { ...Reference.fields, agent: AgentId, delivery: Program.DeliveryId };
const Parameters = Schema.Struct({ ...Origin, action: Schema.Literals(["prompt", "config"]) });
/** Malformed and stuck carry no answer. After stuck, some or all of the work may be done. */
const Success = Schema.Union([
  Schema.Struct({
    ...Reference.fields,
    outcome: Schema.Literal("ended"),
    reason: StopReason,
  }),
  Schema.Struct({ ...Reference.fields, outcome: Schema.Literals(["malformed", "stuck", "set"]) }),
]);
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
/** What the mail of one mention says. The words of the post are never in it. */
export const Mention = Schema.Struct({
  project: ProjectId,
  room: Schema.NonEmptyString,
  post: Schema.Struct({ issuer: Process.Id, local: Program.DeliveryId }),
  content: Schema.NonEmptyString,
});
/** Asks the project to pay for a mention's turn, and gives its prompt the mention's own id. */
const Mentioned = Schema.Struct({
  ...Origin,
  _tag: Schema.Literal("mention"),
  ...Mention.fields,
});
/** Asks the project to post what the agent said last in a mention's turn that ended. */
const Replied = Schema.Struct({ ...Origin, _tag: Schema.Literal("reply") });
export const operation = {
  role: "agents",
  path: [],
  operation: "turn",
  version: "1",
  input: Schema.Union([HandOff, Control, Consume, Mentioned, Replied]),
  answer: Schema.Boolean,
  events: {},
} as const satisfies Program.Operation;
export type TurnOperation = typeof operation.input.Type;

export class Turns extends Context.Service<
  Turns,
  Program.Provider<typeof operation> & {
    /** End a start for good. A stop lets a running turn finish its cancel. A kill cuts it.
     * Whoever ends an agent's process for good calls this next. Without it a waiting prompt waits on, as after a restart. */
    readonly retire: (start: typeof Process.Id.Type, how: "stop" | "kill") => Effect.Effect<void>;
  }
>()("@kalfa/agents/program/Turns") {}

const control = Tool.make("agents.control", {
  parameters: Schema.Union([Control, Consume, Mentioned, Replied]),
  success: Schema.Boolean,
  execute: (input) => Turns.use((host) => host.call(input)),
});

/** A mention's prompt also has its answer posted when it ends. */
const Pending = Schema.Struct({
  ...Parameters.fields,
  mention: Schema.optionalKey(Schema.Literal(true)),
});
const pending = State.make("pending", { schema: Schema.Array(Pending), defaultValue: () => [] });
const Outcome = Schema.Struct({
  ...Reference.fields,
  outcome: Schema.Literals(["ended", "malformed", "stuck", "set", "refused"]),
});
export const last = State.make("last", {
  schema: Schema.NullOr(Outcome),
  defaultValue: () => null,
});

const input = (description: string, ...actions: string[]) =>
  Reference.annotate({ description, actions });
export const inputs = {
  mention: Mention.annotate({
    description: "Start a paid turn that answers a post.",
    actions: ["turn"],
  }),
  prompt: input("Start a paid turn.", "turn"),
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
/** The mail's own id names the turn, so a step that runs again asks for the same one. */
const mention = Effect.fnUntraced(function* (post: typeof Mention.Type, { args }: Given) {
  const { id: delivery } = yield* Program.Step;
  const reference: string = delivery;
  if (!Schema.is(Reference)({ reference })) return;
  const { agent } = args;
  if (!(yield* control({ _tag: "mention", agent, delivery, reference, ...post }))) return;
  const input = { action: "prompt", reference, agent, delivery } as const;
  yield* Prompt(input);
  yield* pending.update((list) => [...list, { ...input, mention: true as const }]);
});
const send = (_tag: "answer" | "cancel") =>
  Effect.fnUntraced(function* ({ reference }: typeof Reference.Type, { args }: Given) {
    const { id: delivery } = yield* Program.Step;
    yield* control({ _tag, agent: args.agent, delivery, reference });
  });
export const handlers = {
  mention,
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
    // A no is final here: the post is gone, or somebody behind it lost access. The turn is over all the same.
    if (expected.mention && receipt.outcome === "ended")
      yield* control({ _tag: "reply", agent: args.agent, delivery: expected.delivery, reference });
    yield* pending.update((list) => list.filter((p) => p.delivery !== expected.delivery));
    yield* last.set({ reference, outcome: receipt.outcome });
  }),
};
