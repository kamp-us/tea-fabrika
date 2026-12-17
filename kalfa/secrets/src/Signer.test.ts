// The laws of the `Signer` (C1 to C4): a key read from a text signs bytes that check with its public key, the real one answers as a known answer
// does, our algorithm names are Effect's, and a key it holds cannot come back as bytes. C1 runs on the stand-in and on the real `Signer.layer`
// (the same laws, two subjects), the rest on the real one. Everything runs in memory on Node's own WebCrypto, so it runs on every pull request.
import { expect, it } from "@effect/vitest";
import { Arbitrary, Effect, Layer, Redacted, Schema } from "effect";
import { Signature as EffectSignature, WebCrypto } from "effect/crypto";
import { Hex } from "effect/encoding";
import { vi } from "vitest";

import * as PublicKeys from "./PublicKeys.ts";
import { between, marker, SEED } from "./Secrets.test-support.ts";
import * as Signature from "./Signature.ts";
import {
  armor,
  bytesClasses,
  bytesTexture,
  type Form,
  keptKey,
  realKey,
  standIn,
  VECTOR,
  watchedCrypto,
} from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";

/** The PKCS#8 bodies `KeyFormat.encode` has handed out, each the very array the caller got: C5 reads them. */
const handed: Array<Uint8Array> = [];

// From effect 4.2 the PKCS#8 body `encode` hands `Signer` is a fresh array no WebCrypto call sees, so the law watches `encode` itself. The
// wrap only records what it answers, so every other law here runs on Effect's own `encode`.
vi.mock("effect/crypto", async (importOriginal) => {
  const real = await importOriginal<typeof import("effect/crypto")>();
  const isPkcs8 = (format: unknown) => format === real.KeyFormat.pkcs8;
  const encode: typeof real.KeyFormat.encode = (format, key) =>
    Effect.tap(real.KeyFormat.encode(format, key), (body) =>
      Effect.sync(() => {
        if (isPkcs8(format) && body instanceof Uint8Array) {
          handed.push(body);
        }
      }),
    );

  return { ...real, KeyFormat: { ...real.KeyFormat, encode } };
});

/** What a subject of the signer laws gives: the `Signer` to test, and the texts a person would put in a store for each key of a pool. */
interface Subject {
  readonly layer: Layer.Layer<Signer.Signer>;
  readonly texts: (
    algorithm: Signature.Algorithm,
    index: 0 | 1,
  ) => ReadonlyArray<{ readonly form: Form; readonly text: string }>;
}

const drawn = Arbitrary.all({
  seed: marker,
  bytes: bytesTexture,
  flip: between(0, 1023),
  plain: marker,
});

/** The refused texts of one algorithm: text that is no key, text in a key's armor that is no key, and a text for a key of the other algorithm. */
const refusals = (
  subject: Subject,
  algorithm: Signature.Algorithm,
  texture: { readonly plain: string },
): ReadonlyArray<{
  readonly id: string;
  readonly text: string;
  readonly reason: "kind" | "algorithm";
}> => {
  const other = Signature.all.find((each) => each !== algorithm) ?? algorithm;
  const [otherKey] = subject.texts(other, 0);

  return [
    { id: "plain text", text: texture.plain, reason: "kind" },
    { id: "the empty text", text: "", reason: "kind" },
    {
      id: "armor around no key",
      text: armor("pkcs8", [`${texture.plain}${"A".repeat(40)}`.slice(0, 64)]),
      reason: "kind",
    },
    { id: "armor around words", text: armor("pkcs8", [texture.plain]), reason: "kind" },
    { id: "a key of the other algorithm", text: otherKey?.text ?? "", reason: "algorithm" },
  ];
};

/** A copy of `bytes` with one byte changed, or one byte added to the empty bytes. */
const changed = (bytes: Uint8Array, at: number): Uint8Array => {
  if (bytes.length === 0) {
    return new Uint8Array([1]);
  }

  const copy = bytes.slice();
  const index = at % copy.length;

  copy[index] = (copy[index] ?? 0) ^ 0xff;

  return copy;
};

