/**
 * The `@kalfa/codehost/github/webhook` entry point: the webhook events Code hosting reads, and what one checked delivery describes, for an
 * app that receives deliveries, and the pass that has the failed ones sent again. It gives no layer, no login and no access grant: the first and
 * the last are `@kalfa/codehost/github`'s, so code that only receives deliveries can be kept from them.
 */
export { type Delivery, events } from "./Deliveries.ts";
export { describe, type Described } from "./Described.ts";
export { redeliverer, type RedeliveryOptions } from "./Redelivery.ts";
