/**
 * A signing key a name points to: declared once, in code, and signed with by calling `sign`.
 *
 * **Details**
 *
 * A declaration is plain data and three calls, five for a generated key. `sign` asks the app's proof key for the proof its permission check
 * made, then asks the `Secrets` service to sign. The proof key is the one the app's Permissions makes, and Secrets reads only its `object`,
 * which must be the one `secret:<name>` names, so an allowance for another key gets nothing. A public key is public, so `publicKey` and
 * `publicKeys` take no proof. A generated key's `generate` and `rotate` ask the proof key of the permission to manage it, which the
 * declaration holds and does not show. No call gives the private key.
 */
import { type Context, Effect, Schema } from "effect";

import type * as Errors from "./Errors.ts";
import * as Name from "./Name.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import * as Secrets from "./Secrets.ts";
import * as Signature from "./Signature.ts";
import type * as Store from "./Store.ts";

/**
 * What a sign gives: the signature, the version of the key that made it, and the algorithm it was made with.
 *
 * @category models
 */
export interface Signed<A extends Signature.Algorithm> {
  readonly signature: Uint8Array;
  readonly version: typeof Name.Version.Type;
  readonly algorithm: A;
}

/**
 * A declared signing key of the algorithm `A`. Signing needs the proof key `R` and the `Secrets` service, and fails with what `E` adds.
 *
 * @category models
 */
export interface SigningKey<A extends Signature.Algorithm, R, E = never> {
  readonly kind: "given" | "generated";
  readonly name: string;
  readonly object: string;
  readonly algorithm: A;
  /** The loosest place the key accepts its private key to sit in. */
  readonly place: Store.Place;
  readonly sign: (
    bytes: Uint8Array,
  ) => Effect.Effect<
    Signed<A>,
    Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused | E,
    R | Secrets.Secrets
  >;
  /** The public key the store holds now. It needs no proof: a public key is public. */
  readonly publicKey: Effect.Effect<
    typeof PublicKeys.PublicKey.Type,
    Errors.SecretMissing | Errors.SecretsUnavailable,
    Secrets.Secrets
  >;
  /** Every public key kept for the name, newest first. */
  readonly publicKeys: Effect.Effect<
    ReadonlyArray<typeof PublicKeys.PublicKey.Type>,
    Errors.SecretsUnavailable,
    Secrets.Secrets
  >;
}

/**
 * A signing key of the algorithm `A`, whatever its name and how it was made: what a library asks for when it needs a kind of key and
 * names no permission.
 *
 * @category models
 */
export type Any<A extends Signature.Algorithm, R, E> = SigningKey<A, R, E>;

/**
 * A signing key handed to us from outside, such as a code host's app key. A person puts it in its store.
 *
 * @category models
 */
export interface Given<N extends string, A extends Signature.Algorithm, I> extends SigningKey<
  A,
  I
> {
  readonly kind: "given";
  readonly name: N;
  readonly object: `secret:${N}`;
}

/**
 * A signing key made by generate. It is the only kind that rotates. Generate and rotate need the proof key `J` of the permission to manage it.
 *
 * @category models
 */
export interface Generated<
  N extends string,
  A extends Signature.Algorithm,
  I,
  J,
> extends SigningKey<A, I> {
  readonly kind: "generated";
  readonly name: N;
  readonly object: `secret:${N}`;
  /** Makes the key at its routed item, which must hold nothing. Only the public key comes back. */
  readonly generate: Effect.Effect<
    typeof PublicKeys.PublicKey.Type,
    Errors.NameTaken | Errors.StoreCannot | Errors.SecretsUnavailable | Errors.SecretsRefused,
    J | Secrets.Secrets
  >;
  /** Makes a new version of the key under the same name; the newest signs, and every older one still checks. */
  readonly rotate: Effect.Effect<
    typeof PublicKeys.PublicKey.Type,
    Errors.SecretMissing | Errors.StoreCannot | Errors.SecretsUnavailable | Errors.SecretsRefused,
    J | Secrets.Secrets
  >;
}

