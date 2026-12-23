/** What the project and the agents process say to each other over their two private sockets. */
import { createHash } from "node:crypto";

import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { TurnAsk, TurnReport } from "@kalfa/os";
import { Schema, SchemaTransformation } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import { Session } from "./SessionFiles.ts";

/** The names of the two sockets in the project's own folder. Each is served by the side it is named after. */
export const sockets = { project: "project.sock", agents: "agents.sock" } as const;

/** Nobody knows the answer yet. No reason comes with it: the side with the trouble keeps the reason to itself. */
const Again = Schema.Literal("again");
/** `no` is a saved answer and final. Only a call with this error can say it. */
const AgainOrNo = Schema.Literals(["again", "no"]);
/** A defect's own words may hold a prompt or a name, and Effect would send them. So it crosses as nothing at all. */
const defect = Schema.Null.pipe(
  Schema.decodeTo(
    Schema.Unknown,
    SchemaTransformation.transform({ decode: (): unknown => null, encode: () => null }),
  ),
);
const again = { error: Again, defect };
const orNo = { error: AgainOrNo, defect };

const { start, work } = Agent.Origin.fields;
const { delivery, reference } = Agent.Reply.fields;
const Delivery = Schema.Struct({
  agent: Agent.Work.fields.agent,
  delivery,
  reference,
  _tag: Schema.Literals(["prompt", "config", "answer", "cancel"]),
});
const { Decision, Prompt } = Agent;

/** Which build answers. Every build answers this one call to any other build, so it never changes. */
const build = Rpc.make("build", { success: Schema.String });

/** What the agents process asks the project. */
export const ProjectCalls = RpcGroup.make(
  build,
  Rpc.make("admit", { payload: TurnAsk, success: Decision, ...again }),
  Rpc.make("changed", { payload: Decision.cases.wait.fields.after, ...again }),
  Rpc.make("record", { payload: TurnReport, ...again }),
  // The words of the post that a turn answers, for the attempt that heard yes. No other call carries them.
  Rpc.make("words", { payload: TurnAsk, success: Schema.String, ...orNo }),
  Rpc.make("lookup", {
    payload: Delivery,
    success: Schema.Struct({ ...Delivery.fields, ...Agent.Origin.fields }),
    ...orNo,
  }),
  Rpc.make("allowed", { payload: Mac.Ask, success: Mac.Allowed, ...orNo }),
  Rpc.make("summoned", {
    payload: { agent: Agent.Work.fields.agent },
    success: Schema.OptionFromNullOr(Mac.Summoned),
    ...again,
  }),
  // The project keeps its own sentences: only an approved one can cross.
  Rpc.make("refuse", { payload: { reference, why: Mac.Sentence }, ...again }),
  Rpc.make("files", {
    payload: { start, work },
    success: Schema.OptionFromNullOr(Session),
    ...again,
  }),
  Rpc.make("send", {
    payload: {
      receipt: Agent.Reply,
      message: Schema.TaggedStruct("ended", { data: Prompt.answer }),
    },
    success: Schema.Boolean,
    ...again,
  }),
);

/** What the project asks the agents process. */
export const AgentsCalls = RpcGroup.make(
  build,
  Rpc.make("call", { payload: Agent.operation.input, success: Schema.Boolean, ...again }),
  Rpc.make("retire", {
    payload: { start, how: Schema.Literals(["stop", "kill"]) },
    ...again,
  }),
  Rpc.make("issue", {
    payload: { origin: Agent.Origin, request: Agent.PrivateRequest },
    success: Schema.Struct({ reference }),
    ...orNo,
  }),
  // The project chose the reference before it asked: it is the mention's own id. So asking twice makes one prompt.
  Rpc.make("mention", {
    payload: { reference, origin: Agent.Origin, text: Schema.NonEmptyString },
    ...orNo,
  }),
  Rpc.make("reply", { payload: { reference }, success: Agent.Answer, ...orNo }),
  Rpc.make("resume", { payload: { reference }, success: Schema.Boolean, ...orNo }),
);

/** The build, by its messages: changing one always changes it. Two builds that differ here understand nothing else of each other. */
export const version = createHash("sha256")
  .update(
    JSON.stringify(
      [ProjectCalls, AgentsCalls].map(({ requests }) =>
        [...requests].map(([name, { payloadSchema, successSchema, errorSchema }]) => [
          name,
          ...[payloadSchema, successSchema, errorSchema].map((schema) =>
            Schema.toJsonSchemaDocument(schema),
          ),
        ]),
      ),
    ),
  )
  .digest("hex");
