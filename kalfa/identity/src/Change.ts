/**
 * The changes to a project, and the one text each has.
 *
 * **Details**
 *
 * A change is written as JSON in its schema's field order and one line feed. `read` takes a body only when writing the change it reads back gives the same
 * text, so a change has one text: no spaces, no other key order, no extra key, exactly one line feed.
 */
import { Result, Schema } from "effect";

import { OutsideAccount } from "./Accounts.ts";
import { AgentId, AgentName, HumanId, KeyId, PasskeyId, ProjectId, Revision } from "./Ids.ts";
import { Brings, OwnKind, Registration } from "./Key.ts";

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

/** An agent's id and name, as a grant of kind `agent` and a `joined` name it. */
const Named = Schema.Struct({ id: AgentId, name: AgentName });

/**
 * A key of a human lets one new key in. A grant of kind `agent` names the agent, its id and its name, and no other grant names one. A grant that names an invite
 * lets in the key that accepted it.
 *
 * @category models
 */
export const Granted = Schema.TaggedStruct("granted", {
  project: ProjectId,
  key: Schema.Union([KeyId, PasskeyId]),
  kind: Schema.Literals(["human", "window", "agent", "computer", "command", "passkey"]),
  agent: Schema.optionalKey(Named),
  invite: Schema.optionalKey(KeyId),
  passkey: Schema.optionalKey(Registration),
}).check(
  Schema.makeFilter((grant) =>
    grant.kind === "passkey"
      ? grant.key.startsWith("es256:") && grant.passkey !== undefined && grant.invite === undefined
      : grant.key.startsWith("ed25519:") && grant.passkey === undefined,
  ),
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
export const Revoked = Schema.TaggedStruct("revoked", {
  project: ProjectId,
  key: Schema.Union([KeyId, PasskeyId]),
});

/**
 * A key of a human makes an invite: the invite key's public key, which is the invite's id, the human it makes, brings back or adds a key to, and what it
 * brings.
 *
 * @category models
 */
export const Invited = Schema.TaggedStruct("invited", {
  project: ProjectId,
  invite: KeyId,
  human: HumanId,
  brings: Brings,
});

/**
 * A new key answers an invite: the key and its kind, the new sheet's public key for a human, and the invite key's signature over the accept text, which only
 * the holder of the link can make. The new key signs the change.
 *
 * @category models
 */
export const Accepted = Schema.TaggedStruct("accepted", {
  project: ProjectId,
  invite: KeyId,
  key: KeyId,
  kind: OwnKind,
  sheet: Schema.optionalKey(KeyId),
  inviteSignature: Schema.Uint8ArrayFromBase64Url.check(
    Schema.makeFilter<Uint8Array>(
      (bytes) => bytes.length === 64 || "a signature is exactly 64 bytes",
    ),
  ),
});

/**
 * A human's own live sheet lets one new device in and brings the next sheet (a recovery), or a key of kind `human` brings a new sheet in place of the live one.
 * It names no human: both go to the signer's. `seen` is the project's revision the device read; a change to that human's keys after it refuses the change.
 *
 * @category models
 */
export const Added = Schema.TaggedStruct("added", {
  project: ProjectId,
  device: Schema.optionalKey(KeyId),
  sheet: KeyId,
  seen: Revision,
});

/**
 * A client replaces its own key: the key it replaces and the next key. The next key signs it, and it goes over the connection the replaced key opened, so the
 * sender the gateway stamped there names the replaced key.
 *
 * @category models
 */
export const Rotated = Schema.TaggedStruct("rotated", {
  project: ProjectId,
  key: KeyId,
  next: KeyId,
});

/**
 * A key of kind `human` summons one agent that acts for the signer's human and holds no key. The id is the summoner's own; it is never used again.
 *
 * @category models
 */
export const Joined = Schema.TaggedStruct("joined", { project: ProjectId, agent: Named });

/**
 * A key of kind `human` of a summoned agent's own human makes the agent leave. Its name is free again; its id never is.
 *
 * @category models
 */
export const Left = Schema.TaggedStruct("left", { project: ProjectId, agent: AgentId });

/**
 * A key of kind `human` links an account on another site to its own human. It names no human and no token: the link goes to the signer's human, and is here
 * while the signer is in.
 *
 * @category models
 */
export const Linked = Schema.TaggedStruct("linked", {
  project: ProjectId,
  account: OutsideAccount,
});

/**
 * Every change.
 *
 * @category models
 */
export const Change = Schema.Union([
  Created,
  Granted,
  Revoked,
  Invited,
  Accepted,
  Added,
  Rotated,
  Joined,
  Left,
  Linked,
]).pipe(Schema.toTaggedUnion("_tag"));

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

// Only the log can carry the former kind. Read the original canonical bytes and
// retain its own tag so a replay cannot grant a computer sign-in.
const oldKind = Schema.Literal("hands");
const previous = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({
      ...Granted.fields,
      kind: oldKind,
      key: KeyId,
      passkey: Schema.optionalKey(Schema.Never),
    }).check(Schema.makeFilter((grant) => grant.agent === undefined)),
    Schema.Struct({ ...Invited.fields, brings: Schema.TaggedStruct("ownKey", { kind: oldKind }) }),
    Schema.Struct({ ...Accepted.fields, kind: oldKind }),
  ]),
);
export type KeptChange = Change | typeof previous.Type;
export const historical = (body: string) => body.includes('"kind":"hands"');
export const readKept = (body: string): Result.Result<KeptChange, "NotAChange"> => {
  if (!historical(body)) return read(body);
  const old = Schema.decodeUnknownResult(previous)(body, { onExcessProperty: "error" });
  return Result.isSuccess(old) && Schema.encodeSync(previous)(old.success) + "\n" === body
    ? Result.succeed(old.success)
    : Result.fail("NotAChange");
};
