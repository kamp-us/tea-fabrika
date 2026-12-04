// The module `cloudflare:workers` as the test workers see it under this package's Node type check (ticket 3222): the platform's own
// namespace from `@cloudflare/workers-types`, the same copy of the types `cf.*` names in the product. Loading the package's global types
// instead merges the platform's `WebSocket`, `Request` and `Response` with Node's, and a platform class then no longer takes the product's
// own types. Nothing runs it: workerd gives the real module.
declare module "cloudflare:workers" {
  import { CloudflareWorkersModule } from "@cloudflare/workers-types";

  export = CloudflareWorkersModule;
}
