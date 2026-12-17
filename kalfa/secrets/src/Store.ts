/**
 * The ports of a secret store, and what a store answers.
 *
 * **Details**
 *
 * A store has up to three ports: it holds values behind its own items, signs with the keys behind them, and makes signing keys. It
 * answers a read with `Found`, whose value is hidden, or with `Missing`, which says why: nothing is there, the other kind is, or another
 * algorithm. A store that makes a key gives back only its public key, and saves a `Mark` with it, so a key a person put in by hand is
 * never rotated. `Store.make` gives a store its types from what it is given, so a store's needs are the needs of its ports. A store
 * that only holds a key's text signs through `signingFromHeld`.
 */
import { Data, Effect, type Redacted, Schema } from "effect";

import type * as Errors from "./Errors.ts";
import type * as Name from "./Name.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import * as Signature from "./Signature.ts";
import * as Signer from "./Signer.ts";

/**
 * Where a signing key's private key sits while it signs, from the tightest to the loosest: in the store, in the runtime, or in
 * memory.
 *
 * @category models
 */
export type Place = "store" | "runtime" | "memory";

/**
 * What a store found: a value of the store's own kind.
 *
 * @category models
 */
export class Found<A> extends Data.TaggedClass("Found")<{ readonly value: A }> {}

/**
 * What a store did not find, and why: `absent` for nothing there (an empty text is nothing), `kind` for the other kind of secret, and
 * `algorithm` for a key of another algorithm.
 *
 * @category models
 */
export class Missing extends Data.TaggedClass("Missing")<{
  readonly reason: "absent" | "kind" | "algorithm";
}> {}

/**
 * A store's answer to a read: the hidden value with its version, or why there is none.
 *
 * @category models
 */
export type Held =
  | Found<{ readonly value: Redacted.Redacted<string>; readonly version: typeof Name.Version.Type }>
  | Missing;

/**
 * The port of a store that holds values: it reads an item, for the secret `name` that was asked for. The store hands the value out
 * already hidden and labeled with that name, so no one downstream has to open it to label it.
 *
 * @category models
 */
export interface Holds<Item, R> {
  readonly read: (
    item: Item,
    name: typeof Name.SecretName.Type,
  ) => Effect.Effect<Held, Errors.StoreFailed, R>;
}

/**
 * What a store's signing answers: the signature, the version of the key that made it and that key's public key, all from one read, so
 * the public key that is kept is always the one that signed.
 *
 * @category models
 */
export interface Signing {
  readonly signature: Uint8Array;
  readonly version: typeof Name.Version.Type;
  readonly publicKey: typeof PublicKeys.PublicKey.Type;
}

/**
 * The port of a store that signs: it signs bytes with the key at an item, and it says which public key the item holds now.
 *
 * @category models
 */
export interface Signs<Item, R> {
  readonly sign: (
    item: Item,
    name: typeof Name.SecretName.Type,
    algorithm: Signature.Algorithm,
    bytes: Uint8Array,
  ) => Effect.Effect<Found<Signing> | Missing, Errors.StoreFailed, R>;
  readonly current: (
    item: Item,
    name: typeof Name.SecretName.Type,
    algorithm: Signature.Algorithm,
  ) => Effect.Effect<Found<typeof PublicKeys.PublicKey.Type> | Missing, Errors.StoreFailed, R>;
}

/**
 * What a store answers a generate when the item already holds something: a value, a key put by hand, or a key it made.
 *
 * @category models
 */
export class Taken extends Data.TaggedClass("Taken")<{}> {}

/**
 * What a store answers when it will not make a key and a retry will not help: its own login does not allow it (`login`), or it cannot make
 * a key of the algorithm (`algorithm`).
 *
 * @category models
 */
export class Cannot extends Data.TaggedClass("Cannot")<{
  readonly reason: "login" | "algorithm";
}> {}

/**
 * What a store saves with each signing key it makes: made by kalfa, with this algorithm. A key a person put in by hand has none.
 *
 * @category models
 */
export const Mark = Schema.Struct({
  maker: Schema.Literal("kalfa"),
  algorithm: Signature.AlgorithmName,
});

/**
 * The port of a store that makes signing keys. It makes the key inside itself, or in our process and writes it at once, and gives back only
 * the public key. A generate on an item that holds anything is `Taken`. A rotate makes a new version only of a key this store made with a
 * mark of the algorithm asked: nothing at the item is `Missing absent`, a value or a key without a mark `Missing kind`, and a mark of
 * another algorithm `Missing algorithm`.
 *
 * @category models
 */
