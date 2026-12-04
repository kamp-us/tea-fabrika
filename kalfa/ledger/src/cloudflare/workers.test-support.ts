// The stand-in for the platform's module `cloudflare:workers` in Node (ticket 3221), which this package's vitest.config.ts aliases: workerd gives the real
// module, and Node has none. It holds the one export the Ledger object's class extends, a `DurableObject` base that keeps `ctx` and `env` as the platform's
// does. Anything else of the module is not here, so a product file that reaches for more fails in Node.

/** The platform's base class of a Durable Object: it keeps the object's state and the Worker's env, for the class that extends it. */
export class DurableObject {
  protected readonly ctx: unknown;
  protected readonly env: unknown;

  constructor(ctx: unknown, env: unknown) {
    this.ctx = ctx;
    this.env = env;
  }
}
