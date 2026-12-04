// The stand-in for the platform's module `cloudflare:workers` in Node (ticket 3221), which this package's vitest.config.ts aliases: workerd gives the real
// module, and Node has none. `@kalfa/ledger/cloudflare` extends its `DurableObject`, so a Node test that loads that entry point needs it. It holds that one
// export, a base that keeps `ctx` and `env` as the platform's does.

/** The platform's base class of a Durable Object: it keeps the object's state and the Worker's env, for the class that extends it. */
export class DurableObject {
  protected readonly ctx: unknown;
  protected readonly env: unknown;

  constructor(ctx: unknown, env: unknown) {
    this.ctx = ctx;
    this.env = env;
  }
}
