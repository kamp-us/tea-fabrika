/**
 * The runner object's class: the one file of the runner that imports the platform's module `cloudflare:workers`. workerd gives the module. Node has none,
 * and a deploy tool may load a Worker there to read its bindings, so where the module does not load this file still does, and making an object throws. The
 * package's vitest.config.ts aliases the module to a stand-in. `@kalfa/ledger/cloudflare` brings the module's declaration.
 */
import type * as cf from "@cloudflare/workers-types";

import type { Calls, RunnerClass } from "../RunnerObject.ts";

/** What the class needs of the platform's module. */
type Platform = Pick<typeof import("cloudflare:workers"), "DurableObject">;

// Awaited, since an app's `class X extends RunnerObject(...)` needs its base while the app's module loads. The error keeps why the module did not load, so
// a failure on workerd itself is not hidden.
const { DurableObject }: Platform = await import("cloudflare:workers").catch(
  (cause: unknown): Platform => ({
    DurableObject: class {
      constructor() {
        throw new Error("a runner object runs only where `cloudflare:workers` loads", { cause });
      }
    } as unknown as Platform["DurableObject"],
  }),
);

/**
 * A Durable Object class whose objects answer the three calls `build` gives for their state and env, built once in the constructor, for the
 * object's life. A `build` that throws throws from the constructor, so the object refuses to start. The three calls are prototype methods,
 * since Workers RPC calls a class's methods and never its instance fields, and the class has no other public member.
 */
export const objectClass = <Env, Call>(
  build: (ctx: cf.DurableObjectState, env: Env) => Calls<Call>,
): RunnerClass<Env, Call> =>
  class extends DurableObject<Env> {
    readonly #calls: Calls<Call>;

    constructor(ctx: cf.DurableObjectState, env: Env) {
      super(ctx, env);
      this.#calls = build(ctx, env);
    }

    start(call: Call) {
      return this.#calls.start(call);
    }

    woken(call: unknown) {
      return this.#calls.woken(call);
    }

    alarm() {
      return this.#calls.alarm();
    }
  };
