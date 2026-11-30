/**
 * The changes to a project, and the one text each has.
 *
 * **Details**
 *
 * A change is written as JSON in its schema's field order and one line feed. `read` takes a body only when writing the change it reads back gives the same
 * text, so a change has one text: no spaces, no other key order, no extra key, exactly one line feed.
 */
import { Result, Schema } from "effect";
import { AgentId, AgentName, HumanId, KeyId, ProjectId } from "./Ids.ts";

/**
 * A project's first change: its human, the device key that signs it and the sheet's key.
 *
 * @category models
 */
export const Created = Schema.TaggedStruct("created", {
  project: ProjectId,
  human: HumanId,
  device: KeyId,
  sheet: KeyId,
});

/**
 * A key of a human lets one new key in. A grant of kind `agent` names the agent, its id and its name, and no other grant names one.
 *
 * @category models
 */
export const Granted = Schema.TaggedStruct("granted", {
  project: ProjectId,
  key: KeyId,
  kind: Schema.Literals(["human", "window", "agent", "hands", "command"]),
  agent: Schema.optionalKey(Schema.Struct({ id: AgentId, name: AgentName })),
}).check(
  Schema.makeFilter(
    (granted) =>
      (granted.kind === "agent") === (granted.agent !== undefined) ||
      "an agent's grant names the agent, and only an agent's",
  ),
);

/**
 * A key of a human takes one key out.
 *
 * @category models
 */
export const Revoked = Schema.TaggedStruct("revoked", { project: ProjectId, key: KeyId });

/**
 * Every change.
 *
 * @category models
 */
export const Change = Schema.Union([Created, Granted, Revoked]).pipe(Schema.toTaggedUnion("_tag"));

export type Change = typeof Change.Type;

const Written = Schema.fromJsonString(Change);

const write = Schema.encodeSync(Written);

/**
 * The exact text a change is signed as: JSON in field order, and one line feed.
 *
 * @category destructors
 */
export const text = (change: Change): string => `${write(change)}\n`;

/**
 * The change a body holds, only if the body is the one text of that change.
 *
 * @category constructors
 */
export const read = (body: string): Result.Result<Change, "NotAChange"> =>
  Schema.decodeUnknownResult(Written)(body, { onExcessProperty: "error" }).pipe(
    Result.mapError(() => "NotAChange" as const),
    Result.filterOrFail(
      (change) => text(change) === body,
      () => "NotAChange" as const,
    ),
  );
