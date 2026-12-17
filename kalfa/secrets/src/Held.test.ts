// The laws of a store that only holds and signs through `signingFromHeld` (H1 and H2): each signing reads the held text into a key in memory, signs and
// drops it; the version is the fingerprint of the key's public key, so it follows the key and not the held store's own label; a text that is no key is
// `Missing`; and the store sits in the place `memory`. H1 runs on the stand-in `Signer`, H2 on Effect's own crypto, so both run on every pull request.
import { expect, it } from "@effect/vitest";
import { Cause, Effect, Exit, Layer, Option, Predicate } from "effect";
import { Hex } from "effect/encoding";

import type * as Errors from "./Errors.ts";
import { ITEM, nameAt } from "./Fetch.test-support.ts";
import * as MemoryStore from "./MemoryStore.ts";
import * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import { SEED } from "./Secrets.test-support.ts";
import {
  armoredText,
  declareKey,
  declareKeyIn,
  heldBox,
  objectFor,
  signAs,
  signDeps,
  signEnvironment,
  signTexture,
  seedAt,
  heldValue,
} from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import { bytesClasses, standIn, VECTOR } from "./Signer.test-support.ts";
import * as Signer from "./Signer.ts";
import * as Store from "./Store.ts";

/** The first typed failure of an exit, or nothing. */
const failure = <A, E>(exit: Exit.Exit<A, E>): Option.Option<E> =>
  Exit.isFailure(exit) ? Cause.findErrorOption(exit.cause) : Option.none();

/** What a failed sign says in a few words: `missing` and why, or the tag. */
const said = (
  error:
    | Errors.SecretMissing
    | Errors.SecretsUnavailable
    | Errors.SecretsRefused
    | Errors.RouteMissing
    | Errors.RouteRefused,
): string => (Predicate.isTagged(error, "SecretMissing") ? `missing ${error.reason}` : error._tag);

const secretName = (
  texture: typeof signTexture extends import("effect").Arbitrary.Arbitrary<infer A> ? A : never,
) => nameAt(texture.names, 0);

