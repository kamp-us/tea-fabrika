/**
 * The runner object's class: the one file of the runner that imports the platform's module `cloudflare:workers`. workerd gives the module; in
 * Node, the package's vitest.config.ts aliases it to a stand-in. `@kalfa/ledger/cloudflare` brings the module's declaration.
 */
import type * as cf from "@cloudflare/workers-types";
import { DurableObject } from "cloudflare:workers";

import type { Calls, RunnerClass } from "../RunnerObject.ts";

/**
 * A Durable Object class whose objects answer the three calls `build` gives for their state and env, built once in the constructor, for the
 * object's life. A `build` that throws throws from the constructor, so the object refuses to start. The three calls are prototype methods,
 * since Workers RPC calls a class's methods and never its instance fields, and the class has no other public member.
 */
export const objectClass = <Env>(
  build: (ctx: cf.DurableObjectState, env: Env) => Calls,
): RunnerClass<Env> =>
  class extends DurableObject<Env> {
    readonly #calls: Calls;

    constructor(ctx: cf.DurableObjectState, env: Env) {
      super(ctx, env);
      this.#calls = build(ctx, env);
    }

    start(call: Parameters<Calls["start"]>[0]) {
      return this.#calls.start(call);
    }

    woken(call: unknown) {
      return this.#calls.woken(call);
    }

    alarm() {
      return this.#calls.alarm();
    }
  };
