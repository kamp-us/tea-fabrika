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
import { KeyId, type ProjectId } from "./Ids.ts";
import { text as acceptText } from "./internal/accept.ts";
import type { OwnKind } from "./Key.ts";

const encoder = new TextEncoder();

/**
 * One signed change.
 *
 * @category models
 */
export class Signed extends Schema.Class<Signed, { readonly brand: unique symbol }>(
  "@kalfa/identity/Signed",
)({
  key: KeyId,
  body: Schema.String,
  signature: Schema.Uint8ArrayFromBase64Url.check(
    Schema.makeFilter<Uint8Array>(
      (bytes) => bytes.length === 64 || "a signature is exactly 64 bytes",
    ),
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
export const make = Effect.fn("identity.sign")(function* <E, R>(
  change: Change.Change,
  signer: Signer<E, R>,
) {
  yield* Effect.annotateCurrentSpan({
    "kalfa.identity.change": change._tag,
    "kalfa.identity.project": change.project,
    "kalfa.identity.key": signer.key,
  });

  const body = Change.text(change);
  const signature = yield* signer.sign(encoder.encode(body));

  return new Signed({ key: signer.key, body, signature });
});

/**
 * What the accepting client answers an invite with: the project, the kind of its new key, and for a new human or one who starts over, the new sheet's public key.
 *
 * @category models
 */
export interface Answer {
  readonly project: ProjectId;
  readonly kind: OwnKind;
  readonly sheet?: KeyId;
}

/**
 * Accepts an invite: calls the invite signer once with the accept text, which names the project, the invite and the accepting key, then signs the `accepted`
 * change carrying that signature with the accepting key, as `make` does. Identity holds neither private key.
 *
 * @category constructors
 */
export const accept = Effect.fn("identity.accept")(function* <E1, R1, E2, R2>(
  answer: Answer,
  device: Signer<E1, R1>,
  invite: Signer<E2, R2>,
) {
  yield* Effect.annotateCurrentSpan({
    "kalfa.identity.project": answer.project,
    "kalfa.identity.key": device.key,
    "kalfa.identity.invite": invite.key,
  });

  const inviteSignature = yield* invite.sign(
    encoder.encode(acceptText(answer.project, invite.key, device.key)),
  );

  return yield* make(
    Change.Accepted.make({ ...answer, invite: invite.key, key: device.key, inviteSignature }),
    device,
  );
});
