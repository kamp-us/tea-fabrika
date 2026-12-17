/**
 * The public key of each version a signing key has held, and the slot that keeps them.
 *
 * **Details**
 *
 * A public key is public, so it is kept as it is: its version, its algorithm and its SPKI (SubjectPublicKeyInfo, RFC 5280) bytes. Every
 * version stays readable, so a signature made before a rotation still checks.
 */
import { Context, type Effect, Schema } from "effect";

import type * as Errors from "./Errors.ts";
import * as Name from "./Name.ts";
import * as Signature from "./Signature.ts";

/**
 * One version's public key.
 *
 * @category models
 */
export const PublicKey = Schema.Struct({
  version: Name.Version,
  algorithm: Signature.AlgorithmName,
  spki: Schema.Uint8ArrayFromBase64Url,
});

/**
 * The slot that keeps each version's public key for a name. An app fills it with its ledger, `@kalfa/secrets/ledger`; the memory store fills it with a map,
 * for tests.
 *
 * @category services
 */
export class PublicKeys extends Context.Service<
  PublicKeys,
  {
    /**
     * Keeps a version's public key, and the store it came from. Keeping a version that is kept again changes nothing. A slot that sends the key
     * later names that store in the `Rotated` it sends before it.
     */
    readonly keep: (
      name: typeof Name.SecretName.Type,
      store: typeof Name.StoreId.Type,
      key: typeof PublicKey.Type,
    ) => Effect.Effect<void, Errors.SlotFailure | Errors.SlotRefusal>;
    /** Every kept public key of the name, in the order they were kept. */
    readonly read: (
      name: typeof Name.SecretName.Type,
    ) => Effect.Effect<ReadonlyArray<typeof PublicKey.Type>, Errors.SlotFailure>;
  }
>()("@kalfa/secrets/PublicKeys") {}
