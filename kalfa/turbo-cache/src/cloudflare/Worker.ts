/**
 * The cache's Worker and its bucket, as Alchemy declares them: `serve` on the R2 store, with the token's hash from the Worker's secret.
 *
 * **Details**
 *
 * The Worker reads `TURBO_TOKEN_SHA256`, the SHA-256 of the token as hex, with `Config` while it starts. At deploy, Alchemy reads the same name from the
 * deploying shell's environment and binds it as a secret. Objects older than 30 days are deleted by the bucket's own lifecycle rule, so the bucket stays
 * small with no sweeper.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Config, Effect } from "effect";
import * as Digest from "effect/crypto/Digest";
import { serve } from "../Server.ts";
import * as R2Artifacts from "./R2Artifacts.ts";

/** Seconds an artifact is kept: 30 days. */
const KEPT_FOR = 30 * 24 * 60 * 60;

/**
 * The bucket the artifacts are kept in.
 *
 * @category resources
 */
export const Bucket = Cloudflare.R2.Bucket("Artifacts", {
  name: "tea-fabrika-turbo-cache",
  lifecycleRules: [{ id: "expire", deleteObjectsTransition: { condition: { type: "Age", maxAge: KEPT_FOR } } }],
});

/**
 * The Worker turbo talks to.
 *
 * @category resources
 */
export const Worker = Cloudflare.Worker(
  "TurboCache",
  {
    name: "tea-fabrika-turbo-cache",
    main: import.meta.url,
    compatibility: { date: "2026-10-12" },
  },
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(Bucket);
    const tokenHash = yield* Config.Redacted("TURBO_TOKEN_SHA256");

    return {
      fetch: serve(tokenHash).pipe(Effect.provide(R2Artifacts.layer(bucket)), Effect.provide(Digest.layerWebCrypto)),
    };
  }).pipe(Effect.provide(Cloudflare.R2.ReadWriteBucketBinding)),
);

// oxlint-disable-next-line import/no-default-export -- Alchemy's generated Worker entry imports `main`'s default export (makeEffectVirtualEntry in @alchemy.run/cloudflare's Workers/Sources/Rolldown.ts)
export default Worker;
