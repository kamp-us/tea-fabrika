/**
 * A key of a project: what it acts as, whose it is, how it came in and whether it is still in, and an agent of a project.
 */
import { type Option, Schema } from "effect";
import { type AgentId, type AgentName, type HumanId, KeyId } from "./Ids.ts";

/**
 * What a key acts as.
 *
 * @category models
 */
export const Kind = Schema.Literals(["human", "window", "agent", "hands", "command", "passkey", "recovery"]);

export type Kind = typeof Kind.Type;

/**
 * How a key came into the project: with the project's created change, or granted by a key.
 *
 * @category models
 */
export const Origin = Schema.TaggedUnion({ created: {}, granted: { grantedBy: KeyId } });

export type Origin = typeof Origin.Type;

/**
 * Whether a key is in, or out: who signed the revoke, and the key it named, which is the key itself or the key that let this one in.
 *
 * @category models
 */
export const State = Schema.TaggedUnion({ in: {}, out: { revokedBy: KeyId, revokedKey: KeyId } });

export type State = typeof State.Type;

/**
 * A key of a project. A key that is out stays in the project forever.
 *
 * @category models
 */
export interface Key {
  readonly id: KeyId;
  readonly kind: Kind;
  readonly human: HumanId;
  readonly origin: Origin;
  readonly state: State;
}

/**
 * A human of a project.
 *
 * @category models
 */
export interface Human {
  readonly id: HumanId;
  readonly origin: typeof Origin.cases.created.Type;
}

/**
 * An agent of a project: its id, never used again, its name, the human it acts for, and the key it signs in with. A keyed agent's key is always some; an agent
 * that holds no key has none. An agent stays in the project forever, as a key does.
 *
 * @category models
 */
export interface Agent {
  readonly id: AgentId;
  readonly name: AgentName;
  readonly human: HumanId;
  readonly key: Option.Option<KeyId>;
}
