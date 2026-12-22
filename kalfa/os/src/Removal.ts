import { AgentName, HumanId, KeyId, type Project } from "@kalfa/identity";
import { Schema } from "effect";

/** What one signed removal takes out, told only to a computer that may sign it. */
const Leaving = Schema.Struct({ key: KeyId, agents: Schema.Array(AgentName) });
export const Listed = Schema.Struct({
  /** The computer's place in the project's own list. It never moves and is never used again. */
  number: Schema.Int,
  human: HumanId,
  added: Schema.Int,
  /** When its own key first went out. */
  removed: Schema.optionalKey(Schema.Int),
  /** The project keeps this in memory alone, so a computer that fell asleep can still show for a while. */
  connected: Schema.Boolean,
  /** The computer that asks. */
  here: Schema.Boolean,
  /** It belongs to the project's owner. */
  owner: Schema.Boolean,
  /** Something of it that a removal may take is still in the project. */
  left: Schema.Boolean,
  removal: Schema.optionalKey(Leaving),
});
export type Listed = typeof Listed.Type;
export const operations = {
  computers: {},
  removeComputer: { number: Schema.Int, revoked: Schema.NonEmptyString },
};
export const Operation = Schema.TaggedUnion(operations);
export type Operation = typeof Operation.Type;
export const Reply = Schema.TaggedUnion({
  computers: { computers: Schema.Array(Listed) },
  computerRemoval: { result: Schema.Literals(["removed", "already", "refused"]) },
});
export type Reply = typeof Reply.Type;

/** The person who created the project. */
export const ownerOf = (project: Project) =>
  project.humans.find((human) => human.joins[0]._tag === "created")?.id;
/**
 * The one place for the rule on who may remove whose computer: your own, and the owner a member's too. Nobody removes
 * the owner's for them. Which of your own computers you may name is `ProjectRemoval.ts`'s: never the one you're using.
 */
export const mayRemove = (project: Project, by: HumanId, target: HumanId) =>
  by === target || by === ownerOf(project);
