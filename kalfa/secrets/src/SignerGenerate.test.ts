// The law of `Signer.generate` (S6): a key it makes signs bytes that check against its public key, each call makes another key, WebCrypto is asked
// once for a key that cannot be exported and never for its PKCS#8 bytes, an RSA key has Effect's own size and exponent, and the key shows only its
// algorithm. It runs on the real `Signer` over Node's own WebCrypto, so it runs on every pull request; RSA keys take long to make, so it runs a few times.
import { createPublicKey } from "node:crypto";
import { inspect } from "node:util";

import { expect, it } from "@effect/vitest";
import { Effect, Layer } from "effect";
import { WebCrypto } from "effect/crypto";
import { Hex } from "effect/encoding";

import { SEED } from "./Secrets.test-support.ts";
import * as Signature from "./Signature.ts";
import { bytesClasses, bytesTexture, keptKey, watchedCrypto } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";

/** What WebCrypto names each of our algorithms when it makes a key. */
const WEB_NAMES = { rsaPkcs1v15Sha256: "RSASSA-PKCS1-v1_5", ed25519: "Ed25519" } as const;

/** The size and exponent Effect's own `generateKeyPair` gives an RSA key, which a made key matches. */
const RSA = { modulusLength: 3072, publicExponent: 65537n } as const;

// S6. Plant: make the key with `extractable: true`; make it with Effect's `generateKeyPair` (it exports the key and makes it extractable); make an RSA key of
// 2048 bits; give back a key with no rendering guard.
it.effect.prop(
  "S6 generate: for each algorithm, generate makes a key of it that signs every class of bytes that verify checks against its fingerprint, algorithm and SPKI, a second call makes another SPKI, WebCrypto is asked once per call for a key that cannot be exported and only signs and verifies, never to write or read PKCS#8, an RSA key is 3072 bits with exponent 65537, and the key shows only its algorithm however it is rendered",
  { bytes: bytesTexture },
  ({ bytes }) =>
    Effect.gen(function* () {
      const classes = bytesClasses(bytes);
      const real = yield* WebCrypto.WebCrypto;

      expect(
        classes.map((each) => each.id),
        "the generator reaches every class of bytes",
      ).toEqual(["empty", "one byte", "64 KB", "a key's text"]);

      for (const algorithm of Signature.all) {
        const label = algorithm.name;
        const { crypto, kept } = watchedCrypto(real);

        const { first, second, checks } = yield* Effect.gen(function* () {
          const signer = yield* Signer.Signer;
          const first = yield* signer.generate(algorithm);
          const second = yield* signer.generate(algorithm);
          const publicKey = keptKey(first, yield* signer.fingerprint(first.spki));
          const checks: Array<{
            readonly id: string;
            readonly checks: boolean;
            readonly other: boolean;
          }> = [];

          for (const each of classes) {
            const signature = yield* first.sign(each.bytes);
            const otherKey = keptKey(second, yield* signer.fingerprint(second.spki));

            checks.push({
              id: each.id,
              checks: yield* signer.verify(publicKey, signature, each.bytes),
              other: yield* signer.verify(otherKey, signature, each.bytes),
            });
          }

          return { first, second, checks };
        }).pipe(Effect.provide(Layer.provideMerge(Signer.layer, WebCrypto.layer(crypto))));

        expect(first.algorithm, `${label}: a key of the algorithm asked`).toBe(algorithm);
        expect(Object.keys(first).toSorted(), `${label}: its fields`).toEqual([
          "algorithm",
          "sign",
          "spki",
        ]);
        expect(Object.isFrozen(first), `${label}: frozen`).toBe(true);
        expect(
          checks,
          `${label}: its signature over every class of bytes checks with its public key and not with the other's`,
        ).toEqual(classes.map((each) => ({ id: each.id, checks: true, other: false })));
        expect(Hex.encode(second.spki), `${label}: a second call makes another key`).not.toBe(
          Hex.encode(first.spki),
        );

        expect(
          kept.generated,
          `${label}: WebCrypto made two keys, neither of which can be exported, which only sign and verify`,
        ).toEqual([
          { algorithm: WEB_NAMES[algorithm.name], extractable: false, usages: ["sign", "verify"] },
          { algorithm: WEB_NAMES[algorithm.name], extractable: false, usages: ["sign", "verify"] },
        ]);
        expect(kept.exported, `${label}: no PKCS#8 body was written out`).toEqual([]);
        expect(kept.imports, `${label}: and none was read in`).toEqual([]);

        const details = createPublicKey({
          key: Buffer.from(first.spki),
          format: "der",
          type: "spki",
        }).asymmetricKeyDetails;

        if (algorithm === Signature.rsaPkcs1v15Sha256) {
          expect(
            { modulusLength: details?.modulusLength, publicExponent: details?.publicExponent },
            `${label}: Effect's own size and exponent`,
          ).toEqual(RSA);
        }

        const shown = `PrivateKey { algorithm: ${algorithm.name} }`;

        expect(
          [JSON.stringify(first), String(first), inspect(first)],
          `${label}: every rendering shows only the algorithm`,
        ).toEqual([JSON.stringify({ algorithm: algorithm.name }), shown, shown]);
      }
    }),
  { arbitrary: { runs: 3, seed: SEED }, timeout: 120_000 },
);
