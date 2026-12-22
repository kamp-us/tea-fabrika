/** Read a browser's new passkey, for a key of kind human to grant. It keeps nothing and signs nothing. */
import { Result, Schema } from "effect";

import { PresenceRefused } from "./Errors.ts";
import { PasskeyId } from "./Ids.ts";
import { Base64UrlText } from "./internal/webauthn.ts";
import { Registration } from "./Key.ts";
import type { Policy } from "./Presence.ts";

/** What the page sends after `navigator.credentials.create`, each part in base64url. */
export const New = Schema.Struct({
  credential: Base64UrlText,
  /** The public key as the browser reports it, in SPKI. */
  publicKey: Base64UrlText,
  authenticatorData: Base64UrlText,
  clientDataJSON: Base64UrlText,
});
export type New = typeof New.Type;
export const Registered = Schema.Struct({ key: PasskeyId, passkey: Registration });
export type Registered = typeof Registered.Type;

export const registered = (
  _policy: Policy,
  _challenge: string,
  _answer: New,
): Result.Result<Registered, PresenceRefused> => {
  throw new Error("registration is not built");
};
