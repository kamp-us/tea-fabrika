/** Verify a passkey proof of one message. The application supplies trusted settings separately. */
import { Result, Schema } from "effect";

import { PresenceRefused } from "./Errors.ts";
import { HumanId, PasskeyId } from "./Ids.ts";
import * as WebAuthn from "./internal/webauthn.ts";
import { State } from "./Key.ts";
import type { Project } from "./Project.ts";

export { Assertion } from "./internal/webauthn.ts";
export { Registration } from "./Key.ts";
export { type Registered, registered, RegistrationResponse } from "./Registration.ts";

/** Only keys enrolled with approved holders, or every registered key. */
export const Holders = Schema.TaggedUnion({ open: {}, only: { keys: Schema.Array(PasskeyId) } });
export type Holders = typeof Holders.Type;

export const Policy = Schema.Struct({
  origin: Schema.String,
  rpId: Schema.NonEmptyString,
  holders: Schema.optionalKey(Holders),
}).check(
  Schema.makeFilter(({ origin, rpId }) => {
    const url = URL.parse(origin);
    return (
      url !== null &&
      url.protocol === "https:" &&
      url.origin === origin &&
      (url.hostname === rpId || url.hostname.endsWith("." + rpId))
    );
  }),
);
export type Policy = typeof Policy.Type;

export const Present = Schema.TaggedStruct("Present", { human: HumanId, key: PasskeyId });
export type Present = typeof Present.Type;

const refused = () => Result.fail(new PresenceRefused({}));

const Message = Schema.Struct({
  policy: Policy,
  stream: Schema.NonEmptyString,
  id: Schema.NonEmptyString,
  body: Schema.NonEmptyString,
}).pipe(Schema.brand("@kalfa/identity/Presence/Message"));
export type Message = typeof Message.Type;
// JSON.stringify writes both signs of zero as 0. The schema catches a failed
// replacer at any depth and returns a refusal through the same Result path.
const write = Schema.encodeUnknownResult(
  Schema.fromJsonString(Schema.Json, {
    replacer: (_key: string, value: unknown) => {
      if (Object.is(value, -0)) throw new TypeError("JSON would lose the sign of zero");
      return value;
    },
  }),
);
const strict = { onExcessProperty: "error" } as const;

/** Write the full message in schema order, followed by one line feed. */
export const message = <A, I>(
  policy: Policy,
  stream: string,
  id: string,
  schema: Schema.Codec<A, I>,
  value: A,
): Result.Result<Message, PresenceRefused> => {
  // Validate the encoded tree before JSON can turn a nonfinite number into null
  // or silently drop a field. A codec can still turn a number into a string.
  const encoded = Schema.encodeResult(schema)(value, strict);
  if (Result.isFailure(encoded)) return refused();
  const body = write(encoded.success);
  if (Result.isFailure(body)) return refused();
  return Schema.decodeUnknownResult(Message)(
    { policy, stream, id, body: body.success + "\n" },
    strict,
  ).pipe(Result.mapError(() => new PresenceRefused({})));
};

/** A kept message is acceptable only if it has exactly the text its schema writes. */
export const read = <A, I>(
  policy: Policy,
  stream: string,
  id: string,
  schema: Schema.Codec<A, I>,
  body: string,
): Result.Result<Message, PresenceRefused> => {
  const decoded = Schema.decodeUnknownResult(Schema.fromJsonString(schema))(body, strict);
  if (Result.isFailure(decoded)) return refused();
  const result = message(policy, stream, id, schema, decoded.success);
  return Result.isSuccess(result) && result.success.body === body ? result : refused();
};

/** The WebAuthn challenge. The caller allocates a fresh message id before asking. */
export const fingerprint = ({ stream, id, body }: Message): Uint8Array =>
  WebAuthn.fingerprint(stream, id, body);

/** Verify against the project at the chosen revision. The caller checks the human against its rule. */
export const check = (
  project: Project,
  assertion: WebAuthn.Assertion,
  message: Message,
): Result.Result<Present, PresenceRefused> => {
  if (
    Result.isFailure(Schema.decodeUnknownResult(Message)(message, strict)) ||
    Result.isFailure(Schema.decodeUnknownResult(WebAuthn.Assertion)(assertion, strict))
  )
    return refused();
  const { origin, rpId, holders } = message.policy;
  const key = project.keys.find(
    (key) => key.kind === "passkey" && key.passkey.credential === assertion.credential,
  );
  if (key?.kind !== "passkey" || !State.guards.in(key.state)) return refused();
  if (holders?._tag === "only" && !holders.keys.includes(key.id)) return refused();
  return WebAuthn.verifies(
    assertion,
    key.id,
    key.passkey.backupEligible,
    origin,
    rpId,
    fingerprint(message),
  )
    ? Result.succeed(Present.make({ human: key.human, key: key.id }))
    : refused();
};
