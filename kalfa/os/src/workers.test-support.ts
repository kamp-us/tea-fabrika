/** The platform's base class of a Durable Object: it keeps the object's state and the Worker's env, for the class that extends it. */
export class DurableObject {
  protected readonly ctx: unknown;
  protected readonly env: unknown;

  constructor(ctx: unknown, env: unknown) {
    this.ctx = ctx;
    this.env = env;
  }
}
