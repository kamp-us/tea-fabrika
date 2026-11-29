/**
 * Whether a token a request shows is the one whose hash the server holds.
 *
 * **Details**
 *
 * The shown token is hashed with SHA-256 and the two hashes, as hex, are compared with no early exit, so the time a refusal takes says nothing about how
 * close a guess was. This is the one place the stored hash is opened.
 */
import { Effect, Redacted } from "effect";
import * as Digest from "effect/crypto/Digest";

/** Two texts compared with no early exit. Texts of other lengths are never equal, so a stored hash cut short lets nothing in. */
const same = (left: string, right: string) => {
  let difference = left.length ^ right.length;

  for (let index = 0; index < left.length; index++) {
    difference |= left.charCodeAt(index) ^ right.charCodeAt(index % Math.max(right.length, 1));
  }

  return difference === 0;
};

/**
 * Whether `shown` hashes to `tokenHash`, the SHA-256 of the token as hex in either case.
 *
 * @category auth
 */
export const matches = Effect.fnUntraced(function* (shown: string, tokenHash: Redacted.Redacted<string>) {
  const digest = yield* Digest.Digest;
  const hashed = yield* digest.digestHex(Digest.sha256, new TextEncoder().encode(shown));

  return same(hashed, Redacted.value(tokenHash).toLowerCase());
});
