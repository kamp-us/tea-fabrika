/**
 * This repo's cache Worker and bucket: `@kalfa/turbo-cache`'s deployment under this repo's names. The names stay as first deployed, so a deploy with
 * `--adopt` takes over the live Worker and bucket.
 */
import { deployment } from "@kalfa/turbo-cache/cloudflare";

const cache = deployment({
  worker: "tea-fabrika-turbo-cache",
  bucket: "tea-fabrika-turbo-cache",
  main: import.meta.url,
});

/**
 * The bucket the artifacts are kept in.
 *
 * @category resources
 */
export const Bucket = cache.Bucket;

/**
 * The Worker turbo talks to.
 *
 * @category resources
 */
export const Worker = cache.Worker;

// oxlint-disable-next-line import/no-default-export -- Alchemy's generated Worker entry imports `main`'s default export (makeEffectVirtualEntry in @alchemy.run/cloudflare's Workers/Sources/Rolldown.ts)
export default Worker;
