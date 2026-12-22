// WebAuthn assertion verification for ES256 with no authenticator extensions.
// Keep hashing and signature verification synchronous for a Ledger transaction.
import { p256 } from "@noble/curves/nist.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { Result, Schema } from "effect";
import { Base64Url, Hex } from "effect/encoding";

const encoder = new TextEncoder();

export const Base64UrlText = Schema.NonEmptyString.check(
  Schema.makeFilter((text) => {
    const bytes = Base64Url.decode(text);
    return Result.isSuccess(bytes) && Base64Url.encode(bytes.success) === text;
  }),
);

const PREFIX = "es256:";
const point = (key: string) => Result.getOrThrow(Base64Url.decode(key.slice(PREFIX.length)));

const isPoint = (key: string) => {
  if (
    !key.startsWith(PREFIX) ||
    key.length !== PREFIX.length + 87 ||
    !Schema.is(Base64UrlText)(key.slice(PREFIX.length))
  )
    return false;
  // `false` asks for the whole point: 65 bytes that start with 4, on the curve.
  return p256.utils.isValidPublicKey(point(key), false);
};
export const validPoint = Schema.makeFilter<string>(isPoint);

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
  BS = 16,
  AT = 64,
  ED = 128;

const equal = (a: Uint8Array, b: Uint8Array) =>
  a.length === b.length && a.every((byte, i) => byte === b[i]);
const Created = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.Literal("webauthn.create"),
    origin: Schema.String,
    challenge: Schema.String,
    crossOrigin: Schema.optionalKey(Schema.Literal(false)),
  }),
);
const hex = (text: string) => Result.getOrThrow(Hex.decode(text));
// What stands before the 65-byte point in the SPKI form of a P-256 key.
const spki = hex("3059301306072a8648ce3d020106082a8648ce3d030107034200");
/** The COSE form of an ES256 key. CTAP2 fixes its field order, so the same key always has the same 77 bytes. */
const cose = (point: Uint8Array) => {
  const bytes = new Uint8Array(77);
  bytes.set(hex("a5010203262001215820"));
  bytes.set(point.subarray(1, 33), 10);
  bytes.set(hex("225820"), 42);
  bytes.set(point.subarray(33), 45);
  return bytes;
};

/**
 * Read a browser's new ES256 passkey. The key it reports must be the one inside the authenticator's own data. There is
 * no attestation, so this says nothing about who made the authenticator.
 */
export const created = (
  answer: {
    readonly credential: string;
    readonly publicKey: string;
    readonly authenticatorData: string;
    readonly clientDataJSON: string;
  },
  origin: string,
  rpId: string,
  challenge: string,
) => {
  const read = (text: string) => Result.getOrThrow(Base64Url.decode(text));
  try {
    const client = Schema.decodeUnknownResult(Created)(
      new TextDecoder("utf-8", { fatal: true }).decode(read(answer.clientDataJSON)),
    );
    if (
      Result.isFailure(client) ||
      client.success.origin !== origin ||
      client.success.challenge !== challenge
    )
      return undefined;
    const reported = read(answer.publicKey);
    const point = reported.subarray(spki.length);
    const key = PREFIX + Base64Url.encode(point);
    if (!equal(reported.subarray(0, spki.length), spki) || !isPoint(key)) return undefined;
    const auth = read(answer.authenticatorData);
    const id = read(answer.credential);
    const flags = auth[32] ?? 0;
    const backup = flags & (BE | BS);
    // The mark and counter end at 37, then 16 bytes name the model, and two give the length of the id.
    const rest = new Uint8Array([id.length >> 8, id.length & 255, ...id, ...cose(point)]);
    const end = 53 + rest.length;
    // A security key may say more after the key, such as how it is protected, with a mark for it. Nothing here reads that.
    const said = auth.length > end ? ED : 0;
    if (
      !equal(auth.subarray(0, 32), sha256(encoder.encode(rpId))) ||
      flags !== (UP | UV | AT | backup | said) ||
      backup === BS ||
      !equal(auth.subarray(53, end), rest)
    )
      return undefined;
    return { key, backupEligible: (flags & BE) !== 0, backedUp: (flags & BS) !== 0 };
  } catch {
    // Bytes that are no text and parts that are no base64url have the same public answer.
  }
  return undefined;
};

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
