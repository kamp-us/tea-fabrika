/**
 * The `@kalfa/turbo-cache/cloudflare` entry point: the R2 store, and the Worker and bucket the stack deploys.
 */
/**
 * The store over an R2 bucket.
 *
 * @category stores
 */
export * as R2Artifacts from "./R2Artifacts.ts";

export * from "./Worker.ts";
