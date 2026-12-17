/**
 * The Ledger object's class: the one file of the package that imports the platform's module `cloudflare:workers`. workerd gives the module; in Node, a
 * package's vitest.config.ts aliases it to a stand-in.
 */
// oxlint-disable-next-line typescript/triple-slash-reference -- edge: the declaration of `cloudflare:workers` is ambient, which no import can name; the reference brings it to every program that compiles this file, an app's included
/// <reference path="./cloudflare-workers.d.ts" />
import type * as cf from "@cloudflare/workers-types";
import { DurableObject } from "cloudflare:workers";

import type { Calls, LedgerClass, Sockets } from "../LedgerObject.ts";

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
