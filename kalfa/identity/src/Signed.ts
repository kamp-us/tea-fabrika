/**
 * A change with the key that signed it, the exact text that was signed and the signature.
 *
 * **Details**
 *
 * Identity never holds a private key: a `Signer` is a key id and a function that signs bytes, which Secrets or a test makes. `Signed` keeps the exact text, so a
 * checker never rebuilds the bytes from a parsed value. A signature of another length than 64 bytes got past the types and is a defect, never a typed error, so
 * the error of `make` stays the signer's own.
 */
import { Effect, Schema } from "effect";
import * as Change from "./Change.ts";
import { KeyId } from "./Ids.ts";

const encoder = new TextEncoder();

/**
 * One signed change.
 *
 * @category models
 */
export class Signed extends Schema.Class<Signed, { readonly brand: unique symbol }>("@kalfa/identity/Signed")({
  key: KeyId,
  body: Schema.String,
  signature: Schema.Uint8ArrayFromBase64Url.check(
    Schema.makeFilter<Uint8Array>((bytes) => bytes.length === 64 || "a signature is exactly 64 bytes"),
  ),
}) {}

/**
 * The one text a signed change is kept as: JSON of its key, its body and its signature in base64url, in that order. A log keeps this text, and a resend is
 * the same text.
 *
 * @category codecs
 */
export const Json = Schema.fromJsonString(Signed);

/**
 * What a client hands to `make`: a key id and a function that signs bytes with that key.
 *
 * @category models
 */
export interface Signer<E, R> {
  readonly key: KeyId;
  readonly sign: (bytes: Uint8Array) => Effect.Effect<Uint8Array, E, R>;
}

/**
 * Signs a change: writes its exact text, calls the signer once with its UTF-8 bytes, and keeps the text, the signer's key and the signature.
 *
 * @category constructors
 */
export const make = Effect.fn("identity.sign")(function* <E, R>(change: Change.Change, signer: Signer<E, R>) {
  yield* Effect.annotateCurrentSpan({
    "kalfa.identity.change": change._tag,
    "kalfa.identity.project": change.project,
    "kalfa.identity.key": signer.key,
  });

  const body = Change.text(change);
  const signature = yield* signer.sign(encoder.encode(body));

  return new Signed({ key: signer.key, body, signature });
});
