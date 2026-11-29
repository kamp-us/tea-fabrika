/**
 * The R2 store: artifacts kept in a Cloudflare R2 bucket, reached through Alchemy's bucket binding.
 *
 * **Details**
 *
 * An artifact is one object, keyed `<team>/<hash>`, with its four headers as the object's custom metadata. Metadata that does not read back as the
 * store wrote it is dropped, so a hand-made object answers with its bytes and no headers.
 */
import type * as Cloudflare from "@alchemy.run/cloudflare";
import { RuntimeContext } from "alchemy/RuntimeContext";
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { Artifacts, Meta, StoreFailed } from "../Artifacts.ts";
import type { Key } from "../Artifacts.ts";

const at = (key: Key) => `${key.team}/${key.hash}`;

const readMeta = (custom: Record<string, string> | undefined): Meta =>
  Option.getOrElse(Schema.decodeUnknownOption(Meta)(custom ?? {}), () => ({}));

const failed = (cause: unknown) => new StoreFailed({ cause: Redacted.make(cause) });

/**
 * The store over `bucket`, for the Worker's fetch, where Alchemy's runtime is.
 *
 * @category layers
 */
export const layer = (bucket: Cloudflare.R2.ReadWriteBucketClient): Layer.Layer<Artifacts, never, RuntimeContext> =>
  Layer.effect(
    Artifacts,
    Effect.gen(function* () {
      const runtime = yield* RuntimeContext;

      const inRuntime = <A, E>(effect: Effect.Effect<A, E, RuntimeContext>) =>
        effect.pipe(Effect.provideService(RuntimeContext, runtime), Effect.mapError(failed));

      return Artifacts.of({
        put: (key, artifact) =>
          inRuntime(
            bucket.put(at(key), artifact.bytes, {
              httpMetadata: { contentType: "application/octet-stream" },
              customMetadata: { ...artifact.meta },
            }),
          ).pipe(Effect.asVoid),
        get: (key) =>
          inRuntime(
            Effect.gen(function* () {
              const found = yield* bucket.get(at(key));

              if (found === null) {
                return Option.none();
              }

              const bytes = yield* found.bytes();

              return Option.some({ bytes, meta: readMeta(found.customMetadata) });
            }),
          ),
        head: (key) =>
          inRuntime(bucket.head(at(key))).pipe(
            Effect.map((found) => Option.map(Option.fromNullishOr(found), (one) => readMeta(one.customMetadata))),
          ),
      });
    }),
  );
