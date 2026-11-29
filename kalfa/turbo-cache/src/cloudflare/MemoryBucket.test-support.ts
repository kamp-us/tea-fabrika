// A stand-in for the three calls the R2 store makes on Alchemy's R2 bucket client (`put`, `get` and `head`), kept in memory, so the laws run the R2 store
// itself on every pull request with no workerd. It keeps a copy of what it is given, as R2 does, and answers `null` for a key it does not hold, as R2 does.
import { Effect } from "effect";
import type { BucketClient } from "./R2Artifacts.ts";

interface Held {
  readonly bytes: Uint8Array;
  readonly customMetadata: Record<string, string>;
}

/** A fresh, empty bucket. */
export const bucket = (): BucketClient<never> => {
  const objects = new Map<string, Held>();

  return {
    put: (key, value, options) =>
      Effect.sync(() => {
        objects.set(key, { bytes: value.slice(), customMetadata: { ...options.customMetadata } });
      }),
    get: (key) =>
      Effect.sync(() => {
        const held = objects.get(key);

        return held === undefined
          ? null
          : { customMetadata: { ...held.customMetadata }, bytes: () => Effect.succeed(held.bytes.slice()) };
      }),
    head: (key) =>
      Effect.sync(() => {
        const held = objects.get(key);

        return held === undefined ? null : { customMetadata: { ...held.customMetadata } };
      }),
  };
};
