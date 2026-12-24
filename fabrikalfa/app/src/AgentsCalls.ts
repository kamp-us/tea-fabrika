/** What the project and the agents process say to each other over their two private sockets. */
import { createHash } from "node:crypto";

import { StopReason } from "@kalfa/agents";
import * as Mac from "@kalfa/agents/mac";
import * as Agent from "@kalfa/agents/program";
import { Refused } from "@kalfa/container";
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

/** What a program in an agent's home reads and prints. As base64, since a line of the socket is text. */
const Bytes = Schema.Uint8ArrayFromBase64;
/** How a turn ended when the agent has no last words for it. */
const Bare = Schema.Struct({ how: Schema.Literals(["malformed", "stuck", "refused"]) });
const Ended = Schema.Struct({ how: Schema.Literal("ended"), reason: StopReason });

/** Which build answers. Every build answers this one call to any other build, so it never changes. */
const build = Rpc.make("build", { success: Schema.String });

/** What the agents process asks the project. */
export const ProjectCalls = RpcGroup.make(
  build,
  Rpc.make("admit", { payload: TurnAsk, success: Decision, ...again }),
  Rpc.make("changed", { payload: Decision.cases.wait.fields.after, ...again }),
  Rpc.make("record", { payload: TurnReport, ...again }),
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
  Rpc.make("resume", { payload: { reference }, success: Schema.Boolean, ...orNo }),
  Rpc.make("home", {
    payload: Agent.Origin,
    success: Schema.Struct({ folder: Schema.String, scratch: Schema.String }),
    ...orNo,
  }),
  Rpc.make("read", {
    payload: {
      origin: Agent.Origin,
      command: Schema.NonEmptyArray(Schema.String),
      limit: Schema.Struct({ bytes: Schema.Natural, milliseconds: Schema.Natural }),
      stdin: Schema.NullOr(Bytes),
    },
    // The container's own refusal is an answer: as "ask again", a wrong command would be asked for ever. What was seen there stays in
    // the private log of the agents process.
    success: Schema.TaggedUnion({
      printed: { bytes: Bytes },
      refused: { reason: Refused.fields.reason },
    }),
    ...orNo,
  }),
  // Both are nothing while there is no end. No other call carries the agent's words.
  Rpc.make("outcome", {
    payload: { reference },
    success: Schema.OptionFromNullOr(Schema.Union([Ended, Bare])),
    ...orNo,
  }),
  Rpc.make("said", {
    payload: { reference },
    success: Schema.OptionFromNullOr(
      Schema.Union([
        Schema.Struct({ ...Ended.fields, text: Schema.String, whole: Schema.Boolean }),
        Bare,
      ]),
    ),
    ...orNo,
  }),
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
