/**
 * What `Secrets` does with a declaration: the checks that come before any store is asked, the fetch, the sign, the two reads of a
 * public key, and the generate and rotate of a generated key.
 */
import { Context, Effect, Match, Redacted } from "effect";

import * as Errors from "../Errors.ts";
import * as Name from "../Name.ts";
import type * as PublicKeys from "../PublicKeys.ts";
import * as Recorder from "../Recorder.ts";
import type * as Secret from "../Secret.ts";
import type * as Signature from "../Signature.ts";
import type * as SigningKey from "../SigningKey.ts";
import * as Store from "../Store.ts";
import type * as Kept from "./kept.ts";
import { type Declaration, Routed } from "./start.ts";

/** What a use reads: where each declaration is held, the recorder, the slot of kept public keys, and what the stores' ports need. */
interface World {
  readonly routed: ReadonlyMap<Declaration, Routed>;
  readonly recorder: Context.Service.Shape<typeof Recorder.Recorder>;
  readonly publicKeys: Context.Service.Shape<typeof PublicKeys.PublicKeys>;
  readonly context: Context.Context<any>;
  /** The versions of each name this process has kept, so a sign reads the slot once for each, one first sign of a name at a time. */
  readonly kept: Kept.Kept;
}

/**
 * Asks a store's port in the caller's fiber. The caller's context wins: its span, its tracer and its references reach the store, so a
 * store's spans are children of the use's span and a store's span note lands on it. The context the start took gives only what the caller
 * does not hold, such as what the store's ports need. This is how Effect's own `HttpClient.layerMergedContext` and `Cache.makeWith` run a
 * later effect. A port that throws when called, or inside its Effect, is a defect of the call, and it is re-raised as a `StoreFailed` that
 * holds the thrown error as a hidden cause.
 */
const ask = <A, R>(
  port: () => Effect.Effect<A, Errors.StoreFailed, R>,
  context: Context.Context<R>,
  unavailable: (reason: Errors.StoreFailed) => Errors.SecretsUnavailable,
): Effect.Effect<A, Errors.SecretsUnavailable> =>
  Effect.updateContext(Effect.suspend(port), (caller: Context.Context<never>) =>
    Context.merge(context, caller),
  ).pipe(
    Effect.mapError(unavailable),
    Effect.catchDefect((defect) =>
      Effect.die(new Errors.StoreFailed({ cause: Redacted.make(defect) })),
    ),
  );

/** The route of a declared secret. A secret that was not listed is a fault in the code, so it dies before any store is asked. */
const secretRoute = (world: World, declaration: Declaration) => {
  const routed = world.routed.get(declaration);

  return routed !== undefined && Routed.$is("Secret")(routed)
    ? Effect.succeed(routed)
    : Effect.die(`${declaration.name} is not declared`);
};

/** The route of a declared signing key, given or generated, as `secretRoute` has it. */
const keyRoute = (world: World, declaration: Declaration) => {
  const routed = world.routed.get(declaration);

  return routed !== undefined && (Routed.$is("Key")(routed) || Routed.$is("Generated")(routed))
    ? Effect.succeed(routed)
    : Effect.die(`${declaration.name} is not declared`);
};

/** The route of a declared generated key, with its store's port that makes keys, as `secretRoute` has it. */
const generatedRoute = (world: World, declaration: Declaration) => {
  const routed = world.routed.get(declaration);

  return routed !== undefined && Routed.$is("Generated")(routed)
    ? Effect.succeed(routed)
    : Effect.die(`${declaration.name} is not declared`);
};

/** A proof made for another object is a fault in the code, so it dies before any store is asked. */
const prove = (declaration: Declaration, proof: Name.Proof) =>
  proof.object === declaration.object
    ? Effect.void
    : Effect.die(`the proof is for ${proof.object}, not for ${declaration.object}`);

/**
 * What a use of a declaration says about it before a store is asked: its name, its store, and the failure it gives when it cannot go on. A
 * store's failure and a slot's failure are `SecretsUnavailable`; a slot's refusal, from a Ledger that will not keep the entry, is
 * `SecretsRefused`. Each holds the very failure as its reason.
 */
