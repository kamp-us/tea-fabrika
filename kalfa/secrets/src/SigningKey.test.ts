// N3, the guard where the types have a hole: `SigningKey.given` and `SigningKey.make` check the name, the algorithm and the place when the module that
// declares the key loads, so a cast or `any` that gets past the types stops the app at once and no use ever meets it. They run in memory on every pull
// request.
import { expect, it } from "@effect/vitest";
import { Context, Effect } from "effect";

import * as Name from "./Name.ts";
import {
  ACCEPTED_NAME_CLASSES,
  acceptedNames,
  nameTexture,
  REFUSED_NAME_CLASSES,
  refusedNames,
  SEED,
} from "./Secrets.test-support.ts";
import { MaySign } from "./Sign.test-support.ts";
import * as Signature from "./Signature.ts";
import * as SigningKey from "./SigningKey.ts";

class MayRotate extends Context.Service<MayRotate, { readonly object: string }>()(
  "@kalfa/secrets/test/MayRotate",
) {}

/** A given key declared from a drawn name, an algorithm and a place: the checks that stand where the types stop are stepped over here. */
const given = (name: string, algorithm: Signature.Algorithm, place: string) =>
  // @ts-expect-error a drawn name is plain text, and a place of any text is none of the three
  SigningKey.given(name, { algorithm, sign: MaySign, place });

/** A generated key declared the same way. */
const generated = (name: string, algorithm: Signature.Algorithm, place: string) =>
  // @ts-expect-error a drawn name is plain text, and a place of any text is none of the three
  SigningKey.make(name, { algorithm, sign: MaySign, rotate: MayRotate, place });

// N3. Plant: compare the algorithm by `name` and not by reference (the cast-object case builds); skip the place check (the place cast from "disk" and
// from `undefined` builds); check the name only at the first use (a refused name builds); skip the name check; leave the name out of the message;
// spell the object `secrets:<name>`; check only `given` and not `make`.
it.effect.prop(
  "N3 guard: SigningKey.given and SigningKey.make build a key of every accepted name, algorithm and place, and throw when called for a refused name, for an algorithm that is none of Signature.all (an object equal to one but not it) and for a place that is none of the three",
  { texture: nameTexture },
  ({ texture }) =>
    Effect.sync(() => {
      const accepted = acceptedNames(texture);
      const refused = refusedNames(texture);

      expect(
        accepted.map((each) => each.id),
        "the generator reaches every accepted name class",
      ).toEqual(ACCEPTED_NAME_CLASSES);
      expect(
        refused.map((each) => each.id),
        "and every refused one",
      ).toEqual(REFUSED_NAME_CLASSES);

      const declare = [
        { id: "given", make: given },
        { id: "make", make: generated },
      ] as const;

      for (const { id, make } of declare) {
        for (const algorithm of Signature.all) {
          for (const place of ["store", "runtime", "memory"] as const) {
            for (const each of accepted) {
              const key = make(each.text, algorithm, place);

              expect(
                key.name,
                `${id} ${algorithm.name} ${place} ${each.id}: the name is the text`,
              ).toBe(each.text);
              expect(key.object, `${id} ${algorithm.name} ${place} ${each.id}: the object`).toBe(
                Name.object(each.text),
              );
              expect(
                key.algorithm,
                `${id} ${algorithm.name} ${place} ${each.id}: the very algorithm it was given`,
              ).toBe(algorithm);
              expect(key.place, `${id} ${algorithm.name} ${place} ${each.id}: the place`).toBe(
                place,
              );
              expect(key.kind, `${id} ${each.id}: its kind`).toBe(
                id === "given" ? "given" : "generated",
              );
            }
          }
        }

        for (const each of refused) {
          expect(
            () => make(each.text, Signature.rsaPkcs1v15Sha256, "memory"),
            `${id} ${each.id}: no declaration`,
          ).toThrow(each.text === "" ? undefined : each.text.slice(0, 200));
        }

        const name = accepted[0]?.text ?? "";

        // An object that equals an algorithm is not that algorithm: the check is by reference, so a copy that came from a cast or an `any` is refused.
        for (const copy of [
          { ...Signature.rsaPkcs1v15Sha256 },
          { ...Signature.ed25519 },
          { kind: "other", name: "other" },
        ]) {
          expect(
            // @ts-expect-error a copy of an algorithm and an object of another shape are no algorithm of the package's, though a cast could make them pass the types
            () => make(name, copy, "memory"),
            `${id}: ${copy.name} as an object that is none of Signature.all`,
          ).toThrow(name);
        }

        for (const place of ["disk", "", "STORE", "memory ", "undefined"]) {
          expect(
            () => make(name, Signature.ed25519, place),
            `${id}: the place ${JSON.stringify(place)}`,
          ).toThrow(name);
        }

        expect(
          () =>
            // @ts-expect-error a place of `undefined` is none of the three, and the types refuse it before the guard does
            SigningKey.given(name, {
              algorithm: Signature.ed25519,
              sign: MaySign,
              place: undefined,
            }),
          "given: no place",
        ).toThrow(name);
      }
    }),
  { arbitrary: { runs: 200, seed: SEED } },
);
