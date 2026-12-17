/**
 * The recovery sheet: 12 words a human prints, the Ed25519 key they make under the app's label, and the signer typed words give.
 *
 * **Details**
 *
 * The words are BIP39's English words over 16 random bytes; the key is HKDF-SHA256 over those bytes, an empty salt and the label as info, then Ed25519 from
 * that seed (decision 0024). It is a plain `ssh-ed25519` key. Only the public key is ever kept. `make` is the one call that draws bytes; `signer` is plain, and
 * the private key lives only in the closure of the signer it answers, so it is in no value Identity makes. Neither the words nor the label are on a span.
 */
import { Effect, Redacted, Result, Schema } from "effect";

import { WordsRefused } from "./Errors.ts";
import { fromPublicKey, type KeyId } from "./Ids.ts";
import { publicKeyFrom, sign } from "./internal/ed25519.ts";
import { draw, entropy, seed, words } from "./internal/words.ts";
import type { Signer } from "./Signed.ts";

/**
 * The label a sheet's words are made into a key under, HKDF's info: a lower-case letter or a digit, then up to 63 of those, `.` and `-`. The app passes it;
 * one label per app, never changed, or every sheet's key changes.
 *
 * @category models
 */
export const Label = Schema.String.check(Schema.isPattern(/^[a-z0-9][a-z0-9.-]{0,63}$/u)).pipe(
  Schema.brand("@kalfa/identity/Label"),
);

export type Label = typeof Label.Type;

/**
 * A new sheet: the 12 words to print, never shown in a log, and the public key the project keeps.
 *
 * @category models
 */
export interface Sheet {
  readonly words: Redacted.Redacted<string>;
  readonly key: KeyId;
}

/** The key of a seed. */
const keyOf = (privateKey: Uint8Array): KeyId => fromPublicKey(publicKeyFrom(privateKey));

/**
 * A new sheet from 16 random bytes. Its one span, `identity.sheet`, names only the new sheet's key.
 *
 * @category constructors
 */
export const make: (label: Label) => Effect.Effect<Sheet> = Effect.fn("identity.sheet")(function* (
  label: Label,
) {
  const bytes = draw();
  const key = keyOf(seed(bytes, label));

  yield* Effect.annotateCurrentSpan({ "kalfa.identity.key": key });

  return { words: Redacted.make(words(bytes)), key };
});

/**
 * The signer typed words are: the sheet's key, and a sign function whose closure alone holds the private key. Words that are no sheet are `WordsRefused`, with
 * the check that failed and no word.
 *
 * @category constructors
 */
export const signer = (
  typed: Redacted.Redacted<string>,
  label: Label,
): Result.Result<Signer<never, never>, WordsRefused> =>
  Result.match(entropy(Redacted.value(typed)), {
    onFailure: (reason) => Result.fail(new WordsRefused({ reason })),
    onSuccess: (bytes) => {
      const privateKey = seed(bytes, label);

      return Result.succeed({
        key: keyOf(privateKey),
        sign: (message: Uint8Array) => Effect.sync(() => sign(privateKey, message)),
      });
    },
  });