const about = (
  declaration: Declaration,
  routed: { readonly store: typeof Name.StoreId.Type; readonly text: string },
) => {
  const name = Name.SecretName.make(declaration.name);
  const store = routed.store;

  return {
    name,
    store,
    unavailable: (reason: Errors.StoreFailed) =>
      new Errors.SecretsUnavailable({ secret: name, store, reason }),
    fromSlot: (
      error: Errors.SlotFailure | Errors.SlotRefusal,
    ): Errors.SecretsUnavailable | Errors.SecretsRefused => {
      const refused = (reason: Errors.SlotRefusal) =>
        new Errors.SecretsRefused({ secret: name, store, reason });

      return Match.value(error).pipe(
        Match.tags({ AdmissionRefused: refused, TooBig: refused, IdReused: refused }),
        Match.orElse((reason) => new Errors.SecretsUnavailable({ secret: name, store, reason })),
      );
    },
    missing: (reason: Store.Missing["reason"]) =>
      new Errors.SecretMissing({ secret: name, store, item: routed.text, reason }),
  };
};

/**
 * Fetches a declared secret for a proof. A secret that was not declared, and a proof made for another object, are faults in the
 * code, so they die before any store is asked. The use is recorded before the value comes back.
 */
export const fetch = (world: World) =>
  Effect.fn("secrets.fetch")(function* (secret: Secret.Any, proof: Name.Proof) {
    const routed = yield* secretRoute(world, secret);

    yield* prove(secret, proof);

    const { name, store, unavailable, fromSlot, missing } = about(secret, routed);

    yield* Effect.annotateCurrentSpan({ "kalfa.secrets.name": name, "kalfa.secrets.store": store });

    const held = yield* ask(() => routed.holds.read(routed.item, name), world.context, unavailable);

    if (held instanceof Store.Missing) {
      return yield* missing(held.reason);
    }

    const { value, version } = held.value;

    yield* Effect.annotateCurrentSpan("kalfa.secrets.version", version);
    yield* world.recorder
      .record(new Recorder.Fetched({ name, store, version }))
      .pipe(Effect.mapError(fromSlot));

    return value;
  });

/**
 * Signs bytes with a declared signing key for a proof. The checks are a fetch's. The first sign of a version in this process reads the
 * kept public keys: a version that is not kept is kept now, and `Rotated` is recorded first when older ones are. Signs of one name that
 * run at once take that first step one at a time, so it runs once. `Signed` is recorded before the signature comes back, and a failure
 * to keep or to record gives no signature.
 */
export const sign = (world: World) =>
  Effect.fn("secrets.sign")(function* <A extends Signature.Algorithm>(
    key: SigningKey.Any<A, any, any>,
    proof: Name.Proof,
    bytes: Uint8Array,
  ) {
    const routed = yield* keyRoute(world, key);

    yield* prove(key, proof);

    const { name, store, unavailable, fromSlot, missing } = about(key, routed);

    yield* Effect.annotateCurrentSpan({ "kalfa.secrets.name": name, "kalfa.secrets.store": store });

    const answer = yield* ask(
      () => routed.signs.sign(routed.item, name, key.algorithm, bytes),
      world.context,
      unavailable,
    );

    if (answer instanceof Store.Missing) {
      return yield* missing(answer.reason);
    }

    const { signature, version, publicKey } = answer.value;

    yield* Effect.annotateCurrentSpan("kalfa.secrets.version", version);

    yield* world.kept.once(
      name,
      version,
      Effect.gen(function* () {
        const before = yield* world.publicKeys.read(name);

        if (!before.some((each) => each.version === version)) {
          if (before.length > 0) {
            yield* world.recorder.record(new Recorder.Rotated({ name, store, version }));
          }

          yield* world.publicKeys.keep(name, store, publicKey);
        }
      }).pipe(Effect.mapError(fromSlot)),
    );

    yield* world.recorder
      .record(new Recorder.Signed({ name, store, version }))
      .pipe(Effect.mapError(fromSlot));

    return { signature, version, algorithm: key.algorithm };
  });

/** The public key a declared signing key's store holds now. It needs no proof, and it records nothing: a public key is public. */
export const publicKey = (world: World) =>
  Effect.fn("secrets.public-key")(function* (key: SigningKey.Any<Signature.Algorithm, any, any>) {
    const routed = yield* keyRoute(world, key);
    const { name, store, unavailable, missing } = about(key, routed);

    yield* Effect.annotateCurrentSpan({ "kalfa.secrets.name": name, "kalfa.secrets.store": store });

    const current = yield* ask(
      () => routed.signs.current(routed.item, name, key.algorithm),
      world.context,
      unavailable,
    );

    if (current instanceof Store.Missing) {
      return yield* missing(current.reason);
    }

    yield* Effect.annotateCurrentSpan("kalfa.secrets.version", current.value.version);

    return current.value;
  });

