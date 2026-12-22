/**
 * The `@kalfa/codehost/github/webhook` entry point: the webhook events Code hosting reads, and what one checked delivery describes, for an
 * app that receives deliveries. It gives no layer and no access grant: those are `@kalfa/codehost/github`'s, so code that only receives
 * deliveries can be kept from them.
 */
export { type Delivery, events } from "./Deliveries.ts";
export { describe, type Described } from "./Described.ts";
