/**
 * The ports of a secret store, and what a store answers.
 *
 * **Details**
 *
 * A store holds values behind its own items, signs with the keys behind them, or both. It answers a read with `Found`, whose value is
 * hidden, or with `Missing`, which says why: nothing is there, the other kind is, or another algorithm. `Store.make` gives a store its
 * types from what it is given, so a store's needs are the needs of its ports. A store that only holds a key's text signs through
 * `signingFromHeld`.
 */
import { Data, Effect, type Redacted, type Schema } from "effect";
import type * as Errors from "./Errors.ts";
import type * as Name from "./Name.ts";
import type * as PublicKeys from "./PublicKeys.ts";
import type * as Signature from "./Signature.ts";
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
export class Missing extends Data.TaggedClass("Missing")<{ readonly reason: "absent" | "kind" | "algorithm" }> {}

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
  readonly read: (item: Item, name: typeof Name.SecretName.Type) => Effect.Effect<Held, Errors.StoreFailed, R>;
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
export const make = <const Id extends string, Item, RHolds = never, RSigns = never>(store: {
  readonly id: Id;
  readonly item: Schema.Codec<Item, string>;
  readonly place: Place;
  readonly holds?: Holds<Item, RHolds>;
  readonly signs?: Signs<Item, RSigns>;
}): Store<Id, Item, RHolds | RSigns> => store;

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
      const held = yield* store.holds?.read(item, name) ?? Effect.succeed(new Missing({ reason: "absent" }));

      if (held instanceof Missing) {
        return held;
      }

      const signer = yield* Signer.Signer;

      return yield* signer.read(algorithm, held.value.value).pipe(
        Effect.map((key) => new Found({ value: key })),
        Effect.catchTag("KeyRefused", (refused) => Effect.succeed(new Missing({ reason: refused.reason }))),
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

          return key instanceof Missing ? key : new Found({ value: yield* publicKeyFor(key.value) });
        }),
    },
  };
};