/**
 * The laws of a `Signer`, on one subject: every one of its keys, written in every form it takes, signs every class of bytes and checks, and a text
 * that is no key of the algorithm is refused for the right reason.
 */
const signerLaws = (name: string, make: (seed: string) => Subject, runs: number) => {
  // Plant: make the stand-in's `verify` ignore the bytes (a changed byte checks); report `kind` for every refusal (the other algorithm's key is red);
  // let the live `read` take PKCS#8 only (the PKCS#1 form of an RSA key is refused); verify against any key (another key's SPKI checks); give every
  // SPKI one fingerprint (two keys have one).
  it.effect.prop(
    `C1 ${name} signs and checks: a key read from each form of each algorithm signs every class of bytes that verify checks with its SPKI, a changed byte or another key's SPKI checks false, a fingerprint is the same for one SPKI and differs for two, and a text that is no key is refused as kind and a key of another algorithm as algorithm`,
    { texture: drawn },
    ({ texture }) => {
      const subject = make(texture.seed);

      return Effect.gen(function* () {
        const signer = yield* Signer.Signer;
        const classes = bytesClasses(texture.bytes);

        expect(
          classes.map((each) => each.id),
          "the generator reaches every class of bytes",
        ).toEqual(["empty", "one byte", "64 KB", "a key's text"]);

        const forms: Array<string> = [];

        for (const algorithm of Signature.all) {
          const fingerprints: Array<string> = [];

          for (const index of [0, 1] as const) {
            const written = subject.texts(algorithm, index);
            const others = subject.texts(algorithm, index === 0 ? 1 : 0);

            const otherSpki = yield* Effect.map(
              signer.read(algorithm, Redacted.make(others[0]?.text ?? "")),
              (key) => key.spki,
            );

            for (const { form, text } of written) {
              forms.push(`${algorithm.name} ${form}`);

              const key = yield* signer.read(algorithm, Redacted.make(text));
              const version = yield* signer.fingerprint(key.spki);
              const publicKey = keptKey(key, version);

              expect(key.algorithm, `${algorithm.name} ${form}: the algorithm it was read as`).toBe(
                algorithm,
              );

              for (const each of classes) {
                const signature = yield* key.sign(each.bytes);
                const label = `${algorithm.name} ${form} ${each.id}`;

                expect(
                  yield* signer.verify(publicKey, signature, each.bytes),
                  `${label}: its own signature checks`,
                ).toBe(true);
                expect(
                  yield* signer.verify(publicKey, signature, changed(each.bytes, texture.flip)),
                  `${label}: a changed byte does not`,
                ).toBe(false);
                expect(
                  yield* signer.verify({ ...publicKey, spki: otherSpki }, signature, each.bytes),
                  `${label}: another key's SPKI does not`,
                ).toBe(false);
              }

              expect(
                yield* signer.fingerprint(key.spki),
                `${algorithm.name} ${form}: one SPKI, one fingerprint`,
              ).toBe(version);
              fingerprints.push(`${index}:${version}`);
            }
          }

          const byKey = [0, 1].map(
            (index) =>
              new Set(
                fingerprints
                  .filter((each) => each.startsWith(`${index}:`))
                  .map((each) => each.slice(2)),
              ),
          );

          expect(
            byKey.map((each) => each.size),
            `${algorithm.name}: each key has one fingerprint, whatever form it was read from`,
          ).toEqual([1, 1]);
          expect(
            [...(byKey[0] ?? []), ...(byKey[1] ?? [])].length,
            `${algorithm.name}: and the two keys have two`,
          ).toBe(2);
          expect(
            new Set([...(byKey[0] ?? []), ...(byKey[1] ?? [])]).size,
            `${algorithm.name}: different ones`,
          ).toBe(2);

          for (const refused of refusals(subject, algorithm, texture)) {
            const error = yield* signer
              .read(algorithm, Redacted.make(refused.text))
              .pipe(Effect.flip);

            expect(error._tag, `${algorithm.name}: ${refused.id}`).toBe("KeyRefused");
            expect(error.reason, `${algorithm.name}: ${refused.id}: the reason`).toBe(
              refused.reason,
            );
          }
        }

        expect(forms.toSorted(), "the generator reaches every form of every algorithm").toEqual(
          [
            "ed25519 pkcs8",
            "ed25519 pkcs8",
            "rsaPkcs1v15Sha256 pkcs1",
            "rsaPkcs1v15Sha256 pkcs1",
            "rsaPkcs1v15Sha256 pkcs8",
            "rsaPkcs1v15Sha256 pkcs8",
          ].toSorted(),
        );
      }).pipe(Effect.provide(subject.layer));
    },
    { arbitrary: { runs, seed: SEED } },
  );
};

