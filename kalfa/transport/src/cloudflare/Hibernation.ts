/**
 * The seam between a gateway and the platform: how a Durable Object accepts a socket that may sleep while it stays open, and what a gateway needs of that socket.
 *
 * **Details**
 *
 * It uses the platform's own types and nothing of any other library. `Hibernation.layer(ctx)` is the Cloudflare Layer, and `@kalfa/transport/cloudflare/memory` is a stand-in that keeps the same rules, so a gateway runs on either.
 */
import type * as cf from "@cloudflare/workers-types";
import { Context, Effect, Layer } from "effect";

// The three platform globals the Layer uses, typed by the platform. Nothing is imported for them: in Node they are never touched.
declare const WebSocketPair: typeof cf.WebSocketPair;
declare const Response: typeof cf.Response;
declare const WebSocketRequestResponsePair: typeof cf.WebSocketRequestResponsePair;

/**
 * What a gateway needs of a held socket: four calls of the platform's own socket.
 *
 * **Details**
 *
 * The platform's socket fits every slot as it is, so a class passes its own `ws` straight in, and the stand-in's socket is a plain object with the same four synchronous calls.
 *
 * @category models
 */
export type HeldSocket = Pick<cf.WebSocket, "send" | "close" | "serializeAttachment" | "deserializeAttachment">;

/**
 * The service that accepts a socket the object may sleep with.
 *
 * **Details**
 *
 * `upgrade` accepts the socket of the request being handled and gives the `101` response to return from `fetch`, with the server's end of the socket. `autoRespond` sets the object's auto-response: the platform answers a text message equal to `request` with `response` itself, on every socket the object holds, awake or asleep, and no event is made for it; the pair lives through a sleep. Its Cloudflare Layer is `Hibernation.layer(ctx)`; the stand-in's is made by `@kalfa/transport/cloudflare/memory`. The platform delivers no message to the object until `fetch` returns, so what a gateway sends before that is sent before any frame can arrive.
 *
 * @category services
 */
export class Hibernation extends Context.Service<
  Hibernation,
  {
    readonly upgrade: Effect.Effect<readonly [cf.Response, HeldSocket]>;
    /** The object's auto-response: a text message equal to `request` is answered with `response` by the platform. */
    readonly autoRespond: (request: string, response: string) => Effect.Effect<void>;
  }
>()("@kalfa/transport/cloudflare/Hibernation") {
  /**
   * Layer that accepts a held socket on the object's own `ctx`.
   *
   * **Details**
   *
   * `upgrade` makes a `WebSocketPair`, hands its server end to `ctx.acceptWebSocket`, and gives a `101` response holding the client end. A `ctx` that refuses the socket (the platform's limit of sockets for one object) throws, and `upgrade` dies. It makes one span, `transport.upgrade`. `autoRespond` calls `ctx.setWebSocketAutoResponse`, which replaces any pair set before; a text of more than 2,048 characters throws, and it dies.
   */
  static readonly layer = (
    state: Pick<cf.DurableObjectState, "acceptWebSocket" | "setWebSocketAutoResponse">,
  ): Layer.Layer<Hibernation> =>
    Layer.succeed(
      Hibernation,
      Hibernation.of({
        upgrade: Effect.sync(() => {
          const pair = new WebSocketPair();

          state.acceptWebSocket(pair[1]);

          return [new Response(null, { status: 101, webSocket: pair[0] }), pair[1]] as const;
        }).pipe(Effect.withSpan("transport.upgrade")),
        autoRespond: (request, response) =>
          Effect.sync(() => {
            state.setWebSocketAutoResponse(new WebSocketRequestResponsePair(request, response));
          }),
      }),
    );
}