const PLACES: ReadonlyArray<Store.Place> = ["store", "runtime", "memory"];

/** Checks what the types cannot: a cast or `any` gets past them, and the throw is the loud guard where the hole is. */
const check = (name: string, algorithm: Signature.Algorithm, place: Store.Place): void => {
  if (!Schema.is(Name.SecretName)(name)) {
    throw new Error(
      `${name} is not a secret name: lowercase segments of letters and digits with single hyphens, joined by "/", a part of at most 64 characters, the whole name of at most 256`,
    );
  }

  if (!Signature.all.includes(algorithm)) {
    throw new Error(`${name} names an algorithm that is none of the package's`);
  }

  if (!PLACES.includes(place)) {
    throw new Error(`${name} names a place that is none of store, runtime and memory`);
  }
};

/** The three calls of a declaration, over the proof key that allows signing and the declaration they are made for. */
const calls = <A extends Signature.Algorithm, I>(
  proofKey: Context.Key<I, Name.Proof>,
  self: () => SigningKey<A, I>,
): Pick<SigningKey<A, I>, "sign" | "publicKey" | "publicKeys"> => ({
  sign: (bytes) =>
    Effect.gen(function* () {
      const proof = yield* proofKey;
      const secrets = yield* Secrets.Secrets;

      return yield* secrets.sign(self(), proof, bytes);
    }),
  publicKey: Secrets.Secrets.use((secrets) => secrets.publicKey(self())),
  publicKeys: Secrets.Secrets.use((secrets) => secrets.publicKeys(self())),
});

/**
 * Declares a given signing key. `sign` is the proof key of the app's permission to sign with it, and `place` the loosest place its
 * private key may sit in.
 *
 * **Gotchas**
 *
 * Throws an `Error` for a name `SecretName` refuses, an algorithm that is none of `Signature.all` (by reference) and a place that is none
 * of the three, when the module that declares it loads. A name is written in code: a name typed as plain text, as a union or with a hole
 * does not compile.
 *
 * @category constructors
 */
export const given = <const N extends string, A extends Signature.Algorithm, I>(
  name: N & Name.Literal<N>,
  options: {
    readonly algorithm: A;
    readonly sign: Context.Key<I, Name.Proof>;
    readonly place: Store.Place;
  },
): Given<N, A, I> => {
  check(name, options.algorithm, options.place);

  const key: Given<N, A, I> = {
    kind: "given",
    name,
    object: Name.object(name),
    algorithm: options.algorithm,
    place: options.place,
    ...calls(options.sign, () => key),
  };

  return key;
};

/**
 * Declares a signing key that is generated, and later rotated. `sign` is the proof key of the app's permission to sign with it, `rotate` the
 * proof key of its permission to generate and rotate it, and `place` the loosest place its private key may sit in. The checks are `given`'s.
 *
 * @category constructors
 */
export const make = <const N extends string, A extends Signature.Algorithm, I, J>(
  name: N & Name.Literal<N>,
  options: {
    readonly algorithm: A;
    readonly sign: Context.Key<I, Name.Proof>;
    readonly rotate: Context.Key<J, Name.Proof>;
    readonly place: Store.Place;
  },
): Generated<N, A, I, J> => {
  check(name, options.algorithm, options.place);

  const key: Generated<N, A, I, J> = {
    kind: "generated",
    name,
    object: Name.object(name),
    algorithm: options.algorithm,
    place: options.place,
    ...calls(options.sign, () => key),
    generate: Effect.gen(function* () {
      const proof = yield* options.rotate;
      const secrets = yield* Secrets.Secrets;

      return yield* secrets.generate(key, proof);
    }),
    rotate: Effect.gen(function* () {
      const proof = yield* options.rotate;
      const secrets = yield* Secrets.Secrets;

      return yield* secrets.rotate(key, proof);
    }),
  };

  return key;
};