signerLaws(
  "stand-in",
  (seed) => {
    const stand = standIn();

    return {
      layer: stand.layer,
      texts: (algorithm, index) =>
        algorithm === Signature.rsaPkcs1v15Sha256
          ? [
              { form: "pkcs1", text: stand.text(algorithm, `${seed}-${index}`, "pkcs1") },
              { form: "pkcs8", text: stand.text(algorithm, `${seed}-${index}`, "pkcs8") },
            ]
          : [{ form: "pkcs8", text: stand.text(algorithm, `${seed}-${index}`, "pkcs8") }],
    };
  },
  200,
);

signerLaws(
  "real",
  () => ({
    layer: Signer.layer,
    texts: (algorithm, index) => {
      const key = realKey(algorithm, index);

      return key.pkcs1 === undefined
        ? [{ form: "pkcs8", text: key.pkcs8 }]
        : [
            { form: "pkcs1", text: key.pkcs1 },
            { form: "pkcs8", text: key.pkcs8 },
          ];
    },
  }),
  5,
);

// C2. Plant: map `rsaPkcs1v15Sha256` to Effect's `rsaPssSha256` (the signature differs from the known one); read PKCS#1 text as PKCS#8 (the PKCS#1
// form is refused); take the fingerprint of the PKCS#8 bytes (the known fingerprint differs).
it.effect(
  "C2 vector: the real Signer reads the vector key as PKCS#1 and as PKCS#8 PEM, its signature over the payload equals the known one byte for byte, and its SPKI and fingerprint equal the known ones",
  () =>
    // vector: a 2048-bit RSA key made for this law, signed once by `node:crypto`; no drawn input says what a given key signs to.
    Effect.gen(function* () {
      const signer = yield* Signer.Signer;

      for (const [form, text] of [
        ["pkcs1", VECTOR.pkcs1],
        ["pkcs8", VECTOR.pkcs8],
      ] as const) {
        const key = yield* signer.read(Signature.rsaPkcs1v15Sha256, Redacted.make(text));
        const signature = yield* key.sign(VECTOR.payload);

        expect(Hex.encode(signature), `${form}: the signature, byte for byte`).toBe(
          Hex.encode(VECTOR.signature),
        );
        expect(Hex.encode(key.spki), `${form}: the SPKI`).toBe(Hex.encode(VECTOR.spki));
        expect(yield* signer.fingerprint(key.spki), `${form}: the fingerprint`).toBe(
          VECTOR.fingerprint,
        );
        expect(
          yield* signer.verify(keptKey(key, VECTOR.fingerprint), VECTOR.signature, VECTOR.payload),
          `${form}: the known signature checks with its SPKI`,
        ).toBe(true);
      }
    }).pipe(Effect.provide(Signer.layer)),
);

