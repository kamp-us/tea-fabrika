/**
 * The Ledger object's class: the one file of the package that imports the platform's module `cloudflare:workers`. workerd gives the module; in Node, a
 * package's vitest.config.ts aliases it to a stand-in.
 */
// oxlint-disable-next-line typescript/triple-slash-reference -- edge: the declaration of `cloudflare:workers` is ambient, which no import can name; the reference brings it to every program that compiles this file, an app's included
/// <reference path="./cloudflare-workers.d.ts" />
import type * as cf from "@cloudflare/workers-types";
import { DurableObject } from "cloudflare:workers";
import type { Calls, LedgerClass } from "../LedgerObject.ts";
import type { Storage } from "./storage.ts";

/**
 * A Durable Object class whose objects answer the four calls `start` gives for their storage, built once in the constructor, for the object's life. A
 * `start` that throws throws from the constructor, so the object refuses to start. The four calls are prototype methods, since Workers RPC calls a class's
 * methods and never its instance fields, and the class has no other public member.
 */
export const objectClass = (start: (storage: Storage) => Calls): LedgerClass =>
  class extends DurableObject<unknown> {
    readonly #calls: Calls;

    constructor(ctx: cf.DurableObjectState, env: unknown) {
      super(ctx, env);
      this.#calls = start(ctx.storage);
    }

    append(call: Parameters<Calls["append"]>[0]) {
      return this.#calls.append(call);
    }

    read(call: Parameters<Calls["read"]>[0]) {
      return this.#calls.read(call);
    }

    wait(call: Parameters<Calls["wait"]>[0]) {
      return this.#calls.wait(call);
    }

    streams(call: Parameters<Calls["streams"]>[0]) {
      return this.#calls.streams(call);
    }
  };
