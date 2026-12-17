/**
 * The `Secrets` service and the Layer that starts it: the one place a declared secret reaches a store.
 *
 * **Details**
 *
 * `layer` checks each declared secret and signing key against the app's routes and its stores when the app starts, so a wrong route
 * stops the start and never a use. Each use is checked against the declaration and the proof, asks its routed store, and is recorded
 * before a value or a signature comes back.
 */
import { Context, Effect, Layer, type Redacted } from "effect";

import type * as Errors from "./Errors.ts";
import * as Kept from "./internal/kept.ts";
import { type Declaration, start } from "./internal/start.ts";
import { fetch, generate, publicKey, publicKeys, rotate, sign } from "./internal/use.ts";
import type * as Name from "./Name.ts";
import * as PublicKeys from "./PublicKeys.ts";
import * as Recorder from "./Recorder.ts";
import type * as Secret from "./Secret.ts";
import type * as SecretsSettings from "./Settings.ts";
import type * as Signature from "./Signature.ts";
import type * as SigningKey from "./SigningKey.ts";
import type * as Store from "./Store.ts";

/**
 * What the service does for a declared secret.
 *
 * @category models
 */
export interface Use {
  /** Fetches the value of a declared secret for a proof of the permission to fetch it. */
  readonly fetch: (
    secret: Secret.Any,
    proof: Name.Proof,
  ) => Effect.Effect<
    Redacted.Redacted<string>,
    Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused
  >;
  /** Signs bytes with a declared signing key for a proof of the permission to sign with it. */
  readonly sign: <A extends Signature.Algorithm>(
    key: SigningKey.Any<A, any, any>,
    proof: Name.Proof,
    bytes: Uint8Array,
  ) => Effect.Effect<
    SigningKey.Signed<A>,
    Errors.SecretMissing | Errors.SecretsUnavailable | Errors.SecretsRefused
  >;
  /** The public key a declared signing key's store holds now. */
  readonly publicKey: (
    key: SigningKey.Any<Signature.Algorithm, any, any>,
  ) => Effect.Effect<
    typeof PublicKeys.PublicKey.Type,
    Errors.SecretMissing | Errors.SecretsUnavailable
  >;
  /** Every public key kept for a declared signing key, newest first. */
  readonly publicKeys: (
    key: SigningKey.Any<Signature.Algorithm, any, any>,
  ) => Effect.Effect<ReadonlyArray<typeof PublicKeys.PublicKey.Type>, Errors.SecretsUnavailable>;
  /** Makes a declared generated key at its routed item, for a proof of the permission to manage it, and gives its public key. */
  readonly generate: (
    key: SigningKey.Generated<string, Signature.Algorithm, any, any>,
    proof: Name.Proof,
  ) => Effect.Effect<
    typeof PublicKeys.PublicKey.Type,
    Errors.NameTaken | Errors.StoreCannot | Errors.SecretsUnavailable | Errors.SecretsRefused
  >;
  /** Makes a new version of a declared generated key, for a proof of the permission to manage it, and gives its public key. */
  readonly rotate: (
    key: SigningKey.Generated<string, Signature.Algorithm, any, any>,
    proof: Name.Proof,
  ) => Effect.Effect<
    typeof PublicKeys.PublicKey.Type,
    Errors.SecretMissing | Errors.StoreCannot | Errors.SecretsUnavailable | Errors.SecretsRefused
  >;
}

/**
 * The service a declared secret asks for its value. An app builds it once, with `layer`.
 *
 * @category services
 */
export class Secrets extends Context.Service<Secrets, Use>()("@kalfa/secrets/Secrets") {}

/**
 * Starts `Secrets` for the secrets an app declares, over its stores, with the routes its settings group gave.
 *
 * **Details**
 *
 * Fails with `RouteMissing` or `RouteRefused` on the first problem, in the order the secrets are declared. A list that names two
 * stores of one id, or two secrets of one name, dies: that is a fault in the code that lists them.
 *
 * @category layers
 */
export const layer = <const S extends ReadonlyArray<Store.Any>>(options: {
  readonly stores: S;
  readonly declared: ReadonlyArray<Declaration>;
  readonly settings: SecretsSettings.Values;
}): Layer.Layer<
  Secrets,
  Errors.RouteMissing | Errors.RouteRefused,
  Recorder.Recorder | PublicKeys.PublicKeys | Store.Needs<S[number]>
> =>
  Layer.effect(
    Secrets,
    Effect.gen(function* () {
      const context = yield* Effect.context<
        Recorder.Recorder | PublicKeys.PublicKeys | Store.Needs<S[number]>
      >();
      const recorder = yield* Recorder.Recorder;
      const publicKeysSlot = yield* PublicKeys.PublicKeys;
      const routed = yield* start({ ...options, routes: options.settings.routes });
      const world = {
        routed,
        recorder,
        publicKeys: publicKeysSlot,
        context,
        kept: yield* Kept.make,
      };

      return Secrets.of({
        fetch: fetch(world),
        sign: sign(world),
        publicKey: publicKey(world),
        publicKeys: publicKeys(world),
        generate: generate(world),
        rotate: rotate(world),
      });
    }).pipe(Effect.withSpan("secrets.layer")),
  );
