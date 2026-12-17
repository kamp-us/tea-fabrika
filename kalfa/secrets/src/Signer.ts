/**
 * The one file of the package that touches Effect's crypto and opens a held key's text: it reads a private key into one that signs by itself
 * and cannot be exported, makes a new one that cannot be exported either, takes the SPKI of its public key, and checks a signature.
 *
 * **Details**
 *
 * A key `generate` makes is made by WebCrypto as one that cannot be exported, so its private bytes never exist in our heap: only its SPKI
 * becomes bytes. Effect's own `generateKeyPair` is not used, since it makes keys that can be exported.
 *
 * A held key's PEM text is opened once, by `read`, and handed to Effect's `KeyFormat`. The key it gives holds a WebCrypto key imported as
 * not extractable, so no code of ours, and no later bug, can turn it back into bytes. The PKCS#8 bytes the import took pass through one
 * buffer that is zeroed once the import is done. Effect's crypto is marked unstable in this version, so a bump is read again: the laws
 * that name its algorithms and its known answers turn red when it moves.
 */
import * as Hidden from "@kalfa/diagnostics/Hidden";
import { Context, Effect, Layer, Redacted, Schema } from "effect";
import {
  Digest,
  KeyFormat,
  SecureRandom,
  Signature as EffectSignature,
  WebCrypto,
} from "effect/crypto";
import { Base64Url } from "effect/encoding";

import * as Name from "./Name.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import * as Signature from "./Signature.ts";

/**
 * A private key in our process. It signs, and shows its algorithm and its public key; nothing gives its private bytes.
 *
 * **Gotchas**
 *
 * A sign fails only as a defect: a key that `read` gave and that cannot sign is a fault in the crypto under it.
 *
 * @category models
 */
export interface PrivateKey {
  readonly algorithm: Signature.Algorithm;
  /** The public key, SubjectPublicKeyInfo DER. */
  readonly spki: Uint8Array;
  readonly sign: (bytes: Uint8Array) => Effect.Effect<Uint8Array>;
}

/**
 * Why a text is no key of an algorithm: it is no key at all (`kind`), or it is a key of another algorithm (`algorithm`). Its cause is
 * hidden, since Effect's own error may quote what it read.
 *
 * @category errors
 */
export class KeyRefused extends Schema.TaggedError<KeyRefused, { readonly brand: unique symbol }>()(
  "KeyRefused",
  {
    reason: Schema.Literals(["kind", "algorithm"]),
    cause: Hidden.Cause,
  },
) {}

/**
 * What signs with a held key.
 *
 * @category services
 */
export class Signer extends Context.Service<
  Signer,
  {
    /** Makes a key of the algorithm that cannot be exported: only its SPKI ever becomes bytes. A fault in the crypto under it is a defect. */
    readonly generate: (algorithm: Signature.Algorithm) => Effect.Effect<PrivateKey>;
    /** Reads PKCS#8 or PKCS#1 PEM text (RSA) or PKCS#8 PEM text (Ed25519) into a key that cannot be exported. */
    readonly read: (
      algorithm: Signature.Algorithm,
      text: Redacted.Redacted<string>,
    ) => Effect.Effect<PrivateKey, KeyRefused>;
    /** Checks a signature against a kept public key. */
    readonly verify: (
      key: typeof PublicKeys.PublicKey.Type,
      signature: Uint8Array,
      bytes: Uint8Array,
    ) => Effect.Effect<boolean>;
    /** `sha256:` and the base64url SHA-256 of the SPKI bytes: a held key's version. */
    readonly fingerprint: (spki: Uint8Array) => Effect.Effect<typeof Name.Version.Type>;
  }
>()("@kalfa/secrets/Signer") {}

/** The algorithm of Effect's crypto each of ours stands for. */
const effectAlgorithm = {
  rsaPkcs1v15Sha256: EffectSignature.rsaPkcs1v15Sha256,
  ed25519: EffectSignature.ed25519,
} as const;

/** The algorithm of WebCrypto each of ours is imported as. */
const importParams = {
  rsaPkcs1v15Sha256: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
  ed25519: { name: "Ed25519" },
} as const;

