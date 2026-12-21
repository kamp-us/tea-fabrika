// WebAuthn assertion verification for ES256 with no authenticator extensions.
// Keep hashing and signature verification synchronous for a Ledger transaction.
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Result, Schema } from "effect";
import { Base64Url } from "effect/encoding";

const encoder = new TextEncoder();

export const Base64UrlText = Schema.NonEmptyString.check(
  Schema.makeFilter((text) => {
    const bytes = Base64Url.decode(text);
    return Result.isSuccess(bytes) && Base64Url.encode(bytes.success) === text;
  }),
);

const PREFIX = "es256:";
const point = (key: string) => Result.getOrThrow(Base64Url.decode(key.slice(PREFIX.length)));

export const validPoint = Schema.makeFilter<string>((key) => {
  if (
    !key.startsWith(PREFIX) ||
    key.length !== PREFIX.length + 87 ||
    !Schema.is(Base64UrlText)(key.slice(PREFIX.length))
  )
    return false;
  const bytes = point(key);
  return bytes[0] === 4 && p256.utils.isValidPublicKey(bytes, false);
});

export const fingerprint = (stream: string, id: string, body: string): Uint8Array => {
  const hash = Base64Url.encode(sha256(encoder.encode(body)));
  const tuple = JSON.stringify([stream, id, hash]);
  return sha256(encoder.encode(`kalfa-identity-passkey-v1\n${tuple}\n`));
};

export const Assertion = Schema.Struct({
  credential: Base64UrlText,
  authenticatorData: Base64UrlText,
  clientDataJSON: Base64UrlText,
  signature: Base64UrlText,
});
export type Assertion = typeof Assertion.Type;

const Client = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literal("webauthn.get"),
    origin: Schema.String,
    challenge: Schema.String,
    crossOrigin: Schema.optionalKey(Schema.Literal(false)),
  }),
);

const UP = 1,
  UV = 4,
  BE = 8,
  BS = 16;

/** Check the original client bytes, including browser fields we don't interpret. */
export const verifies = (
  assertion: Assertion,
  key: string,
  backupEligible: boolean,
  origin: string,
  rpId: string,
  challenge: Uint8Array,
): boolean => {
  try {
    const client = Result.getOrThrow(Base64Url.decode(assertion.clientDataJSON));
    const data = Schema.decodeUnknownResult(Client)(
      new TextDecoder("utf-8", { fatal: true }).decode(client),
    );
    if (
      Result.isFailure(data) ||
      data.success.origin !== origin ||
      data.success.challenge !== Base64Url.encode(challenge)
    )
      return false;
    const auth = Result.getOrThrow(Base64Url.decode(assertion.authenticatorData));
    if (auth.length !== 37 || !sha256(encoder.encode(rpId)).every((byte, i) => auth[i] === byte))
      return false;
    const flags = auth[32];
    // The four-byte counter may stay zero, and a synced key can change backup state.
    const required = UP | UV | (backupEligible ? BE : 0);
    if (flags !== required && !(backupEligible && flags === (required | BS))) return false;
    const signed = new Uint8Array(auth.length + 32);
    signed.set(auth);
    signed.set(sha256(client), auth.length);
    const signature = Result.getOrThrow(Base64Url.decode(assertion.signature));
    return p256.verify(signature, signed, point(key), {
      format: "der",
      prehash: true,
      lowS: false,
    });
  } catch {
    // Invalid UTF-8 and malformed signatures have the same public answer.
    return false;
  }
};
