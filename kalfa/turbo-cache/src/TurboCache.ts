/**
 * The `@kalfa/turbo-cache/cloudflare` entry point: the cache as a service an app's own Worker provides, the way Alchemy shares parts. The Layer
 * brings its own R2 bucket, the bucket's binding and the token's secret into the Worker's stack.
 *
 * **Details**
 *
 * The app keeps its Worker and its stack. Its Worker yields `TurboCache` and answers with `fetch`, and provides `layer({ bucket })`. The Layer reads
 * `TURBO_TOKEN_SHA256`, the SHA-256 of the token as hex, with `Config`; at deploy, Alchemy reads the same name from the deploying shell and binds it
 * as a secret. Objects older than 30 days are deleted by the bucket's own lifecycle rule. The bucket's logical id is `Artifacts`.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import type * as Alchemy from "alchemy";
import { Config, Context, Effect, Layer } from "effect";
import * as Digest from "effect/crypto/Digest";
import type { HttpServerRequest, HttpServerResponse } from "effect/http";

import { serve } from "./Server.ts";

/**
 * The cache, as a Worker answers with it.
 *
 * @category services
 */
export class TurboCache extends Context.Service<
  TurboCache,
  {
    /** The Worker's fetch handler: every request, answered. */
    readonly fetch: Effect.Effect<
      HttpServerResponse.HttpServerResponse,
      never,
      HttpServerRequest.HttpServerRequest | Alchemy.RuntimeContext
    >;
  }
>()("@kalfa/turbo-cache/TurboCache") {}

/**
 * The cache over the R2 bucket named `bucket`, which the Layer declares.
 *
 * @category layers
 */
export const layer = (options: { readonly bucket: string }) =>
  Layer.effect(
    TurboCache,
    Effect.gen(function* () {
      const Bucket = yield* Cloudflare.R2.Bucket("Artifacts", {
        name: options.bucket,
        lifecycleRules: [
          {
            id: "expire",
            deleteObjectsTransition: { condition: { type: "Age", maxAge: 30 * 24 * 60 * 60 } },
          },
        ],
      });
      const bucket = yield* Cloudflare.R2.ReadWriteBucket(Bucket);
      const tokenHash = yield* Config.String("TURBO_TOKEN_SHA256");

      return { fetch: serve(tokenHash, bucket).pipe(Effect.provide(Digest.layerWebCrypto)) };
    }),
  ).pipe(Layer.provide(Cloudflare.R2.ReadWriteBucketBinding));