/** The algorithm of WebCrypto each of ours is made as: an RSA key has the size and exponent Effect's own `generateKeyPair` gives one. */
const generateParams = {
  rsaPkcs1v15Sha256: {
    name: "RSASSA-PKCS1-v1_5",
    hash: "SHA-256",
    modulusLength: 3072,
    publicExponent: new Uint8Array([1, 0, 1]),
  },
  ed25519: { name: "Ed25519" },
} as const;

/** A fault in the crypto under a key that read well. It says what failed and quotes nothing, since the crypto's own error may quote a key. */
class Broken extends Schema.TaggedError<Broken, { readonly brand: unique symbol }>()("Broken", {
  step: Schema.String,
}) {}

const broken = (step: string) => Effect.die(new Broken({ step }));

const make = Effect.gen(function* () {
  const signature = yield* EffectSignature.Signature;
  const digest = yield* Digest.Digest;
  const crypto = yield* WebCrypto.WebCrypto;

  /** An RSA key's public key as SPKI and its private key as PKCS#8 DER. */
  const rsaMaterial = Effect.fnUntraced(function* (
    key: EffectSignature.PrivateKey<EffectSignature.RsaPkcs1v15>,
  ) {
    const publicKey = yield* signature.publicKeyOf(key);

    return {
      spki: yield* KeyFormat.encode(KeyFormat.spki, publicKey),
      der: yield* KeyFormat.encode(KeyFormat.pkcs8, key),
    };
  });

  /** An Ed25519 key's public key as SPKI and its private key as PKCS#8 DER. */
  const edMaterial = Effect.fnUntraced(function* (
    key: EffectSignature.PrivateKey<EffectSignature.Ed25519>,
  ) {
    const publicKey = yield* signature.publicKeyOf(key);

    return {
      spki: yield* KeyFormat.encode(KeyFormat.spki, publicKey),
      der: yield* KeyFormat.encode(KeyFormat.pkcs8, key),
    };
  });

  /** Reads text as an RSA key, written as PKCS#8 or as PKCS#1: its two encodings, or Effect's error. */
  const decodeRsa = (text: string) =>
    KeyFormat.decodePrivate(
      KeyFormat.pem(KeyFormat.pkcs8),
      EffectSignature.rsaPkcs1v15Sha256,
      text,
    ).pipe(
      Effect.catch(() =>
        KeyFormat.decodePrivate(
          KeyFormat.pem(KeyFormat.pkcs1),
          EffectSignature.rsaPkcs1v15Sha256,
          text,
        ),
      ),
      Effect.flatMap(rsaMaterial),
    );

  /** Reads text as an Ed25519 key, written as PKCS#8, or fails with Effect's error. */
  const decodeEd = (text: string) =>
    KeyFormat.decodePrivate(KeyFormat.pem(KeyFormat.pkcs8), EffectSignature.ed25519, text).pipe(
      Effect.flatMap(edMaterial),
    );

  const decode = (algorithm: Signature.Algorithm, text: string) =>
    algorithm === Signature.ed25519 ? decodeEd(text) : decodeRsa(text);

  const read = Effect.fnUntraced(function* (
    algorithm: Signature.Algorithm,
    text: Redacted.Redacted<string>,
  ) {
    // The one place a held key's text is opened.
    const pem = Redacted.value(text);

    const { spki, der } = yield* decode(algorithm, pem).pipe(
      Effect.catch((failure) =>
        Effect.forEach(
          Signature.all.filter((other) => other !== algorithm),
          (other) =>
            decode(other, pem).pipe(
              // The body of a key only tried as another algorithm is zeroed too, since it is read for no more than the answer.
              Effect.map(({ der }) => {
                der.fill(0);

                return true;
              }),
              Effect.orElseSucceed(() => false),
            ),
          { concurrency: 1 },
        ).pipe(
          Effect.flatMap((readable) =>
            Effect.fail(
              new KeyRefused({
                reason: readable.includes(true) ? "algorithm" : "kind",
                cause: Redacted.make(failure),
              }),
            ),
          ),
        ),
      ),
    );

    // The buffer the import takes, which is zeroed with the first one once the import is done.
    const taken = der.slice();

    // oxlint-disable-next-line fabrika/no-promises -- edge: WebCrypto answers only with a Promise
    const imported = Effect.tryPromise({
      try: () =>
        crypto.subtle.importKey("pkcs8", taken, importParams[algorithm.name], false, ["sign"]),
      catch: () => new Broken({ step: "could not be imported" }),
    }).pipe(
      Effect.ensuring(
        Effect.sync(() => {
          der.fill(0);
          taken.fill(0);
        }),
      ),
    );

    const cryptoKey = yield* imported.pipe(Effect.orDie);

    const held = yield* EffectSignature.privateKeyFromCryptoKey(
      effectAlgorithm[algorithm.name],
      cryptoKey,
    ).pipe(Effect.catch(() => broken("could not be wrapped")));

    return privateKey(algorithm, spki, (bytes) =>
      signature.sign(held, bytes).pipe(Effect.catch(() => broken("could not sign"))),
    );
  });

  const generate = Effect.fnUntraced(function* (algorithm: Signature.Algorithm) {
    // oxlint-disable-next-line fabrika/no-promises -- edge: WebCrypto answers only with a Promise
    const made = yield* Effect.tryPromise({
      // Not extractable: WebCrypto keeps the private key, and no code of ours can turn it into bytes. A public key can always be exported.
      try: () =>
        crypto.subtle.generateKey(generateParams[algorithm.name], false, ["sign", "verify"]),
      catch: () => new Broken({ step: "could not be made" }),
    }).pipe(Effect.orDie);

    if (!("privateKey" in made)) {
      return yield* broken("was made as one key, not a pair");
    }

    // oxlint-disable-next-line fabrika/no-promises -- edge: WebCrypto answers only with a Promise
    const spki = yield* Effect.tryPromise({
      try: () => crypto.subtle.exportKey("spki", made.publicKey),
      catch: () => new Broken({ step: "could not show its public key" }),
    }).pipe(Effect.orDie);

    const held = yield* EffectSignature.privateKeyFromCryptoKey(
      effectAlgorithm[algorithm.name],
      made.privateKey,
    ).pipe(Effect.catch(() => broken("could not be wrapped")));

    return privateKey(algorithm, new Uint8Array(spki), (bytes) =>
      signature.sign(held, bytes).pipe(Effect.catch(() => broken("could not sign"))),
    );
  });

  const verify = (key: typeof PublicKeys.PublicKey.Type, signed: Uint8Array, bytes: Uint8Array) => {
    const algorithm =
      Signature.all.find((each) => each.name === key.algorithm) ?? Signature.rsaPkcs1v15Sha256;

    return KeyFormat.decodePublic(KeyFormat.spki, effectAlgorithm[algorithm.name], key.spki).pipe(
      Effect.flatMap((publicKey) => signature.verify(publicKey, signed, bytes)),
      Effect.catch(() => broken("could not be checked")),
    );
  };

  const fingerprint = (spki: Uint8Array) =>
    digest
      .digest(Digest.sha256, spki)
      .pipe(Effect.map((hash) => Name.Version.make(`sha256:${Base64Url.encode(hash)}`)));

  return Signer.of({ generate, read, verify, fingerprint });
});

/** A key that shows its algorithm and its public key and nothing more, under any rendering. */
const privateKey = (
  algorithm: Signature.Algorithm,
  spki: Uint8Array,
  sign: (bytes: Uint8Array) => Effect.Effect<Uint8Array>,
): PrivateKey => {
  const key: PrivateKey = { algorithm, spki, sign };
  const shown = `PrivateKey { algorithm: ${algorithm.name} }`;

  Object.defineProperties(key, {
    toJSON: { value: () => ({ algorithm: algorithm.name }) },
    toString: { value: () => shown },
    [Symbol.for("nodejs.util.inspect.custom")]: { value: () => shown },
  });

  return Object.freeze(key);
};

/**
 * The `Signer` on Effect's WebCrypto layers, which read the `WebCrypto` reference.
 *
 * @category layers
 */
export const layer: Layer.Layer<Signer> = Layer.effect(Signer, make).pipe(
  Layer.provide(
    Layer.mergeAll(
      EffectSignature.layerWebCrypto.pipe(Layer.provide(SecureRandom.layerWebCrypto)),
      Digest.layerWebCrypto,
    ),
  ),
);
