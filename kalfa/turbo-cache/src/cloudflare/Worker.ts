/**
 * The cache's Worker and its bucket, as Alchemy declares them, under the names a repo gives: `serve` on the R2 store, with the token's hash from the
 * Worker's secret.
 *
 * **Details**
 *
 * `deployment(names)` gives the bucket and the Worker. The repo's own module calls it with `main` set to its own `import.meta.url` and makes the Worker
 * its default export, which is what Alchemy's generated entry imports. The Worker reads `TURBO_TOKEN_SHA256`, the SHA-256 of the token as hex, with
 * `Config` while it starts; at deploy, Alchemy reads the same name from the deploying shell and binds it as a secret. Objects older than `keptDays`
 * (30 unless given) are deleted by the bucket's own lifecycle rule.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import { Config, Effect } from "effect";
import * as Digest from "effect/crypto/Digest";
import { serve } from "../Server.ts";
import * as R2Artifacts from "./R2Artifacts.ts";

/**
 * What a repo names: its Worker, its bucket, the module Alchemy bundles as the Worker (`import.meta.url` of the module that default-exports it), and
 * how many days an artifact is kept.
 *
 * @category models
 */
export interface Names {
  readonly worker: string;
  readonly bucket: string;
  readonly main: string;
  readonly keptDays?: number;
}

/** Seconds in a day. */
const DAY = 24 * 60 * 60;

/**
 * The bucket and the Worker under `names`. The logical ids (`Artifacts`, `TurboCache`) are fixed, so a stack that deployed them keeps its state.
 *
 * @category resources
 */
export const deployment = (names: Names) => {
  const Bucket = Cloudflare.R2.Bucket("Artifacts", {
    name: names.bucket,
    lifecycleRules: [
      { id: "expire", deleteObjectsTransition: { condition: { type: "Age", maxAge: (names.keptDays ?? 30) * DAY } } },
    ],
  });

  const Worker = Cloudflare.Worker(
    "TurboCache",
    { name: names.worker, main: names.main, compatibility: { date: "2026-10-12" } },
    Effect.gen(function* () {
      const bucket = yield* Cloudflare.R2.ReadWriteBucket(Bucket);
      const tokenHash = yield* Config.String("TURBO_TOKEN_SHA256");

      return {
        fetch: serve(tokenHash).pipe(Effect.provide(R2Artifacts.layer(bucket)), Effect.provide(Digest.layerWebCrypto)),
      };
    }).pipe(Effect.provide(Cloudflare.R2.ReadWriteBucketBinding)),
  );

  return { Bucket, Worker };
};