// C3. Plant: rename our RSA algorithm `rs256` (it no longer has Effect's name); drop `ed25519` from `AlgorithmName` (it lists one name fewer);
// add a name to `AlgorithmName` that `all` lacks.
it("C3 pinned: each of Signature.all has the name of the Effect value Signer.ts maps it to, and AlgorithmName lists exactly our names", () => {
  // pinned: Effect 4.1.3's algorithm values and the names a kept public key writes; a bump of Effect that renames one is read again here.
  expect(
    Signature.all.map((each) => each.name),
    "our names, in order",
  ).toEqual([EffectSignature.rsaPkcs1v15Sha256.name, EffectSignature.ed25519.name]);
  expect(Signature.rsaPkcs1v15Sha256.name, "our RSA algorithm has Effect's name").toBe(
    EffectSignature.rsaPkcs1v15Sha256.name,
  );
  expect(Signature.ed25519.name, "our Ed25519 has Effect's name").toBe(
    EffectSignature.ed25519.name,
  );
  expect(
    Signature.AlgorithmName.literals.toSorted(),
    "the names a kept key can hold are exactly ours",
  ).toEqual(Signature.all.map((each) => each.name).toSorted());
  expect(
    Signature.all.map((each) => Schema.is(Signature.AlgorithmName)(each.name)),
    "each of ours is such a name",
  ).toEqual([true, true]);
  expect(
    Schema.is(PublicKeys.PublicKey)({ version: "1", algorithm: "rsaPss", spki: new Uint8Array(1) }),
    "and a name of Effect's that is not ours is none",
  ).toBe(false);
});

// C5. Plant: skip the zeroing of the body a kept key is written out as (`der.fill(0)` after the import); skip the zeroing of the body of a key that is
// only tried as another algorithm (the refused read leaves it); skip the zeroing of the buffer the import takes; import the body itself and zero only
// the copy.
it.effect(
  "C5 scenario: every PKCS#8 body a read of a key text is handed, kept or only tried as another algorithm than the one asked, is all zeros once read returns, and a kept key's one import took a buffer that is all zeros too, while a refused key is imported by no code of ours",
  () =>
    // scenario: the class is finite and each cell takes a real key, so every cell of (the text's algorithm and form, the algorithm asked) is run once.
    // Each real key text reads as its own algorithm, so every cell is handed at least one body: the kept read's, or the refused read's try as the other.
    Effect.gen(function* () {
      const real = yield* WebCrypto.WebCrypto;

      const texts = Signature.all.flatMap((algorithm) =>
        (algorithm === Signature.rsaPkcs1v15Sha256
          ? (["pkcs1", "pkcs8"] as const)
          : (["pkcs8"] as const)
        ).map((form) => ({ algorithm, form, text: realKey(algorithm, 0)[form] ?? "" })),
      );

      const cells = texts.flatMap((each) => Signature.all.map((asked) => ({ ...each, asked })));

      expect(cells.length, "every cell is run: each text, asked as each algorithm").toBe(
        (Signature.all.length + 1) * Signature.all.length,
      );

      for (const cell of cells) {
        const { crypto, kept } = watchedCrypto(real);

        handed.length = 0;

        const exit = yield* Effect.flatMap(Signer.Signer, (signer) =>
          signer.read(cell.asked, Redacted.make(cell.text)),
        ).pipe(
          // The reference is read where `read` runs, as well as where the layer is built: Effect's `KeyFormat` takes its WebCrypto from the caller.
          Effect.provide(Layer.provideMerge(Signer.layer, WebCrypto.layer(crypto))),
          Effect.exit,
        );

        const label = `${cell.algorithm.name} ${cell.form} asked as ${cell.asked.name} (${exit._tag})`;
        const keptKey = cell.algorithm === cell.asked;

        expect(
          keptKey ? exit._tag : "Failure",
          `${label}: a key is kept when it is of the algorithm asked, and refused when it is not`,
        ).toBe(exit._tag);
        expect(
          handed.length,
          `${label}: a body was handed, so the check has one to look at`,
        ).toBeGreaterThan(0);
        expect(
          handed.map((body) => body.length > 0 && body.every((byte) => byte === 0)),
          `${label}: every PKCS#8 body the read was handed is all zeros now`,
        ).toEqual(handed.map(() => true));

        const ours = kept.imports.filter((each) => !each.extractable);

        expect(
          ours.map((each) => each.buffer.length > 0 && each.buffer.every((byte) => byte === 0)),
          `${label}: a kept key's one import took a buffer that is all zeros now, and a refused key was imported by no code of ours`,
        ).toEqual(keptKey ? [true] : []);
      }
    }),
);

