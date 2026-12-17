/**
 * The versions of each name this process has kept the public key of. Each name has its own lock, so the first sign of a version runs
 * once, and two names never wait on each other.
 */
import { Effect, SynchronizedRef } from "effect";

import type * as Name from "../Name.ts";

type SecretName = typeof Name.SecretName.Type;

type Version = typeof Name.Version.Type;

/** The kept versions, reached only through `once`. */
export interface Kept {
  /**
   * Runs `first` when this process has not kept `version` of `name`, one call for each name at a time. A `first` that fails, or is
   * interrupted, marks nothing, so the next sign runs it again.
   */
  readonly once: <E, R>(
    name: SecretName,
    version: Version,
    first: Effect.Effect<void, E, R>,
  ) => Effect.Effect<void, E, R>;
}

/** No version kept yet, for any name. */
export const make: Effect.Effect<Kept> = Effect.sync(() => {
  const names = new Map<SecretName, SynchronizedRef.SynchronizedRef<ReadonlySet<Version>>>();

  // Getting or making a name's ref is synchronous, so two fibers never make two refs for one name.
  const refFor = (name: SecretName) => {
    const held = names.get(name);

    if (held !== undefined) {
      return held;
    }

    const made = SynchronizedRef.makeUnsafe<ReadonlySet<Version>>(new Set());

    names.set(name, made);

    return made;
  };

  return {
    once: (name, version, first) =>
      Effect.suspend(() => {
        const ref = refFor(name);

        // A kept version takes no lock, so a sign of it never waits behind another version's first sign.
        return SynchronizedRef.getUnsafe(ref).has(version)
          ? Effect.void
          : SynchronizedRef.updateEffect(ref, (versions) =>
              // Checked again under the lock: a fiber that waited finds the version kept by the one before it.
              versions.has(version)
                ? Effect.succeed(versions)
                : first.pipe(Effect.as(new Set([...versions, version]))),
            );
      }),
  };
});
