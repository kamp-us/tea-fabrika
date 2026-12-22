/** Read a browser's new passkey, for a key of kind human to grant. It keeps nothing and signs nothing. */
import { Result, Schema } from "effect";

import { PresenceRefused } from "./Errors.ts";
import { PasskeyId } from "./Ids.ts";
import { Base64UrlText, created } from "./internal/webauthn.ts";
import { Registration } from "./Key.ts";
import type { Policy } from "./Presence.ts";

/** What the page sends after `navigator.credentials.create`, each part in base64url. */
export const RegistrationResponse = Schema.Struct({
  credential: Base64UrlText,
  /** The public key as the browser reports it, in SPKI. */
  publicKey: Base64UrlText,
  authenticatorData: Base64UrlText,
  clientDataJSON: Base64UrlText,
});
export type RegistrationResponse = typeof RegistrationResponse.Type;
/** A key, and what the grant that lets it in records about it. */
export interface Registered {
  readonly key: PasskeyId;
  readonly passkey: Registration;
}

/** The new key and what its grant records, or a refusal. `challenge` is the text this page was given, in base64url. */
export const registered = (
  policy: Policy,
  challenge: string,
  answer: RegistrationResponse,
): Result.Result<Registered, PresenceRefused> => {
  const read = Schema.is(RegistrationResponse)(answer)
    ? created(answer, policy.origin, policy.rpId, challenge)
    : undefined;
  if (!read) return Result.fail(new PresenceRefused({}));
  const { key, ...backup } = read;
  return Result.succeed({
    key: PasskeyId.make(key),
    passkey: { credential: answer.credential, ...backup },
  });
};