/** Every public key kept for a declared signing key, newest first, the store's current one at the front when it was never kept. */
export const publicKeys = (world: World) =>
  Effect.fn("secrets.public-keys")(function* (key: SigningKey.Any<Signature.Algorithm, any, any>) {
    const routed = yield* keyRoute(world, key);
    const { name, store, unavailable } = about(key, routed);

    yield* Effect.annotateCurrentSpan({ "kalfa.secrets.name": name, "kalfa.secrets.store": store });

    const current = yield* ask(
      () => routed.signs.current(routed.item, name, key.algorithm),
      world.context,
      unavailable,
    );

    // A read is never refused, so its failure is always `SecretsUnavailable`.
    const kept = yield* world.publicKeys
      .read(name)
      .pipe(
        Effect.mapError((reason) => new Errors.SecretsUnavailable({ secret: name, store, reason })),
      );

    const newest = kept.toReversed();

    const first =
      current instanceof Store.Missing ||
      newest.some((each) => each.version === current.value.version)
        ? []
        : [current.value];

    const all = [...first, ...newest];

    const [head] = all;

    if (head !== undefined) {
      yield* Effect.annotateCurrentSpan("kalfa.secrets.version", head.version);
    }

    return all;
  });

/**
 * Makes a declared generated key at its routed item for a proof, and gives its public key. The checks are a sign's. `Generated` is recorded,
 * then the key is kept, and only then the public key comes back. A failure after the store answered gives no public key, and its reason says
 * which side failed: a slot's failure means the key was made and not recorded.
 */
export const generate = (world: World) =>
  Effect.fn("secrets.generate")(function* (
    key: SigningKey.Generated<string, Signature.Algorithm, any, any>,
    proof: Name.Proof,
  ) {
    const routed = yield* generatedRoute(world, key);

    yield* prove(key, proof);

    const { name, store, unavailable, fromSlot } = about(key, routed);

    yield* Effect.annotateCurrentSpan({ "kalfa.secrets.name": name, "kalfa.secrets.store": store });

    const answer = yield* ask(
      () => routed.generates.generate(routed.item, name, key.algorithm),
      world.context,
      unavailable,
    );

    if (answer instanceof Store.Taken) {
      return yield* new Errors.NameTaken({ secret: name, store, item: routed.text });
    }

    if (answer instanceof Store.Cannot) {
      return yield* new Errors.StoreCannot({ secret: name, store, reason: answer.reason });
    }

    const made = answer.value;

    yield* Effect.annotateCurrentSpan("kalfa.secrets.version", made.version);

    // Outside the name's lock: a sign of this version that wins the lock keeps the key, and `Generated` is still recorded once.
    yield* world.recorder
      .record(new Recorder.Generated({ name, store, version: made.version }))
      .pipe(Effect.mapError(fromSlot));
    yield* world.kept.once(
      name,
      made.version,
      world.publicKeys.keep(name, store, made).pipe(Effect.mapError(fromSlot)),
    );

    return made;
  });

/**
 * Makes a new version of a declared generated key for a proof, and gives its public key. The checks are a sign's. Under the name's lock,
 * `Rotated` is recorded and the new key kept, so a first sign of the new version that wins the lock records the same `Rotated`, and the
 * name gets one, never two. Only then the public key comes back.
 */
export const rotate = (world: World) =>
  Effect.fn("secrets.rotate")(function* (
    key: SigningKey.Generated<string, Signature.Algorithm, any, any>,
    proof: Name.Proof,
  ) {
    const routed = yield* generatedRoute(world, key);

    yield* prove(key, proof);

    const { name, store, unavailable, fromSlot, missing } = about(key, routed);

    yield* Effect.annotateCurrentSpan({ "kalfa.secrets.name": name, "kalfa.secrets.store": store });

    const answer = yield* ask(
      () => routed.generates.rotate(routed.item, name, key.algorithm),
      world.context,
      unavailable,
    );

    if (answer instanceof Store.Missing) {
      return yield* missing(answer.reason);
    }

    if (answer instanceof Store.Cannot) {
      return yield* new Errors.StoreCannot({ secret: name, store, reason: answer.reason });
    }

    const made = answer.value;

    yield* Effect.annotateCurrentSpan("kalfa.secrets.version", made.version);

    yield* world.kept.once(
      name,
      made.version,
      Effect.gen(function* () {
        yield* world.recorder.record(new Recorder.Rotated({ name, store, version: made.version }));
        yield* world.publicKeys.keep(name, store, made);
      }).pipe(Effect.mapError(fromSlot)),
    );

    return made;
  });
