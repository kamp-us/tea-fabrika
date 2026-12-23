/** What a person's computer asks the project about that person's own agents. No message says who asks: the connection does. */
import { AgentId, AgentName } from "@kalfa/identity";
import { Schema } from "effect";

import { Read } from "./Read.ts";

/** A harness, a model or an effort, as a person typed it. The project knows only the harnesses. */
export const Word = Schema.String.check(Schema.isPattern(/^\S{1,200}$/u));
/** An agent's process has its name, so a name that no process may have is none for an agent. */
export const Name = AgentName.check(Schema.isPattern(/^[a-z0-9][a-z0-9_-]*$/u));
/** What a person picks when they summon an agent. */
export const Settings = Schema.Struct({
  harness: Word,
  model: Word,
  effort: Schema.optionalKey(Word),
});
export type Settings = typeof Settings.Type;
/** The two changes, signed on the asking computer by its own device. The project keeps `left` only once the agent leaves. */
const signed = { id: AgentId, joined: Schema.NonEmptyString, left: Schema.NonEmptyString };
export const operations = {
  /** Looks at one name. With a room it also says whether that room had a job of the name. */
  agent: { name: Name, pin: Schema.optionalKey(Read) },
  summonAgent: { ...signed, name: Name, ...Settings.fields },
  /** It carries `joined` too: a summon that was cut halfway is finished first, and then ended. */
  stopAgent: { ...signed, how: Schema.Literals(["stop", "kill"]) },
};
export const Operation = Schema.TaggedUnion(operations);
export type Operation = typeof Operation.Type;

/** Why a summon or a stop did nothing that lasts. */
export const Refusal = Schema.Literals([
  "noAgents",
  /** No such agent. Another person's agent reads the same. */
  "missing",
  "refused",
  /** The name got or lost an agent since the look, so look again. */
  "changed",
  /** It is there, with other settings. */
  "settings",
  /** Another process of this person has the name. */
  "occupied",
  "down",
  "notStarted",
]);
export type Refusal = typeof Refusal.Type;
export const Reply = Schema.TaggedUnion({
  agentFound: {
    /** Whether the room of the look has or had a job of this name. */
    had: Schema.Boolean,
    /** The person's own agent of this name. Its settings come late: an agent joins before they are saved. */
    agent: Schema.optionalKey(
      Schema.Struct({ id: AgentId, settings: Schema.optionalKey(Settings) }),
    ),
  },
  /** Said only after a look at its live process. */
  agentRuns: { takesTurns: Schema.Boolean },
  agentEnded: {},
  noHarness: { harnesses: Schema.Array(Schema.NonEmptyString) },
  agentRefused: { reason: Refusal },
});
export type Reply = typeof Reply.Type;
