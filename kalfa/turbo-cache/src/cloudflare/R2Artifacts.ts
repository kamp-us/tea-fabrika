/**
 * The R2 store: artifacts kept in a Cloudflare R2 bucket, reached through Alchemy's bucket binding.
 *
 * **Details**
 *
 * An artifact is one object, keyed `<team>/<hash>`, with its four headers as the object's custom metadata. Metadata that does not read back as the
 * store wrote it is dropped, so a hand-made object answers with its bytes and no headers. The store asks the bucket for three calls only, `put`, `get`
 * and `head`, which Alchemy's `ReadWriteBucketClient` has; whatever those calls need (Alchemy's runtime, in a Worker) the layer needs too.
 */
import { Effect, Layer, Option, Redacted, Schema } from "effect";
import { Artifacts, Meta, StoreFailed } from "../Artifacts.ts";
import type { Key } from "../Artifacts.ts";

/**
 * What R2 answers for an object it holds, as far as the store reads it.
 *
 * @category models
 */
export interface Held {
  readonly customMetadata?: Record<string, string> | undefined;
}

/**
 * An object R2 holds, with its bytes.
 *
 * @category models
 */
export interface HeldBody extends Held {
  readonly bytes: () => Effect.Effect<Uint8Array, unknown>;
}

/**
 * The three bucket calls the store makes, each needing `R`. Alchemy's `Cloudflare.R2.ReadWriteBucketClient` is one, with `R` its runtime.
 *
 * @category models
 */
export interface BucketClient<R> {
  readonly put: (
    key: string,
    value: Uint8Array,
    options: {
      readonly httpMetadata: { readonly contentType: string };
      readonly customMetadata: Record<string, string>;
    },
  ) => Effect.Effect<unknown, unknown, R>;
  readonly get: (key: string) => Effect.Effect<HeldBody | null, unknown, R>;
  readonly head: (key: string) => Effect.Effect<Held | null, unknown, R>;
}

const at = (key: Key) => `${key.team}/${key.hash}`;

const readMeta = (custom: Record<string, string> | undefined): Meta =>
  Option.getOrElse(Schema.decodeUnknownOption(Meta)(custom ?? {}), () => ({}));

const failed = (cause: unknown) => new StoreFailed({ cause: Redacted.make(cause) });

/**
 * The store over `bucket`. In a Worker, build it in the fetch, where Alchemy's runtime is.
 *
 * @category layers
 */
export const layer = <R>(bucket: BucketClient<R>): Layer.Layer<Artifacts, never, R> =>
  Layer.effect(
    Artifacts,
    Effect.gen(function* () {
      const context = yield* Effect.context<R>();

      const inContext = <A>(effect: Effect.Effect<A, unknown, R>) =>
        effect.pipe(Effect.provideContext(context), Effect.mapError(failed));

      return Artifacts.of({
        put: (key, artifact) =>
          inContext(
            bucket.put(at(key), artifact.bytes, {
              httpMetadata: { contentType: "application/octet-stream" },
              customMetadata: { ...artifact.meta },
            }),
          ).pipe(Effect.asVoid),
        get: (key) =>
          inContext(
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
          inContext(bucket.head(at(key))).pipe(
            Effect.map((found) => Option.map(Option.fromNullishOr(found), (one) => readMeta(one.customMetadata))),
          ),
      });
    }),
  );