export interface Generates<Item, R> {
  readonly generate: (
    item: Item,
    name: typeof Name.SecretName.Type,
    algorithm: Signature.Algorithm,
  ) => Effect.Effect<
    Found<typeof PublicKeys.PublicKey.Type> | Taken | Cannot,
    Errors.StoreFailed,
    R
  >;
  readonly rotate: (
    item: Item,
    name: typeof Name.SecretName.Type,
    algorithm: Signature.Algorithm,
  ) => Effect.Effect<
    Found<typeof PublicKeys.PublicKey.Type> | Missing | Cannot,
    Errors.StoreFailed,
    R
  >;
}

/**
 * A secret store: its id, how its items are written in a route, the place its keys sit, and the ports it has.
 *
 * @category models
 */
export interface Store<Id extends string, Item, R> {
  readonly id: Id;
  readonly item: Schema.Codec<Item, string>;
  readonly place: Place;
  readonly holds?: Holds<Item, R>;
  readonly signs?: Signs<Item, R>;
  readonly generates?: Generates<Item, R>;
}

/**
 * Any store, whatever its id, items and needs.
 *
 * @category models
 */
export type Any = Store<string, any, any>;

/**
 * What a store or a list of stores needs: the union of what each one's ports need.
 *
 * @category models
 */
export type Needs<S extends Any> = S extends Store<string, any, infer R> ? R : never;

/**
 * Makes a store. It gives the store its types from what it is given, so nothing is written twice.
 *
 * @category constructors
 */
export const make = <
  const Id extends string,
  Item,
  RHolds = never,
  RSigns = never,
  RGenerates = never,
>(store: {
  readonly id: Id;
  readonly item: Schema.Codec<Item, string>;
  readonly place: Place;
  readonly holds?: Holds<Item, RHolds>;
  readonly signs?: Signs<Item, RSigns>;
  readonly generates?: Generates<Item, RGenerates>;
}): Store<Id, Item, RHolds | RSigns | RGenerates> => store;

/**
 * A store that only holds, made to sign: each signing reads the held text into a key in memory, signs, and drops the key. Its place is
 * `memory`, since the key is in our process while it signs, and its version is the fingerprint of the key's public key, never the held
 * store's own version and never a hash of the text, so a ledger holds nothing to test a guess against. A text that is no key is
 * `Missing kind`, and a key of another algorithm is `Missing algorithm`.
 *
 * @category constructors
 */
export const signingFromHeld = <Id extends string, Item, R>(
  store: Store<Id, Item, R>,
): Store<Id, Item, R | Signer.Signer> => {
  const keyAt = (item: Item, name: typeof Name.SecretName.Type, algorithm: Signature.Algorithm) =>
    Effect.gen(function* () {
      // A store that holds nothing has no key to sign with.
      const held = yield* (
        store.holds?.read(item, name) ?? Effect.succeed(new Missing({ reason: "absent" }))
      );

      if (held instanceof Missing) {
        return held;
      }

      const signer = yield* Signer.Signer;

      return yield* signer.read(algorithm, held.value.value).pipe(
        Effect.map((key) => new Found({ value: key })),
        Effect.catchTag("KeyRefused", (refused) =>
          Effect.succeed(new Missing({ reason: refused.reason })),
        ),
      );
    });

  const publicKeyFor = (key: Signer.PrivateKey) =>
    Effect.gen(function* () {
      const signer = yield* Signer.Signer;
      const version = yield* signer.fingerprint(key.spki);

      return { version, algorithm: key.algorithm.name, spki: key.spki };
    });

  return {
    ...store,
    place: "memory",
    signs: {
      sign: (item, name, algorithm, bytes) =>
        Effect.gen(function* () {
          const key = yield* keyAt(item, name, algorithm);

          if (key instanceof Missing) {
            return key;
          }

          const publicKey = yield* publicKeyFor(key.value);
          const signature = yield* key.value.sign(bytes);

          return new Found({ value: { signature, version: publicKey.version, publicKey } });
        }),
      current: (item, name, algorithm) =>
        Effect.gen(function* () {
          const key = yield* keyAt(item, name, algorithm);

          return key instanceof Missing
            ? key
            : new Found({ value: yield* publicKeyFor(key.value) });
        }),
    },
  };
};
