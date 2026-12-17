// W1 type: a Worker typed by the platform's global types alone, as `wrangler types` types one, mounts the gateway. Its own
// `ctx` goes into `Hibernation.layer`, its own `ws` fits each slot, and its `fetch` returns what `upgrade` gives. No Node
// types are loaded, so a Node global in any source file this reaches fails here too. Checked by `tsc -p
// tsconfig.worker.json` in `typecheck`, and by nothing else: under the package's own tsconfig the global `Response` is
// Node's, not the platform's.
// Plant: `export const t = (x: Buffer) => process.env[x.toString()]` in `Gateway.ts`: red, `Buffer` is no type here; give
// `HeldSocket` a fifth call the platform's socket lacks, such as `ping(): void`: red at the slots.
import { DurableObject } from "cloudflare:workers";
import { Layer, ManagedRuntime } from "effect";

import { Gateway, Hibernation } from "../src/cloudflare/index.ts";

declare const handlers: Layer.Layer<Gateway, never, Hibernation>;

export class Chat extends DurableObject {
  readonly gateway = ManagedRuntime.make(handlers.pipe(Layer.provide(Hibernation.layer(this.ctx))));

  override fetch(_request: Request): Promise<Response> {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade()));
  }

  override webSocketMessage(ws: WebSocket, message: string | ArrayBuffer): Promise<void> {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketMessage(ws, message)));
  }

  override webSocketClose(
    ws: WebSocket,
    code: number,
    reason: string,
    wasClean: boolean,
  ): Promise<void> {
    return this.gateway.runPromise(
      Gateway.use((gateway) => gateway.webSocketClose(ws, code, reason, wasClean)),
    );
  }

  override webSocketError(ws: WebSocket, error: unknown): Promise<void> {
    return this.gateway.runPromise(Gateway.use((gateway) => gateway.webSocketError(ws, error)));
  }
}