// H1. Plant: take the held store's own version (the same text twice has two versions); hash the PEM text for the version (the fingerprint check fails);
// let the text in armor that is no key sign; keep the wrapped store's place (the start check no longer refuses a key accepting `store`); read the first
// form only (the PKCS#1 text is `Missing kind`); let a key of another algorithm sign (n); answer `Missing kind` for nothing there (l).
it.effect.prop(
  "H1 held signing: signingFromHeld over a store that only holds signs with a text in both forms, its version is the fingerprint of the key's SPKI, the same for the same key and new for another so a changed text records Rotated, a text that is no key is Missing kind and one of another algorithm Missing algorithm, and its place is memory",
  { texture: signTexture },
  ({ texture }) =>
    Effect.gen(function* () {
      const secret = secretName(texture);
      const key = declareKey(secret);
      const bytes = bytesClasses(texture.bytes)[3]?.bytes ?? new Uint8Array(0);
      const route = [{ name: secret, store: "held", item: ITEM }];

      for (const form of ["pkcs8", "pkcs1"] as const) {
        const stand = standIn();
        const held = heldBox("held");
        const store = Store.signingFromHeld(held.store);
        const first = stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, 0));
        const second = stand.key(Signature.rsaPkcs1v15Sha256, seedAt(texture, 1));
        const text = (seed: number) =>
          stand.text(Signature.rsaPkcs1v15Sha256, seedAt(texture, seed), form);

        expect(store.id, `${form}: the wrapped store keeps its id`).toBe("held");
        expect(
          store.place,
          `${form}: and sits in memory, since the key is in our process while it signs`,
        ).toBe("memory");
        expect(store.holds, `${form}: and still holds`).toBe(held.store.holds);

        const seen = yield* Effect.gen(function* () {
          const signer = yield* Signer.Signer;
          const versionFrom = (each: Signer.PrivateKey) => signer.fingerprint(each.spki);

          held.put(ITEM, text(0));

          const one = yield* signAs(key, objectFor(secret), bytes);

          // The same text put again is another version of the held store's, and the same key.
          held.put(ITEM, text(0));

          const again = yield* signAs(key, objectFor(secret), bytes);

          held.put(ITEM, text(1));

          const changed = yield* signAs(key, objectFor(secret), bytes);

          const kept = yield* PublicKeys.PublicKeys.use((slot) =>
            slot.read(Name.SecretName.make(secret)),
          );
          const facts = yield* MemoryStore.Recorded.use((recorded) => recorded.facts);

          return {
            versions: [one.version, again.version, changed.version],
            expected: [
              yield* versionFrom(first),
              yield* versionFrom(first),
              yield* versionFrom(second),
            ],
            checks: yield* Effect.forEach(
              [one, changed],
              (signed) =>
                Effect.gen(function* () {
                  const own = kept.find((each) => each.version === signed.version);

                  return own === undefined
                    ? false
                    : yield* signer.verify(own, signed.signature, bytes);
                }),
              { concurrency: 1 },
            ),
            facts: facts.map((fact) => ({ tag: fact._tag, version: fact.version })),
            kept: kept.map((each) => each.version),
          };
        }).pipe(
          Effect.provide(
            signEnvironment([store], [key], route, signDeps()).pipe(
              Layer.provideMerge(stand.layer),
            ),
          ),
        );

        expect(
          seen.versions,
          `${form}: the fingerprint of the key's SPKI, and not the held store's label`,
        ).toEqual(seen.expected);
        expect(seen.versions[0], `${form}: the same text gives the same version`).toBe(
          seen.versions[1],
        );
        expect(seen.versions[2], `${form}: and another key a new one`).not.toBe(seen.versions[0]);
        expect(
          seen.checks,
          `${form}: each signature checks with the public key kept for its version`,
        ).toEqual([true, true]);
        expect(seen.kept, `${form}: two public keys kept`).toEqual([
          seen.versions[0],
          seen.versions[2],
        ]);
        expect(
          seen.facts,
          `${form}: a changed text records Rotated once, and the same text again does not`,
        ).toEqual([
          { tag: "Signed", version: seen.versions[0] },
          { tag: "Signed", version: seen.versions[0] },
          { tag: "Rotated", version: seen.versions[2] },
          { tag: "Signed", version: seen.versions[2] },
        ]);

        // What is held and signs nothing: text that is no key, a key of another algorithm, and nothing at all.
        const refused = [
          { id: "e", hold: armoredText(texture.value), says: "missing kind" },
          { id: "plain text", hold: heldValue(texture), says: "missing kind" },
          {
            id: "n",
            hold: stand.text(Signature.ed25519, seedAt(texture, 2), "pkcs8"),
            says: "missing algorithm",
          },
          { id: "l", hold: "", says: "missing absent" },
        ] as const;

        for (const each of refused) {
          // A hold of nothing is `held.remove`, and the empty text is nothing too.
          held.put(ITEM, each.hold);

          const exit = yield* signAs(key, objectFor(secret), bytes).pipe(
            Effect.provide(
              signEnvironment([store], [key], route, signDeps()).pipe(
                Layer.provideMerge(stand.layer),
              ),
            ),
            Effect.exit,
          );

          expect(Option.map(failure(exit), said), `${form}: ${each.id}`).toEqual(
            Option.some(each.says),
          );
        }

        // The place: a key that accepts only a store's own place is refused when the app starts, and one that accepts memory builds.
        for (const place of ["store", "runtime"] as const) {
          const strict = yield* Layer.build(
            signEnvironment([store], [declareKeyIn(secret, place)], route, signDeps()).pipe(
              Layer.provideMerge(stand.layer),
            ),
          ).pipe(Effect.scoped, Effect.exit);

          expect(
            Option.map(failure(strict), (error) =>
              Predicate.isTagged(error, "RouteRefused")
                ? { reason: error.reason, place: error.place }
                : error._tag,
            ),
            `${form}: a key accepting ${place} is refused for the place`,
          ).toEqual(Option.some({ reason: "place", place: "memory" }));
        }

        const loose = yield* Layer.build(
          signEnvironment([store], [declareKeyIn(secret, "memory")], route, signDeps()).pipe(
            Layer.provideMerge(stand.layer),
          ),
        ).pipe(Effect.scoped, Effect.exit);

        expect(Exit.isSuccess(loose), `${form}: a key accepting memory builds`).toBe(true);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);

// H2. Plant: read PKCS#1 text as PKCS#8 (the PKCS#1 form of the vector key is refused); take the held store's version; hash the text for the version.
it.effect(
  "H2 vector: with Effect's own crypto, signingFromHeld over a store that holds the vector key as PKCS#1 and as PKCS#8 PEM signs the payload with the known signature, and its version is the known fingerprint of the SPKI",
  () =>
    // vector: the key, payload, signature and SPKI of C2; the real read of each form is a fact of that one key, not of drawn inputs.
    Effect.gen(function* () {
      const secret = "github/app-key";
      const key = declareKey(secret);

      for (const [form, text] of [
        ["pkcs1", VECTOR.pkcs1],
        ["pkcs8", VECTOR.pkcs8],
      ] as const) {
        const held = heldBox("held");

        held.put(ITEM, text);

        const store = Store.signingFromHeld(held.store);

        const signed = yield* signAs(key, objectFor(secret), VECTOR.payload).pipe(
          Effect.provide(
            signEnvironment(
              [store],
              [key],
              [{ name: secret, store: "held", item: ITEM }],
              signDeps(),
            ).pipe(Layer.provideMerge(Signer.layer)),
          ),
        );

        expect(Hex.encode(signed.signature), `${form}: the known signature`).toBe(
          Hex.encode(VECTOR.signature),
        );
        expect(signed.version, `${form}: the known fingerprint of the SPKI`).toBe(
          VECTOR.fingerprint,
        );
      }
    }),
);
