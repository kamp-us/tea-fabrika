/**
 * Whether a token a request shows is the one whose hash the server holds.
 *
 * **Details**
 *
 * The shown token is hashed with SHA-256, and the 32 bytes are compared with the stored hash's bytes by Effect's `Mac.timingSafeEqual`, so the time a
 * refusal takes says nothing about how close a guess was. A stored hash that is not 64 hex characters decodes to no 32 bytes and lets nothing in. The
 * stored hash is no secret: it opens nothing alone, so it is plain text, and Alchemy still binds it as a Worker secret.
 */
import { Effect, Result } from "effect";
import * as Digest from "effect/crypto/Digest";
import * as Mac from "effect/crypto/Mac";
import * as Hex from "effect/encoding/Hex";

/**
 * Whether `shown` hashes to `tokenHash`, the SHA-256 of the token as hex in either case.
 *
 * @category auth
 */
export const matches = Effect.fnUntraced(function* (shown: string, tokenHash: string) {
  const digest = yield* Digest.Digest;
  const hashed = yield* digest.digest(Digest.sha256, new TextEncoder().encode(shown));
  const stored = Hex.decode(tokenHash);

  return (
    Result.isSuccess(stored) && stored.success.length === hashed.length && Mac.timingSafeEqual(hashed, stored.success)
  );
});