// C4. Plant: import with `extractable: true` (the key's bytes come back); skip the zeroing (the buffer the import took keeps the key); give
// `PrivateKey` an enumerable `der` field (the fields check fails); leave the key unfrozen.
it.effect(
  "C4 scenario: a key from Signer.read has exactly the fields algorithm, spki and sign and is frozen, the key under it cannot be exported, and the PKCS#8 buffer the import took is all zeros once read returns",
  () =>
    // scenario: the vector key. Whether a key can be exported and whether a buffer was zeroed are facts of one key, not of drawn inputs.
    Effect.gen(function* () {
      const real = yield* WebCrypto.WebCrypto;
      const { crypto, kept } = watchedCrypto(real);

      const key = yield* Effect.gen(function* () {
        const signer = yield* Signer.Signer;

        return yield* signer.read(Signature.rsaPkcs1v15Sha256, Redacted.make(VECTOR.pkcs1));
      }).pipe(Effect.provide(Layer.provide(Signer.layer, WebCrypto.layer(crypto))));

      expect(Object.keys(key).toSorted(), "its fields").toEqual(["algorithm", "sign", "spki"]);
      expect(Object.isFrozen(key), "frozen").toBe(true);

      const ours = kept.imports.filter((each) => !each.extractable);

      expect(
        ours.length,
        "the key was imported once as one that cannot be exported, through the WebCrypto it was given",
      ).toBe(1);
      expect(
        ours.map((each) => each.buffer.length > 0 && each.buffer.every((byte) => byte === 0)),
        "and the PKCS#8 buffer that import took is all zeros now",
      ).toEqual([true]);

      // The key still signs, and its signature is the known one.
      expect(Hex.encode(yield* key.sign(VECTOR.payload)), "and it still signs").toBe(
        Hex.encode(VECTOR.signature),
      );

      const [held, ...more] = kept.signedWith;

      expect(more, "which signed with one key").toEqual([]);

      if (held === undefined) {
        return yield* Effect.die("the sign used no WebCrypto key");
      }

      expect(held.extractable, "the key it signed with is not extractable").toBe(false);
      expect(held.usages, "and only signs").toEqual(["sign"]);

      const under = yield* EffectSignature.privateKeyFromCryptoKey(
        EffectSignature.rsaPkcs1v15Sha256,
        held,
      );
      const refused = yield* EffectSignature.toBytes(under).pipe(Effect.flip);

      expect(refused.reason._tag, "Effect's own export of it").toBe("NotExtractable");
      expect(
        yield* Effect.tryPromise({
          try: () => crypto.subtle.exportKey("pkcs8", held),
          catch: () => "refused" as const,
        }).pipe(
          Effect.exit,
          Effect.map((exit) => exit._tag),
        ),
        "and WebCrypto's",
      ).toBe("Failure");

      // Nothing it shows holds the key.
      const shown = [String(key), JSON.stringify(key)];

      expect(
        shown.filter(
          (text) =>
            text.includes(VECTOR.pkcs1.split("\n")[1] ?? "x") ||
            text.includes(VECTOR.pkcs8.split("\n")[1] ?? "x"),
        ),
        "its display holds no line of the text it was read from",
      ).toEqual([]);
    }),
);
