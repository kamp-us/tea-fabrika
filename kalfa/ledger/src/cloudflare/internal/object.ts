/**
 * The Ledger object's class: the one file of the package that imports the platform's module `cloudflare:workers`. workerd gives the module. Node has none,
 * and a deploy tool may load a Worker there to read its bindings, so where the module does not load this file still does, and making an object throws.
 */
// oxlint-disable-next-line typescript/triple-slash-reference -- edge: the declaration of `cloudflare:workers` is ambient, which no import can name; the reference brings it to every program that compiles this file, an app's included
/// <reference path="./cloudflare-workers.d.ts" />
import type * as cf from "@cloudflare/workers-types";

import type { Calls, LedgerClass, Sockets } from "../LedgerObject.ts";

/** What the class needs of the platform's module. */
type Platform = Pick<typeof import("cloudflare:workers"), "DurableObject">;

// Awaited, since an app's `class X extends LedgerObject(...)` needs its base while the app's module loads. The error keeps why the module did not load, so
// a failure on workerd itself is not hidden.
const { DurableObject }: Platform = await import("cloudflare:workers").catch(
  (cause: unknown): Platform => ({
    DurableObject: class {
      constructor() {
        throw new Error("a Ledger object runs only where `cloudflare:workers` loads", { cause });
      }
    } as unknown as Platform["DurableObject"],
  }),
);

/**
 * A Durable Object class whose objects answer the four calls and the four socket slots `start` gives for their state and env, built once in the constructor,
 * for the object's life. A `start` that throws throws from the constructor, so the object refuses to start. Each is a prototype method, since Workers RPC
 * calls a class's methods and never its instance fields, and the platform calls the slots the same way; the class has no other public member.
 */
export const objectClass = <Env>(
  start: (ctx: cf.DurableObjectState, env: Env) => Calls & Sockets,
): LedgerClass<Env> =>
  class extends DurableObject<Env> {
    readonly #calls: Calls & Sockets;

    constructor(ctx: cf.DurableObjectState, env: Env) {
      super(ctx, env);
      this.#calls = start(ctx, env);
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

    fetch(request: cf.Request) {
      return this.#calls.fetch(request);
    }

    webSocketMessage(ws: cf.WebSocket, message: string | ArrayBuffer) {
      return this.#calls.webSocketMessage(ws, message);
    }

    webSocketClose(ws: cf.WebSocket, code: number, reason: string, wasClean: boolean) {
      return this.#calls.webSocketClose(ws, code, reason, wasClean);
    }

    webSocketError(ws: cf.WebSocket, error: unknown) {
      return this.#calls.webSocketError(ws, error);
    }
  };
