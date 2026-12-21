/**
 * Who an input came from: the client a key signed in as, or an agent, and the human it acts for.
 *
 * **Details**
 *
 * A sender is found by Identity, never claimed by the input: `SignIn.check` gives one to a key that signed in, and `project.sender` gives the same one. A
 * window, computer or command sender is its key and its human. An agent sender names the agent by its id and name; a keyed agent's sender holds its key, and a
 * summoned agent's holds none. It is a Schema, so it can be written into a Ledger entry and read back.
 */
import { Schema } from "effect";

import { AgentId, AgentName, HumanId, KeyId } from "./Ids.ts";

/**
 * Who an input came from, in one of four kinds, each with the human it acts for.
 *
 * @category models
 */
export const Sender = Schema.TaggedUnion({
  window: { key: KeyId, actsFor: HumanId },
  computer: { key: KeyId, actsFor: HumanId },
  command: { key: KeyId, actsFor: HumanId },
  agent: { id: AgentId, name: AgentName, actsFor: HumanId, key: Schema.optionalKey(KeyId) },
});

export type Sender = typeof Sender.Type;
