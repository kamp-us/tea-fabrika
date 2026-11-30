/**
 * This repo's cache Worker and its R2 bucket, as Alchemy declares them. The names stay as first deployed on 2026-11-28, so a deploy with `--adopt`
 * takes over the live Worker and bucket.
 *
 * **Details**
 *
 * The Worker reads `TURBO_TOKEN_SHA256`, the SHA-256 of the token as hex, with `Config` while it starts; at deploy, Alchemy reads the same name from
 * the deploying shell and binds it as a secret. Objects older than 30 days are deleted by the bucket's own lifecycle rule. The logical ids
 * (`Artifacts`, `TurboCache`) are the ones first deployed, so the stack keeps its state.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Config, Effect } from "effect";
import * as Digest from "effect/crypto/Digest";
import { serve } from "./Server.ts";

/**
 * The bucket the artifacts are kept in.
 *
 * @category resources
 */
const Bucket = Cloudflare.R2.Bucket("Artifacts", {
  name: "tea-fabrika-turbo-cache",
  lifecycleRules: [
    { id: "expire", deleteObjectsTransition: { condition: { type: "Age", maxAge: 30 * 24 * 60 * 60 } } },
  ],
});

/**
 * The Worker turbo talks to.
 *
 * @category resources
 */
export const Worker = Cloudflare.Worker(
  "TurboCache",
  { name: "tea-fabrika-turbo-cache", main: import.meta.url, compatibility: { date: "2026-10-12" } },
  Effect.gen(function* () {
    const bucket = yield* Cloudflare.R2.ReadWriteBucket(Bucket);
    const tokenHash = yield* Config.String("TURBO_TOKEN_SHA256");

    return { fetch: serve(tokenHash, bucket).pipe(Effect.provide(Digest.layerWebCrypto)) };
  }).pipe(Effect.provide(Cloudflare.R2.ReadWriteBucketBinding)),
);

// oxlint-disable-next-line import/no-default-export -- edge: Alchemy's generated Worker entry imports `main`'s default export (makeEffectVirtualEntry in @alchemy.run/cloudflare's Workers/Sources/Rolldown.ts)
export default Worker;
