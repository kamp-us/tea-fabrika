/**
 * This repo's cache Worker: `@kalfa/turbo-cache` under the names first deployed on 2026-11-28, so a deploy with `--adopt` takes over the live Worker
 * and bucket. The package's README is the runbook.
 */
import * as Cloudflare from "@alchemy.run/cloudflare";
import * as TurboCache from "@kalfa/turbo-cache/cloudflare";
import { Effect } from "effect";

/**
 * The Worker turbo talks to.
 *
 * @category resources
 */
export const Worker = Cloudflare.Worker(
  "TurboCache",
  { name: "tea-fabrika-turbo-cache", main: import.meta.url, compatibility: { date: "2026-10-12" } },
  Effect.gen(function* () {
    const cache = yield* TurboCache.TurboCache;

    return { fetch: cache.fetch };
  }).pipe(Effect.provide(TurboCache.layer({ bucket: "tea-fabrika-turbo-cache" }))),
);

// oxlint-disable-next-line import/no-default-export -- edge: Alchemy's generated Worker entry imports `main`'s default export (makeEffectVirtualEntry in @alchemy.run/cloudflare's Workers/Sources/Rolldown.ts)
export default Worker;
